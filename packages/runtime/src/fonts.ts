import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir, lstat, unlink, mkdtemp, rename, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { UserError, type Config } from '../../core/src/config'
import { bytes } from './network'

export interface Manifest {
  zip: { sha256: string, max_bytes: number, url: string }
  files: { name: string, size: number, sha256: string }[]
}
const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

export async function verifyZip(data: Uint8Array, manifest: Manifest) {
  if (data.length > manifest.zip.max_bytes || sha(data) !== manifest.zip.sha256) throw new Error('archive digest')
  const { unzip } = await import('fflate')
  const wanted = new Map(manifest.files.map(x => [x.name, x]))
  const seen = new Set<string>()
  let bad = false
  const files = await new Promise<Record<string, Uint8Array>>((resolve, reject) => unzip(data, {
    filter(entry) {
      const parts = entry.name.split('/')
      const base = parts.pop()!
      if (entry.name.includes('\\') || parts.some(part => !/^[\w.-]+$/.test(part) || part === '..' || part === '.')) bad = true
      if (!base) return false
      const file = wanted.get(base)
      if (!file || seen.has(base) || entry.originalSize !== file.size || !/^[\w-]+\.(otf|ttf)$/.test(base)) bad = true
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
export class Fonts {
  private active?: Promise<string>
  private checked?: Promise<string[]>
  private autoStarted = false
  private failed = false
  private readonly dir: string
  configure(c:Config){
    if(this.c.font_pack_url!==c.font_pack_url || this.c.font_download_enabled!==c.font_download_enabled)this.autoStarted=false
    this.c=c
  }
  constructor(private root: string, private spec: Manifest, private c: Config, private request: typeof fetch,
    private bundledFont?: string) {
    this.dir = join(root, spec.zip.sha256)
  }
  private async managed() {
    const dir = await lstat(this.dir).catch(() => undefined)
    if (!dir?.isDirectory() || dir.isSymbolicLink()) return false
    return await readFile(join(this.dir, '.installed'), 'utf8').catch(() => '') === this.spec.zip.sha256
  }
  private async existing() {
    if (!await this.managed()) return []
    const files: string[] = []
    for (const f of this.spec.files) {
      const path = join(this.dir, f.name)
      const stat = await lstat(path).catch(() => undefined)
      if (stat?.isFile() && stat.size === f.size && sha(await readFile(path)) === f.sha256) files.push(path)
    }
    return files
  }
  async paths(signal: AbortSignal) {
    const files = await (this.checked ??= this.existing().catch(() => []))
    if (!files.length && this.c.font_download_enabled && !this.autoStarted && !signal.aborted) {
      this.autoStarted = true
      void this.command('download', signal).catch(() => {})
    }
    return files.length || !this.bundledFont ? files : [this.bundledFont]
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
      const files = await this.existing()
      return '受管字体 ' + files.length + '/' + this.spec.files.length + ' · ' +
        (this.active ? '处理中' : this.c.font_download_enabled ? '允许下载' : '已禁止下载') + (this.failed ? ' · 下载或校验失败' : '') +
        (this.bundledFont ? ' · 已内置基础中文字体' : ' · 缺失时使用系统字体')
    }
    if (!['clean', 'download'].includes(input)) throw new UserError('用法 steam fonts [download|clean]')
    if (this.active) throw new UserError('字体任务进行中。')
    this.autoStarted = true
    try {
      this.active = input === 'clean' ? this.clean() : this.install(signal)
      const result = await this.active
      this.failed = false
      return result
    } catch (err) {
      if (err instanceof UserError) throw err
      this.failed = true
      throw new UserError('字体处理失败，请检查连接、目录和清单。原有字体已保留。')
    } finally {
      this.checked = undefined
      this.active = undefined
    }
  }
  async idle() { await this.active?.catch(() => {}) }
  private async clean() {
    const files = await this.existing()
    for (const path of files) await unlink(path)
    if (await this.managed()) {
      await unlink(join(this.dir, '.installed'))
      await rmdir(this.dir).catch(() => {}) // never remove other files
    }
    return '已清理 ' + files.length + ' 个受管字体。'
  }
  private async install(parent: AbortSignal) {
    if (!this.c.font_download_enabled) throw new UserError('宿主已禁止下载字体。')
    if ((await this.existing()).length === this.spec.files.length) return '受管字体已通过校验。'
    const signal = AbortSignal.any([parent, AbortSignal.timeout(this.c.font_download_timeout_sec * 1000)])
    let url = new URL(this.c.font_pack_url || this.spec.zip.url)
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
    const files = await verifyZip(await bytes(response, this.spec.zip.max_bytes), this.spec)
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
    return '已安装并校验 ' + files.size + ' 个受管字体。'
  }
}
