import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir, lstat, unlink, mkdtemp, rename, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { UserError, type Config } from '../../core/src/config'
import { bytes } from './network'

export interface Manifest {
  directory: string
  zip: { sha256: string, max_bytes: number, url: string }
  files: { name: string, size: number, sha256: string }[]
}
const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

export async function verifyZip(data: Uint8Array, manifest: Manifest) {
  if (!manifest.directory || !manifest.files.some(file => file.name === 'LICENSE.txt')) throw new Error('missing license manifest')
  if (data.length > manifest.zip.max_bytes || sha(data) !== manifest.zip.sha256) throw new Error('archive digest')
  const { unzip } = await import('fflate')
  const wanted = new Map(manifest.files.map(x => [x.name, x]))
  const seen = new Set<string>()
  let bad = false
  const files = await new Promise<Record<string, Uint8Array>>((resolve, reject) => unzip(data, {
    filter(entry) {
      // The official ZIP includes other families and macOS metadata. Only extract
      // the exact, pinned SC paths and never use archive directories for writes.
      const base = entry.name.split('/').pop()!
      const file = wanted.get(base)
      if (!file || entry.name !== manifest.directory + base) return false
      if (seen.has(base) || entry.originalSize !== file.size || !/^(?:[\w-]+\.ttf|LICENSE\.txt)$/.test(base)) bad = true
      seen.add(base)
      return !bad
    },
  }, (err, result) => err ? reject(err) : resolve(result)))
  if (bad || seen.size !== wanted.size) throw new Error('unexpected archive contents')
  const result = new Map<string, Uint8Array>()
  for (const [path, content] of Object.entries(files)) {
    const name = path.split('/').pop()!
    const file = wanted.get(name)!
    if (content.length !== file.size || sha(content) !== file.sha256) throw new Error('font digest')
    result.set(name, content)
  }
  if (result.size !== wanted.size) throw new Error('missing font')
  return result
}

// The managed location is private to this instance and archive. User-installed
// fonts remain available through the operating system, outside this directory.
class ManagedPack {
  private readonly dir: string
  constructor(private root: string, readonly spec: Manifest) {
    this.dir = join(root, spec.zip.sha256)
  }
  private async managed() {
    const dir = await lstat(this.dir).catch(() => undefined)
    if (!dir?.isDirectory() || dir.isSymbolicLink()) return false
    return await readFile(join(this.dir, '.installed'), 'utf8').catch(() => '') === this.spec.zip.sha256
  }
  async existing() {
    if (!await this.managed()) return []
    const files: string[] = []
    for (const f of this.spec.files) {
      const path = join(this.dir, f.name)
      const stat = await lstat(path).catch(() => undefined)
      if (stat?.isFile() && stat.size === f.size && sha(await readFile(path)) === f.sha256) files.push(path)
    }
    return files
  }
  async clean() {
    const files = await this.existing()
    for (const path of files) await unlink(path)
    if (await this.managed()) {
      await unlink(join(this.dir, '.installed'))
      await rmdir(this.dir).catch(() => {}) // never remove other files
    }
    return files.filter(path => !path.endsWith('LICENSE.txt')).length
  }
  async install(data: Uint8Array, signal: AbortSignal) {
    const files = await verifyZip(data, this.spec)
    signal.throwIfAborted()
    await mkdir(this.root, { recursive: true })
    const tmp = await mkdtemp(join(this.root, 'download-'))
    const staged = [...files, ['.installed', this.spec.zip.sha256] as const]
    try {
      for (const [name, data] of staged) await writeFile(join(tmp, name), data, { flag: 'wx' })
      signal.throwIfAborted()
      await rename(tmp, this.dir)
    } catch (err) {
      for (const [name] of staged) await unlink(join(tmp, name)).catch(() => {})
      await rmdir(tmp).catch(() => {})
      throw err
    }
  }
}

export class Fonts {
  private active?: Promise<string>
  private checked?: Promise<string[]>
  private autoStarted = false
  private failed = false
  private readonly pack: ManagedPack
  constructor(private root: string, spec: Manifest, private c: Config, private request: typeof fetch) {
    this.pack = new ManagedPack(root, spec)
  }
  configure(c: Config) {
    if (this.c.font_download_enabled !== c.font_download_enabled) this.autoStarted = false
    this.c = c
  }
  private async selected() {
    const files = await this.pack.existing()
    // Neither weight can be used without the other weight and the original license.
    return files.length === this.pack.spec.files.length ? files.filter(path => path.endsWith('.ttf')) : []
  }
  async paths(signal: AbortSignal) {
    const files = await (this.checked ??= this.selected().catch(() => []))
    if (!files.length && this.c.font_download_enabled && !this.autoStarted && !signal.aborted) {
      this.autoStarted = true
      void this.command('download', signal).catch(() => {})
    }
    return files
  }
  async waitForInstall(signal: AbortSignal) {
    signal.throwIfAborted()
    if (this.active) {
      let abort!: () => void
      try {
        await Promise.race([this.idle(), new Promise<void>((_, reject) => {
          abort = () => reject(signal.reason)
          signal.addEventListener('abort', abort, { once: true })
        })])
      } finally { signal.removeEventListener('abort', abort) }
    }
    signal.throwIfAborted()
    return this.paths(signal)
  }
  async command(input: string, signal: AbortSignal): Promise<string> {
    if (!input || input === 'status') {
      const installed = (await this.selected()).length === 2
      return '受管字体 HarmonyOS Sans SC · ' + (installed ? '已校验 Regular、Bold 和许可' : '未安装或校验不完整') +
        ' · ' + (this.active ? '处理中' : this.c.font_download_enabled ? '允许下载' : '已禁止下载') +
        (this.failed ? ' · 处理失败，可用 /steam fonts download 重试或 /steam fonts import 离线导入' : '')
    }
    // Keep the original harmony subcommands as aliases for existing installations.
    if (input === 'harmony') input = 'download'
    if (input === 'harmony import') input = 'import'
    if (input === 'harmony clean') input = 'clean'
    if (!['clean', 'download', 'import'].includes(input)) throw new UserError('用法 steam fonts [download|import|clean]')
    if (this.active) throw new UserError('字体任务进行中。')
    this.autoStarted = true
    try {
      this.active = this.run(input, signal)
      const result = await this.active
      this.failed = false
      return result
    } catch (err) {
      if (err instanceof UserError) throw err
      this.failed = true
      throw new UserError('字体处理失败，请检查连接、目录和清单。' +
        (input === 'download' ? '也可将华为原包 HarmonyOS-Sans.zip 放入实例 fonts 目录并执行 /steam fonts import。' : ''))
    } finally {
      this.checked = undefined
      this.active = undefined
    }
  }
  async idle() { await this.active?.catch(() => {}) }
  private async run(input: string, parent: AbortSignal) {
    const pack = this.pack
    if (input === 'clean') return '已清理 ' + await pack.clean() + ' 个受管字体。'
    const offline = input === 'import'
    if (!offline && !this.c.font_download_enabled) throw new UserError('宿主已禁止下载字体。')
    if ((await this.selected()).length === 2) return '已启用 HarmonyOS Sans SC，字体与许可均已通过校验。'
    const signal = AbortSignal.any([parent, AbortSignal.timeout(this.c.font_download_timeout_sec * 1000)])
    signal.throwIfAborted()
    const { url, max_bytes } = pack.spec.zip
    let data: Uint8Array
    if (offline) {
      const path = join(this.root, 'HarmonyOS-Sans.zip')
      const stat = await lstat(path).catch(() => undefined)
      if (!stat?.isFile() || stat.size > max_bytes) throw new UserError('请先将华为原包 HarmonyOS-Sans.zip 放入实例 fonts 目录。')
      data = await readFile(path, { signal })
    } else {
      data = await this.download(new URL(url), max_bytes, signal)
    }
    await pack.install(data, signal)
    return '已启用 HarmonyOS Sans SC（Regular + Bold）。Copyright 2021 Huawei Device Co., Ltd. 字体许可已保存在字体目录的 LICENSE.txt。'
  }
  private async download(url: URL, max: number, signal: AbortSignal) {
    let response: Response
    for (let i = 0; ; i++) {
      if (url.protocol !== 'https:' || url.username || url.password || i > 4) throw new Error()
      response = await this.request(url, { signal, redirect: 'manual' })
      if (![301, 302, 303, 307, 308].includes(response.status)) break
      await response.body?.cancel()
      const location = response.headers.get('location')
      if (!location) throw new Error()
      url = new URL(location, url)
    }
    return bytes(response, max)
  }
}
