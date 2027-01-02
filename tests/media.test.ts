import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempDisposable, readFile, writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { zipSync } from 'fflate'
import { Resvg } from '@resvg/resvg-js'
import { configure } from '../packages/core/src/config'
import { emptyState, targetKey, type Card } from '../packages/core/src/state'
import { Fonts, verifyZip } from '../packages/runtime/src/fonts'
import { Cards } from '../packages/runtime/src/cards'
import { enqueue, deliver } from '../packages/runtime/src/delivery'
import { layout, wrap } from '../packages/runtime/src/layout'
import { replyCard } from '../packages/runtime/src/previews'
import { Repository } from '../packages/runtime/src/repository'
import workspace from '../package.json' with { type: 'json' }
import { notificationBody } from '../packages/runtime/src/host'
import { gameText, presenceText, caption } from '../packages/runtime/src/format'

const hash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')
const data = Buffer.from('test-only')
const directory = 'HarmonyOS Sans/HarmonyOS_Sans_SC/'
const license = Buffer.from('test license')
const names = ['HarmonyOS_Sans_SC_Regular.ttf', 'HarmonyOS_Sans_SC_Bold.ttf']
const entries = { [directory + names[0]]: data, [directory + names[1]]: data, [directory + 'LICENSE.txt']: license }
const zip = zipSync({ ...entries, '__MACOSX/._Regular.ttf': data, 'Other/LICENSE.txt': data })
const spec = {
  directory, zip: { url: 'https://example.invalid/official.zip', sha256: hash(zip), max_bytes: zip.length },
  files: Object.entries(entries).map(([path, bytes]) => ({ name: path.slice(directory.length), size: bytes.length, sha256: hash(bytes) })),
}

const signal = new AbortController().signal
test('default first render starts one verified font install and explicit opt-out starts none', async t => {
  const dir = await mkdtempDisposable(join(tmpdir(), 'ssm-auto-font-'))
  t.after(() => dir.remove())
  let requests = 0
  const get = async () => { requests++; return new Response(new Uint8Array(zip)) }
  const disabled = new Fonts(dir.path, spec, configure({ font_download_enabled: false }), get)
  assert.deepEqual(await disabled.paths(signal), [])
  assert.equal(requests, 0)
  const fonts = new Fonts(dir.path, spec, configure(), get)
  await Promise.all([fonts.paths(signal), fonts.paths(signal)])
  const paths = await fonts.waitForInstall(signal)
  assert.equal(paths.length, 2)
  assert.deepEqual(await readFile(paths[0]), data)
  assert.deepEqual(await new Fonts(dir.path, spec, configure(), get).paths(signal), paths)
  assert.equal(requests, 1)
})

test('cold download runs once after a failed request and manual retry can install it', async t => {
  const dir = await mkdtempDisposable(join(tmpdir(), 'ssm-retry-font-'))
  t.after(() => dir.remove())
  let requests = 0
  const fonts = new Fonts(dir.path, spec, configure(), async () =>
    ++requests === 1 ? new Response(null, { status: 503 }) : new Response(new Uint8Array(zip)))
  assert.deepEqual(await fonts.paths(signal), [])
  assert.deepEqual(await fonts.waitForInstall(signal), [])
  assert.deepEqual(await fonts.paths(signal), [])
  assert.equal(requests, 1)
  assert.match(await fonts.command('status', signal), /处理失败/)
  await fonts.command('download', signal)
  assert.equal((await fonts.paths(signal)).length, 2)
  assert.equal(requests, 2)
  await fonts.command('clean', signal)
  assert.deepEqual(await fonts.paths(signal), [])
  assert.equal(requests, 2)
})

test('P7 font validation checks both digests, wrong paths, size, and leaves non-managed files intact', async t => {
  for (const bad of [
    zipSync({ ['../' + names[0]]: data, [directory + names[1]]: data, [directory + 'LICENSE.txt']: license }),
    zipSync({ ...entries, [directory + names[1]]: Buffer.from('test-OHNO') }),
    zipSync({ ...entries, [directory + names[1]]: Buffer.from('tiny') }),
  ]) {
    await assert.rejects(verifyZip(bad, { ...spec, zip: { ...spec.zip, sha256: hash(bad), max_bytes: bad.length } }))
  }
  await assert.rejects(verifyZip(zip, { ...spec, zip: { ...spec.zip, max_bytes: 1 } }))
  await assert.rejects(verifyZip(zip, { ...spec, zip: { ...spec.zip, sha256: '' } }))
  const testDir = await mkdtempDisposable(join(tmpdir(), 'ssm-test-'))
  t.after(() => testDir.remove())
  const root = testDir.path
  const service = new Fonts(root, spec, configure({font_download_enabled:true}), async () => new Response(new Uint8Array(zip)))
  await service.command('download', signal)
  const [path] = await service.paths(signal)
  assert.equal(hash(await readFile(path)), hash(data))
  const dir = join(root, spec.zip.sha256)
  await writeFile(join(dir, 'personal.ttf'), 'personal')
  await service.command('clean', signal)
  assert.deepEqual(await readdir(dir), ['personal.ttf'])
  await assert.rejects(new Fonts(root, spec, configure({ font_download_enabled: false }), fetch).command('download', signal))
  assert.throws(() => configure({ font_pack_url: 'http://invalid' }))
})

test('P7 card family, escaping, portrait, classic list, plain request and cancellation', async () => {
  const games = [{ name: '测试'.repeat(60), appid: '42' }]
  const types: Card['kind'][] = ['start', 'end', 'online', 'offline', 'rank', 'owned', 'achievement', 'list', 'blacklist', 'price', 'store']
  for (const kind of types) for (const theme of ['glass', 'classic']) {
    const svg = layout({ kind, theme, title: '<tag> & "abc"', games, lines: ['小白 · 正在玩<abc>'] }, { covers: [], steamList: true })
    assert.match(svg, /font-family="HarmonyOS Sans SC,/)
    assert.ok(!svg.includes('<tag>') && !svg.includes('<abc>'))
    assert.equal(svg.split('>v' + workspace.version + '</text>').length, 2, theme + ' ' + kind)
    assert.ok(!svg.includes('v4.15.0'))
    if (kind === 'list' && theme === 'classic') {
      // AstrBot steam_list.py uses separate name and title colours for playing friends.
      assert.match(svg, /^<svg width="400"/)
      assert.ok(svg.includes('#e3ffc2') && svg.includes('#8ebe56'))
    }
    assert.ok(new Resvg(svg, { font: { loadSystemFonts: false } }).width > 0)
  }
  assert.equal(wrap(games[0].name, 10).length, 2)
  assert.equal(replyCard('achievement_blacklist', 'list text', '成就黑名单 0'), undefined)
  assert.equal(replyCard('price', '', 'abc\nCN\nhttps://store.steampowered.com/app/42')?.games[0].appid, '42')
  await assert.rejects(new Cards().draw({ title: 'abort', games }, 2, AbortSignal.abort()))
})

test('notification text and image form one escaped message without blank lines in single-channel mode', () => {
  const img = 'data:image/png;base64,iVBOR'
  const text = presenceText('offline', '样例玩家甲', 11)
  assert.equal(notificationBody(text, img), '🌑【样例玩家甲】已离线，本次在线 11.0分钟\n<img src="' + img + '"/>')
  assert.equal(notificationBody('<at/>&'), '&lt;at/&gt;&amp;')
  assert.equal(notificationBody('', img), '<img src="' + img + '"/>')
  assert.equal(presenceText('offline', '样例甲'), '🌑【样例甲】已离线')
  assert.equal(presenceText('offline', '样例甲', 60), '🌑【样例甲】已离线，本次在线 1.0小时')
  assert.equal(gameText('end', '样例甲', '游戏', 75), '👋 【样例甲】 不玩 游戏，游玩时间 1.2小时')
  assert.equal(gameText('end', '样例甲', '游戏', 9.5), '👋 【样例甲】 不玩 游戏，游玩时间 9.5分钟')
  const card = { player: '样例甲', title: '成就', games: [{ appid: '42', name: '游戏' }], lines: ['• 成就名称'] }
  assert.equal(caption({ ...card, kind: 'achievement' }, true), '🏆【样例甲】在 游戏 解锁成就：')
  assert.equal(caption({ ...card, kind: 'achievement' }, false), '🏆【样例甲】在 游戏 解锁成就：\n• 成就名称')
  assert.equal(caption({ ...card, kind: 'owned', ownedCount: 6 }, true), '📚【样例甲】新入库 游戏（当前共 6 款）')
})

test('P7 trusted image sources, coalescing, cache refresh, explicit clear and zero TTL', async t => {
  let now = 0, hits = 0
  t.mock.method(Date, 'now', () => now)
  const body = new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>').render().asPng()
  const media = new Cards(async () => { hits++; return new Response(new Uint8Array(body)) })
  assert.equal(await media.avatar('https://localhost/photo', signal), '')
  const url = 'https://avatars.steamstatic.com/avatar.png'
  await Promise.all([media.avatar(url, signal), media.avatar(url, signal)])
  await media.cover('42', signal)
  now += 24 * 3600000
  await media.avatar(url, signal)
  await media.cover('42', signal)
  assert.equal(hits, 3)
  assert.equal(media.clear(), 2)
  await media.cover('42', signal)
  assert.equal(hits, 4)
})

test('P7 text disabled with render failure, classic presence and text-only fluctuation stay silent', async () => {
  const s = emptyState(), target = { platform: 'mock', selfId: '1', channelId: 'a', monitor: true, achievement: true, verified: true, createdAt: 1 }
  const key = targetKey(target)
  s.target[key] = target
  s.watch.sid = { primary: key, next: 0, version: 'a' }
  const c = configure({ image_render_style: '经典', enable_user_online_notify: true, notify_send_text: false })
  const fields = { created: 1, sid: 'sid', message: 'hello' }
  for (const kind of ['online', 'fluctuation'] as const) assert.equal(enqueue(s, kind, { ...fields, kind }, c, c.timeZone), false)
  assert.ok(enqueue(s, 'start', { ...fields, kind: 'start' }, c, c.timeZone))
  const repo = { read: () => s, write: async (fn: Function) => fn(s) } as unknown as Repository
  await deliver(repo, { render: async () => { throw Error() }, send: async () => assert.fail('unexpected send') }, () => c, c.timeZone, () => 2, signal)
  assert.deepEqual(s.delivery, {})
  assert.ok(enqueue(s, 'online', { ...fields, kind: 'online' }, { ...c, image_render_style: 'glass' }, c.timeZone))
})

test('P7 diagnostics cover all five preview commands without modifying settings or writing history', async () => {
  const { fixture, actor, sid } = await import('./admin-fixture')
  const { monitor, repo } = await fixture()
  const { Commands } = await import('../packages/runtime/src/commands')
  const commands = new Commands(monitor)
  const received: Card[] = []
  const capture = async (card: Card) => { received.push(card) }
  const before = structuredClone(repo.read())
  for (const [name, args] of [
    ['presence','下线 120'],['achievement','42 3 classic'],['game_start','42 经典'],
    ['game_end','42 42 21:30 提示 classic'],['owned','42 plain classic'],
  ]) {
    const command='test_'+name+'_render'
    assert.match(await commands.execute({...actor,admin:false},command,sid+' '+args,capture),/管理员/)
    await commands.execute(actor,command,sid+' '+args,capture)
  }
  assert.deepEqual(received.map(c=>c.kind), ['offline','achievement','start','end','owned'])
  assert.deepEqual(received.map(c=>c.theme), ['glass','classic','classic','classic','classic'])
  assert.equal(received[1].lines?.length,3)
  assert.equal(received[4].plain,true)
  assert.deepEqual(repo.read(),before)
  assert.equal(replyCard('alllist','text','A · 在线'),undefined)
})

test('P7 cancelled font downloads are not installed, recovered requests can install; media paths honor Steam API base',async t=>{
  const tmp = await mkdtempDisposable(join(tmpdir(),'ssm-font-test-'))
  t.after(()=>tmp.remove())
  const service = new Fonts(tmp.path,spec,configure({font_download_enabled:true}),async (_input,init)=>{
    init?.signal?.throwIfAborted()
    return new Response(new Uint8Array(zip))
  })
  await assert.rejects(service.command('download',AbortSignal.abort()))
  assert.deepEqual(await readdir(tmp.path),[])
  await service.command('download',signal)
  assert.equal((await service.paths(signal)).length,2)
  const { steamClient } = await import('../packages/runtime/src/steam')
  const client = steamClient('testing-only',()=>0,async input=>{
    assert.match(String(input),/^https:\/\/example\.invalid\/prefix\/IPlayerService\/GetProfileItemsEquipped\//)
    return Response.json({response:{avatar_frame:{image_small:'images/items/123/frame.png'}}})
  },'https://example.invalid/prefix')
  assert.match(await client.frame!('76561197972611406',signal),/\/public\/images\/items\/123\/frame.png$/)
})

test('Harmony ignores old mirrors, keeps the license, survives restart and leaves no managed font on clean', async t => {
  const dir = await mkdtempDisposable(join(tmpdir(), 'ssm-harmony-'))
  t.after(() => dir.remove())
  const requests: string[] = []
  const create = () => new Fonts(dir.path, spec, configure({ font_pack_url: 'https://mirror.invalid/fonts' }),
    async url => {
      requests.push(String(url))
      return new Response(new Uint8Array(zip))
    })
  const fonts = create()
  await Promise.all([fonts.paths(signal), fonts.paths(signal)])
  await fonts.idle()
  assert.match(await fonts.command('harmony', signal), /HarmonyOS Sans SC/)
  const path = join(dir.path, spec.zip.sha256)
  assert.deepEqual(await fonts.paths(signal), names.map(name => join(path, name)))
  assert.deepEqual((await readdir(path)).sort(), ['.installed', ...names, 'LICENSE.txt'].sort())
  assert.deepEqual(await readFile(join(path, 'LICENSE.txt')), license)
  const restarted = create()
  assert.deepEqual(await restarted.paths(signal), await fonts.paths(signal))
  await restarted.command('harmony', signal)
  assert.deepEqual(requests, [spec.zip.url])
  await restarted.command('harmony clean', signal)
  assert.deepEqual(await restarted.paths(signal), [])
})

test('offline Harmony import checks the original archive, ignores unrelated paths and requires a valid license', async t => {
  const dir = await mkdtempDisposable(join(tmpdir(), 'ssm-harmony-local-'))
  t.after(() => dir.remove())
  const create = () => new Fonts(dir.path, spec, configure({ font_download_enabled: false }),
    async () => assert.fail('unexpected network access'))
  const fonts = create()
  await assert.rejects(fonts.command('harmony', signal), /禁止下载/)
  const file = join(dir.path, 'HarmonyOS-Sans.zip')
  await writeFile(file, data)
  await assert.rejects(fonts.command('harmony import', signal))
  assert.deepEqual(await fonts.paths(signal), [])
  await writeFile(file, zip)
  await fonts.command('import', signal)
  assert.equal((await fonts.paths(signal)).length, 2)
  await writeFile(join(dir.path, spec.zip.sha256, 'LICENSE.txt'), 'changed')
  assert.deepEqual(await create().paths(signal), [])
  await fonts.command('clean', signal)
  assert.deepEqual(await readFile(file), Buffer.from(zip))
  const missing = zipSync({ ...entries, [directory + 'LICENSE.txt']: data })
  await assert.rejects(verifyZip(missing, { ...spec, zip: { ...spec.zip, sha256: hash(missing) } }))
})
