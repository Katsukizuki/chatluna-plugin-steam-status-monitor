import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { Context } from 'cordis'
import { Database } from 'minato'
import { MemoryDriver } from '@minatojs/driver-memory'
import { commandSpecs, mount, type ChatSession } from '../packages/runtime/src/host'
import { Cards } from '../packages/runtime/src/cards'
import type { Db, Model } from '../packages/runtime/src/repository'

const require = createRequire(import.meta.url)
const { App } = require('koishi')
const memory = require('@koishijs/plugin-database-memory').default
const mock = require('@koishijs/plugin-mock').default
const koishi = require('../packages/koishi')
const chatluna = await import(pathToFileURL(resolve('packages/chatluna/lib/index.js')).href)
const group = 'Test_A_1'

async function probe(db: Db) {
  const row = { id: 'test-id', item: 'x', instance: 'probe', payload: JSON.stringify({ epoch: 1797500754321 }) }
  await db.create('ssm_remark', row)
  await assert.rejects(db.create('ssm_remark', row))
  const [stored] = await db.get('ssm_remark', { id: row.id })
  assert.equal(JSON.parse(stored.payload).epoch, 1797500754321)
  await db.remove('ssm_remark', { id: row.id })
  assert.deepEqual(await db.get('ssm_remark', { id: row.id }), [])
}

test('regular settings expose Chinese guidance and no rollout controls', async () => {
  const { sharedSchema } = await import('../packages/runtime/src/schema')
  const { Schema } = require('koishi')
  const schema = sharedSchema(Schema, true) as Record<string, { meta: { description: string, role?: string } }>
  for (const fields of [schema, koishi.Config.dict]) {
    assert.ok(!('deliveryMode' in fields || 'pilotTargets' in fields))
    for (const field of Object.values(fields) as typeof schema[string][]) {
      assert.ok(field.meta.description.length >= 15)
      assert.doesNotMatch(field.meta.description, /undefined/)
    }
    for (const key of ['steam_api_key', 'itad_api_key', 'sgdb_api_key', 'proxy_url', 'qq_official_secret'])
      assert.equal(fields[key].meta.role, 'secret')
    assert.equal(fields.font_download_enabled.meta.default, true)
    assert.match(fields.smart_poll_intervals.meta.description, /1,3,5,10,20,30/)
  }
  assert.match(schema.price_translation_model.meta.description, /provider:model-name/)
})

test('player list renders a real PNG for a single active player even with image notifications off', async t => {
  const { FakeDb } = await import('./fake-db')
  const warnings: string[] = []
  const runtime = mount({ instanceId: 'list-image', steam_api_key: 'test-only', retry_times: 0, notify_send_image: false,
    font_download_enabled: false, deliveryMode: 'observe' }, { extend() {} }, new FakeDb(), () => [], m => warnings.push(m))
  t.after(() => runtime.dispose())
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }))
  const session = { platform: 'onebot', selfId: 'bot', guildId: 'g', channelId: 'g', userId: 'a',
    messageId: 'm', user: { authority: 3 } }
  const call = (cmd: string, args = '') => runtime.invoke(session, cmd, args)
  const admin = await call('help')
  assert.match(admin!, /\/steam on - 开启本群监控/)
  assert.match(admin!, /\/steam price \[游戏名或商店链接\] - /)
  assert.doesNotMatch(admin!, /test_game_start_render/)
  assert.match((await call('help', '预览'))!, /\/steam test_game_start_render/)
  assert.ok(admin!.split('\n').filter(line => line.startsWith('/')).every(line => line.includes(' - ')))
  const member = await runtime.invoke({ ...session, user: { authority: 1 } }, 'help')
  assert.match(member!, /\/steam list \[text\] - /)
  assert.doesNotMatch(member!, /\/steam (on|off|addid|rs|test_|clear_)|【群监控/)
  assert.doesNotMatch((await call('config'))!, /投递阶段|observe/)
  assert.equal((await runtime.status()).delivery.mode, 'live')
  await call('addid', '12345678')
  runtime.monitor.deps.steam.summaries = async ids => ids.map(steamid => ({ steamid, name: '测试玩家',
    avatar: 'https://avatars.steamstatic.com/test.jpg', gameid: '3164330', gameextrainfo: 'Infinity Nikki', personastate: 1 }))
  const text = '测试玩家 · 正在玩 Infinity Nikki'
  assert.equal(await call('list', 'text'), text)
  for (const [cmd, arg] of [['list', ''], ['list', 'img'], ['alllist', '']]) {
    const result = await call(cmd, arg)
    assert.match(result!, /^<img src="data:image\/png;base64,iVBOR[A-Za-z0-9+/=]+"\/>$/)
  }
  assert.deepEqual(warnings, [])
  runtime.monitor.deps.media!.draw = async () => { throw Error('simulated failure') }
  assert.equal(await call('list'), text)
  assert.match(warnings[0], /玩家列表/)
})

test('Koishi 4.18 command parsing, @, authority, persistent off, three reloads', async t => {
  const app = new App({ prefix: ['/', ''] })
  app.plugin(memory)
  app.plugin(mock, { selfId: '514' })
  const config = { instanceId: 'ktest', font_download_enabled: false }
  let fiber = app.plugin(koishi, config)
  await app.start()
  t.after(async () => { await app.stop() })
  await app.mock.initUser('11', 3)
  await app.mock.initUser('22', 1)
  await app.mock.initChannel(group)
  const admin = app.mock.client('11', group)
  const member = app.mock.client('22', group)
  await admin.shouldReply('/steam help', /Steam 状态监控/)
  await admin.shouldReply('/steam style 经典', /classic/)
  await admin.shouldReply('/steam test_presence_render 12345678 online 120', /<img|已上线/)
  await admin.shouldReply('/steam style', /当前全局主题 classic/)
  await admin.shouldReply('/steam fonts', /受管字体/)
  await admin.shouldReply('/steam清除缓存', /图片缓存/)
  await member.shouldReply('/steam style glass', /权限不足/)
  await member.shouldReply('/steam addid 12345678', /权限不足/)
  await member.shouldNotReply('无关消息 12')
  await admin.shouldReply('/steam addid 12345678 <at id="22"/> Foo', /76561197972611406/)
  await admin.shouldReply('/steam addid 12345678 <at id="22"/>', /已订阅/)
  await member.shouldReply('steam.list text', /Foo/)
  await member.shouldReply('/在干嘛 <at id="22"/>', /未配置/)
  await member.shouldReply('/steamwho <at id="22"/>', /未配置/)
  await app.mock.initChannel('Test_B')
  const other = app.mock.client('22','Test_B')
  for (const command of ['steamwho','在干嘛']) {
    await other.shouldReply('/'+command+' 22', /本群未订阅/)
    await other.shouldReply('/'+command+' <at id="22"/>', /本群未订阅/)
    await app.mock.client('22').shouldReply('/'+command+' <at id="22"/>', /有效群聊/)
  }
  await admin.shouldReply('/steam BL list', /全部游戏/)
  await admin.shouldReply('/steam ABL list', /成就黑名单/)
  await member.shouldReply('/steam achbl add 42', /权限不足/)
  await member.shouldReply('/steam achievement_off', /权限不足/)
  await admin.shouldReply('/steam off', /关闭/)
  await admin.shouldReply('/steam addid 12345679', /已添加/)
  await admin.shouldReply('/steam config', /本群监控 未启用/)
  await app.mock.client('11').shouldReply('/steam addid 12345678', /群聊/)
  await probe(app.database)
  for (let i = 0; i < 3; i++) {
    await fiber.dispose()
    await admin.shouldNotReply('/steam list')
    fiber = app.plugin(koishi, config)
    await app.lifecycle.flush()
    await admin.shouldReply('/steam list text', /Foo/)
    await admin.shouldReply('/steam config', /本群监控 未启用/)
  }
  assert.equal((await app.database.get('ssm_watch', {})).length, 2)
})

test('Cordis 4 with Minato 4 and a simulated v2 command provider', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(Database)
  await ctx.plugin(MemoryDriver, {})
  type Action = (args: { session: ChatSession }, input: string) => Promise<string>
  const actions = new Map<string, Action>()
  ctx.provide('koishi', {})
  Object.defineProperty(ctx, 'middleware', { value: (handler: unknown) => assert.equal(typeof handler, 'function') })
  Object.defineProperty(ctx, 'command', { value: (path: string) => ({
    action(fn: Action) {
      const name = path.split(' ')[0]
      assert.ok(!actions.has(name))
      actions.set(name, fn)
    },
  }) })
  ctx.provide('satori', { bots: [] })
  const config = { instanceId: 'cltest', font_download_enabled: false, admins: ['mock:514:11'] }
  const session = { messageId: 'msg', user: { authority: 3 }, platform: 'mock', selfId: '514', guildId: group, channelId: group, isDirect: false, userId: '11' }
  for (let index = 0; index < 4; index++) {
    const fiber = ctx.plugin(chatluna, config)
    await fiber
    assert.deepEqual([...actions.keys()], commandSpecs.map(c => c.path))
    const add = actions.get('steam.addid')!
    const help = actions.get('steam.help')!
    const unknown = { ...session, user: undefined }
    assert.match(await help({ session: unknown }, ''), /权限/)
    assert.match(await help({ session: { ...unknown, observeUser: async () => { throw Error('unavailable') } } }, ''), /权限/)
    assert.match(await help({ session: { ...unknown, observeUser: async () => ({authority: 1}) } }, ''), /Steam 状态监控/)
    assert.match(await add({ session: { ...session, userId: '22' } }, '12345678'), /管理员/)
    assert.match(await add({ session: { ...session, messageId: undefined } }, '12345678'), /管理员/)
    assert.match(await add({ session: { ...session, user: { authority: 1 } } }, '12345678'), /管理员/)
    if (index === 0) {
      assert.match(await add({ session }, '12345678'), /76561197972611406/)
      await probe(ctx.database as unknown as Db)
    }
    if (index === 0) {
      assert.match(await actions.get('steam.list')!({ session }, 'text'), /76561197972611406/)
      const tagged = { session: { ...session, elements: [{type:'at',attrs:{id:'22'}}] } }
      await add(tagged, '12345678 <at id="22"/> Keeper')
      await add(tagged, '12345678 <at id="22"/>')
    }
    const list = await actions.get('steam.list')!({ session }, 'text')
    assert.match(list, /Keeper/)
    for (const command of ['steamwho','在干嘛']) {
      const other = { ...session, channelId:'Test_B', guildId:'Test_B', user:{authority:1} }
      const query = actions.get(command)!
      assert.match(await query({session:other},'22'), /本群未订阅/)
      assert.match(await query({session:{...other,elements:[{type:'at',attrs:{id:'22'}}]}},''), /本群未订阅/)
      assert.match(await query({session:{...other,isDirect:true}},'22'), /有效群聊/)
    }
    await fiber.dispose()
    assert.equal(await add({ session }, '99999999'), undefined)
    actions.clear()
  }
})

test('Cordis routes only a live, scoped price reply before chat and ignores quoted text', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(Database)
  await ctx.plugin(MemoryDriver, {})
  ctx.provide('koishi', {})
  ctx.provide('satori', { bots: [] })
  let now = Date.now(), translations = 0
  t.mock.method(Date, 'now', () => now)
  ctx.provide('ai', { chat(model: string) {
    assert.equal(model, 'provider:model-name')
    translations++
    return { bind: async () => ({ async *call() {
      yield { type: 'block-end', block: { type: 'text', text: 'Alpha' } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } }) }
  } })
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.pathname === '/games/search/v1') return Response.json(url.searchParams.get('title') === 'Alpha'
      ? [{ id: 'a', title: 'Alpha', appid: 42 }, { id: 'b', title: 'Beta' }] : [])
    if (url.pathname === '/api/appdetails') return Response.json({ 42: { success: true,
      data: { name: 'Alpha', price_overview: { currency: 'CNY', final: 500, initial: 1000 } } } })
    return Response.json([])
  })
  type Args = { session: ChatSession, steamPriceSelection?: true }
  Object.defineProperty(ctx, 'middleware', { value: () => {} })
  let price!: (args: Args, input: string) => Promise<string>
  Object.defineProperty(ctx, 'command', { value: (path: string, options: { captureQuote?: boolean }) => ({
    action(fn: typeof price) {
      if (path.startsWith('steam.price ')) {
        assert.equal(options.captureQuote, false)
        price = fn
      }
    },
  }) })
  const fiber = ctx.plugin(chatluna, { instanceId: 'quoted', notify_send_image: false,
    itad_api_key: 'local-only', price_translation_model: 'provider:model-name' })
  await fiber
  const session = { messageId: 'msg', user: { authority: 1 }, platform: 'onebot', selfId: '514',
    guildId: group, channelId: group, userId: '22', content: '<at id="514"/> 1',
    stripped: { content: '1', hasAt: true, appel: true }, quote: { content: '候选'.repeat(80) } }
  const parse = (s: ChatSession) => (ctx as unknown as {
    bail(event: 'before-parse', content: string | undefined, session: ChatSession): { steamPriceSelection: true } | undefined
  }).bail('before-parse', s.content, s)
  assert.equal(parse(session), undefined)
  const list = await price({ session }, '中文标题')
  assert.match(list, /180 秒.*\n1\. Alpha\n2\. Beta/)
  assert.doesNotMatch(list, /<img/)
  assert.equal(translations, 1)
  for (const patch of [{ userId: 'other' }, { selfId: 'other' }, { channelId: 'other' }, { isDirect: true },
    { stripped: { ...session.stripped, appel: false } }, { messageId: '' }]) {
    assert.equal(parse({ ...session, ...patch }), undefined)
  }
  const parsed = parse(session)
  assert.deepEqual(parsed, { name: 'steam.price', args: ['1'], steamPriceSelection: true } as const)
  const result = await price({ session, ...parsed }, '1')
  assert.match(result, /Steam CNY 5\.00/)
  assert.ok(result.endsWith('https://store.steampowered.com/app/42/'))
  assert.equal(parse(session), undefined)
  await price({ session }, 'Alpha')
  assert.ok(parse({ ...session, stripped: undefined, content: '1' }))
  now += 180000
  assert.equal(parse(session), undefined)
})

test('price replies contain just a card and verified URL, with full text on renderer failure', async t => {
  const ctx = new Context()
  await ctx.plugin(Database)
  await ctx.plugin(MemoryDriver, {})
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.pathname === '/games/search/v1') return Response.json([{ id: 'a', title: 'Alpha',
      appid: url.searchParams.get('title') === 'Alpha' ? 42 : null }])
    if (url.pathname === '/games/info/v2') return Response.json({ id: 'a', appid: 4294967296 })
    if (url.pathname === '/games/prices/v3') return Response.json([{ id: 'a', deals: [
      { shop: { id: 61 }, price: { amount: 4, currency: 'CNY' }, cut: 60 },
      { shop: { name: 'Shop' }, price: { amount: 3, currency: 'CNY' }, cut: 70 },
    ] }])
    if (url.pathname === '/api/appdetails') return Response.json({ 42: { success: true, data: { name: 'Alpha' } } })
    if (url.pathname.includes('GetAppReviews')) return Response.json({ response: { query_summary: {
      total_reviews: 100, total_positive: 90 } } })
    return Response.json([])
  })
  const runtime = mount({ instanceId: 'price-output', itad_api_key: 'local-only', notify_send_text: true, font_download_enabled: false },
    ctx.model as unknown as Model, ctx.database as unknown as Db, () => [], assert.fail)
  t.after(async () => { await runtime.dispose(); await ctx.fiber.dispose() })
  const session = { messageId: 'm', platform: 'mock', selfId: 'bot', channelId: group, userId: 'a', user: { authority: 1 } }
  assert.match((await runtime.invoke(session, 'game', '42'))!, /^<img src="data:image\/png;base64,iVBOR[A-Za-z0-9+/=]+"\/>$/)
  let fail = false
  const image = 'data:image/png;base64,iVBOR'
  t.mock.method(Cards.prototype, 'draw', async (card: Parameters<Cards['draw']>[0]) => {
    if (fail) throw Error('no fonts')
    if (card.games.length) assert.match(card.details!.reviews![0], /90%/)
    return image
  })
  const link = 'https://store.steampowered.com/app/42/'
  assert.equal(await runtime.invoke(session, 'price', 'Alpha'), '<img src="' + image + '"/>\n' + link)
  assert.equal(await runtime.invoke(session, 'px', 'Unknown'), '<img src="' + image + '"/>')
  assert.equal(await runtime.invoke(session, 'game', '42'), '<img src="' + image + '"/>')
  fail = true
  assert.ok((await runtime.invoke(session, 'game', '42'))!.endsWith(link))
  const text = await runtime.invoke(session, 'px', 'Alpha')
  assert.match(text!, /Steam CNY 4\.00（-60%）.*Shop CNY 3\.00（-70%）/)
  assert.ok(text!.endsWith(link))
})

test('standard Koishi uses the bound bot for a proactive notice and disposes its timer', async t => {
  const app = new App({ prefix: ['/'] })
  let time = Date.parse('2026-12-01T10:00:00+08:00'), calls = 0
  t.mock.method(Date, 'now', () => time)
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.hostname === 'store.steampowered.com') {
      if (url.pathname.includes('storesearch')) return Response.json({ items: [{ id: 1, name: 'First' }, { id: 2, name: 'Second' }] })
      const id = url.searchParams.get('appids')!
      if (id === '731') return new Response(null, { status: 503 })
      return Response.json({ [id]: { success: true, data: { name: 'Store ' + id, is_free: true } } })
    }
    assert.equal(url.hostname, 'api.steampowered.com')
    if (url.pathname.includes('GetPlayerAchievements')) return Response.json({ playerstats: { success: true, achievements: [] } })
    if (url.pathname.includes('GetOwnedGames')) return Response.json({ response: { game_count: 0 } })
    calls++
    const player = { steamid: '76561197972611406', personastate: 1 }
    if (calls > 1) Object.assign(player, { gameid: '731', gameextrainfo: 'Sample <at id="not-a-mention"/>' })
    return Response.json({ response: { players: [player] } })
  })
  app.plugin(memory)
  app.plugin(mock, { selfId: '514' })
  const fiber = app.plugin(koishi, { instanceId: 'kpush', deliveryMode: 'observe', notify_send_image: false, font_download_enabled: false, steam_api_key: 'offline-test', fixed_poll_interval: 60 })
  await app.start()
  t.after(() => app.stop())
  await app.mock.initUser('11', 3)
  await app.mock.initChannel(group)
  const admin = app.mock.client('11', group)
  await admin.shouldReply('/steam addid 12345678', /76561197972611406/)
  await admin.shouldReply('/steam config', /本群监控 未启用/)
  await admin.shouldReply('/steam on', /本群监控已开启/)
  await app.mock.initUser('22', 1)
  const buyer = app.mock.client('22', group)
  await buyer.shouldReply('/steam price Demo test', /Second/)
  await buyer.shouldNotReply('我有 2')
  await app.mock.client('11', group).shouldNotReply('2')
  await buyer.shouldReply('2', /Store 2/)
  const quote = '<quote id="list">' + '候选'.repeat(80) + '</quote><at id="514"/> '
  await buyer.shouldReply('/steam price Demo test', /Second/)
  await buyer.shouldReply(quote + '/steam price 1', /Store 1/)
  await buyer.shouldReply('/steam price Demo test', /Second/)
  await buyer.shouldReply(quote + '2', /Store 2/)
  await buyer.shouldReply('/steam px Demo test', /Store 1/)
  await buyer.shouldReply('/steam game 3', /免费/)
  const sent: [string, string, string?][] = []
  const bot = app.bots.find((b: ChatSession) => b.selfId === '514')
  t.mock.method(bot, 'sendMessage', async (id: string, content: string, guild?: string) => {
    sent.push([id, content, guild])
    return ['mock-id']
  })
  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
  time += 11000
  await wait(1400)
  assert.equal(calls, 1)
  assert.equal(sent.length, 0)
  time += 120000
  await wait(2400)
  assert.equal(calls, 2)
  assert.equal(sent.length, 1)
  assert.equal(sent[0][0], group)
  assert.equal(sent[0][1], '🟢【76561197972611406】开始游玩 Sample &lt;at id="not-a-mention"/&gt;')
  await fiber.dispose()
  time += 180000
  await wait(1300)
  assert.equal(calls, 2)
  assert.equal(sent.length, 1)
})


test('Koishi stage stays frozen after reload, activation requires an exact snapshot and explicit verification', async t => {
  const { emptyState, targetKey, userKey } = await import('../packages/core/src/state')
  const { saveSnapshot } = await import('../packages/importer/src/snapshot')
  const { mkdtempDisposable } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const dir = await mkdtempDisposable(resolve(tmpdir(), 'ssm-host-'))
  t.after(() => dir.remove())
  const migrationFile = resolve(dir.path, 'demo.ssm')
  const app = new App({ prefix: ['/'] })
  app.plugin(memory)
  app.plugin(mock, { selfId: '514' })
  const state = emptyState()
  const route = { platform: 'mock', selfId: '514', channelId: group, guildId: group }
  const key = targetKey(route), id = '76561197972611406'
  state.target[key] = { ...route, monitor: true, achievement: true, createdAt: 1, verified: true }
  state.binding[userKey(route, '22')] = { sid: id, nickname: 'Member' }
  state.watch[id] = { primary: key, version: 'mock-sid-1', next: 0 }
  state.library[id] = { baseline: 10000, lastOk: 10000, ids: ['1', '2'], recent: [], grace: {} }
  const migrationDigest = await saveSnapshot(migrationFile, { format: 'ssm/1', state, instance: 'stage1',
    capturedAt: 100000, batch: 'f'.repeat(64), zone: 'Asia/Shanghai' })
  const config = { instanceId: 'stage1', migrationFile, migrationDigest }
  let fiber = app.plugin(koishi, { ...config, migrationMode: 'stage' })
  await app.start()
  t.after(() => app.stop())
  await app.mock.initUser('11', 3)
  await app.mock.initUser('22', 1)
  await app.mock.initChannel(group)
  const admin = app.mock.client('11', group)
  const user = app.mock.client('22', group)
  await admin.shouldReply('/steam list', /已暂停/)
  await fiber.dispose()
  fiber = app.plugin(koishi, { instanceId: 'stage1' })
  await app.lifecycle.flush()
  await user.shouldReply('/steam mygames', /已暂停/)
  await fiber.dispose()
  fiber = app.plugin(koishi, { ...config, migrationMode: 'activate' })
  await app.lifecycle.flush()
  await user.shouldReply('/steam mygames', /绑定/)
  const [row] = await app.database.get('ssm_target', { instance: 'stage1' })
  assert.equal(JSON.parse(row.payload).verified, false)
  await admin.shouldReply('/steam addid 12345678 <at id="22"/> Member', /已订阅/)
  await user.shouldReply('/steam mygames', /共 2 款/)
  assert.equal((await app.database.get('ssm_watch', { instance: 'stage1' })).length, 1)
})


test('Koishi Console adds the built page, enforces signed-in auth and unregisters both listeners', async t => {
  const { Console } = require('@koishijs/console')
  class OfflineConsole extends Console {
    resolveEntry() { return [] }
  }
  const app = new App()
  app.plugin(memory)
  app.plugin(OfflineConsole)
  const fiber = app.plugin(koishi, { instanceId: 'console_test', font_download_enabled: false })
  await app.start()
  t.after(() => app.stop())
  await app.lifecycle.flush()
  const service = app.console
  const endpoint = service.listeners['ssm/admin/console_test']
  assert.equal(endpoint.authority, 3)
  assert.equal(Object.keys(service.entries).length, 1)
  const auth = { id: 123, authority: 3, expiredAt: Date.now() + 60000 }
  for (const invalid of [undefined, { ...auth, expiredAt: 0 }, { ...auth, authority: 1 }]) {
    assert.throws(() => endpoint.callback.call({ auth: invalid }, 'ssm.settings_get', {}), /管理员/)
  }
  const response = await endpoint.callback.call({ auth }, 'ssm.settings_get', {})
  assert.equal(response.result.theme, 'glass')
  const updated = await endpoint.callback.call({ auth }, 'ssm.settings_update', { version: response.version, patch: { image_render_style: 'classic' } })
  assert.equal(updated.error, undefined)
  await fiber.dispose()
  await app.lifecycle.flush()
  assert.equal(service.listeners['ssm/admin/console_test'], undefined)
  assert.equal(service.listeners['ssm/status/console_test'], undefined)
  assert.equal(Object.keys(service.entries).length, 0)
})

for (const services of [['chatluna:webui'], ['chatluna_webui'], ['chatluna:webui', 'chatluna_webui']])
test('Cordis v2 UI entry and authenticated actions via ' + services.join(' + '), async t => {
  const { registerHooks } = await import('node:module')
  const ctx = new Context()
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const schema = "const value=new Proxy({}, {get:()=>()=>value});export const Schema=value"
      const access = "export async function requireActionLevel(ctx, action, level){if(await ctx.permissions.levelOf(action.user)<level)throw Error('forbidden')}"
      if (specifier === '@chatluna/schema' || specifier === '@chatluna/ui-server')
        return { url:'data:text/javascript,'+encodeURIComponent(specifier.endsWith('/schema')?schema:access), shortCircuit:true }
      return nextResolve(specifier, context)
    },
  })
  t.after(async () => { hooks.deregister(); await ctx.fiber.dispose() })
  await ctx.plugin(Database)
  await ctx.plugin(MemoryDriver, {})
  ctx.provide('koishi', {})
  ctx.provide('satori', { bots: [] })
  Object.defineProperty(ctx, 'command', {value:()=>({action(){}})})
  Object.defineProperty(ctx, 'middleware', {value:()=>{}})
  ctx.provide('permissions', {levelOf: (id:string)=>id==='alice'?3:1})
  const actions=new Map<string, Function>()
  const entries:string[]=[]
  for (const service of services) ctx.provide(service, {
    entries: {},
    addEntry(files:{bundle:string}) {entries.push(files.bundle)},
    action(id:string, options:{authenticated:boolean}, fn:Function){
      assert.equal(options.authenticated,true)
      assert.ok(!actions.has(id))
      actions.set(id,fn)
    },
  })
  const fiber=ctx.plugin(chatluna,{instanceId:'v2ui',font_download_enabled:false})
  await fiber
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(entries,['../dist/client.js'])
  const discover=actions.get('ssm.instances')!
  await assert.rejects(discover({authority:5},{user:'bob'}),/forbidden/)
  const directory=await discover({},{user:'alice'})
  assert.deepEqual(directory.instances,['v2ui'])
  assert.deepEqual(Object.keys(directory).sort(),['instances','version'])
  assert.match(directory.version,/^\d+\.\d+\.\d+/)
  const admin=actions.get('ssm.admin.v2ui')!
  const op='ssm.settings_get'
  await assert.rejects(admin({op,data:{authority:5}},{user:'bob'}),/forbidden/)
  const result=await admin({op},{user:'alice'})
  assert.equal(result.result.theme,'glass')
  const edit=await admin({op:'ssm.settings_update',data:{version:result.version,patch:{image_render_style:'classic'}}},{user:'alice'})
  assert.ok(edit.result)
  assert.equal((await admin({op},{user:'alice'})).result.theme,'classic')
  await fiber.dispose()
  await assert.rejects(admin({op},{user:'alice'}),/不可用|inactive context/)
})

test('rank sends a single PNG, text on request or on rendering failure', async t => {
  const { FakeDb } = await import('./fake-db')
  const { calendar } = await import('../packages/core/src/rules')
  const runtime = mount({ instanceId: 'rank-only', font_download_enabled: false },
    { extend() {} }, new FakeDb(), () => [], () => {})
  t.after(() => runtime.dispose())
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }))
  const session = { platform:'onebot', selfId:'bot', channelId:'g', guildId:'g', userId:'alice', messageId:'m', user:{authority:3} }
  await runtime.invoke(session, 'addid', '12345678')
  const { repo, media } = runtime.monitor.deps
  const sid = Object.keys(repo.read().watch)[0]
  const date = calendar(runtime.monitor.settings().timeZone)(Date.now()).dayKey(0)
  await repo.write(s => { s.daily.x = {sid, date, gameId:'42', minutes:15, title:'游戏'} })
  assert.match((await runtime.invoke(session, 'rank'))!, /^<img src="data:image\/png;base64,iVBOR[A-Za-z0-9+/=]+"\/>$/)
  assert.match((await runtime.invoke(session, 'rank', 'text'))!, /15 分钟/)
  media!.draw = async () => { throw Error('no renderer') }
  assert.match((await runtime.invoke(session, 'rank'))!, /15 分钟/)
})

test('ordinary legacy admin bindings become active on startup, imported accounts remain isolated', async t => {
  const { FakeDb } = await import('./fake-db')
  const { userKey } = await import('../packages/core/src/state')
  for (const imported of [true, false]) {
    const db = new FakeDb()
    const start = () => mount({ instanceId: 'bindings-' + imported, font_download_enabled: false }, { extend() {} }, db, () => [], assert.fail)
    const runtime = start()
    const session = { platform:'onebot', selfId:'bot', channelId:'g', guildId:'g', userId:'alice', messageId:'m', user:{authority:3} }
    await runtime.invoke(session, 'addid', '12345678')
    const key = userKey(session, '1234567')
    await runtime.monitor.deps.repo.write(s => {
      s.binding[key] = {sid:Object.keys(s.watch)[0], nickname:'*', verified:false}
      if (imported) s.import.snapshot = true
    })
    await runtime.dispose()
    const next = start()
    t.after(() => next.dispose())
    await next.ready
    assert.equal(next.monitor.deps.repo.read().binding[key].verified, !imported)
  }
})
