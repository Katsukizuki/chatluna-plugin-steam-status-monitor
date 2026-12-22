import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { Context } from 'cordis'
import { Database } from 'minato'
import { MemoryDriver } from '@minatojs/driver-memory'
import { commandSpecs, type ChatSession } from '../packages/runtime/src/host'
import type { Db } from '../packages/runtime/src/repository'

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
  await member.shouldReply('steam.list', /Foo/)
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
    await admin.shouldReply('/steam list', /Foo/)
    await admin.shouldReply('/steam config', /本群监控 未启用/)
  }
  assert.equal((await app.database.get('ssm_watch', {})).length, 2)
})

test('Cordis 4 with Minato 4 and a simulated v2 command provider', async t => {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(Database).await()
  await ctx.plugin(MemoryDriver, {}).await()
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
    await fiber.await()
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
      assert.match(await actions.get('steam.list')!({ session }, ''), /76561197972611406/)
      const tagged = { session: { ...session, elements: [{type:'at',attrs:{id:'22'}}] } }
      await add(tagged, '12345678 <at id="22"/> Keeper')
      await add(tagged, '12345678 <at id="22"/>')
    }
    const list = await actions.get('steam.list')!({ session }, '')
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
  const fiber = app.plugin(koishi, { instanceId: 'kpush', notify_send_image: false, font_download_enabled: false, steam_api_key: 'offline-test', fixed_poll_interval: 60 })
  await app.start()
  t.after(() => app.stop())
  await app.mock.initUser('11', 3)
  await app.mock.initChannel(group)
  await app.mock.client('11', group).shouldReply('/steam addid 12345678', /76561197972611406/)
  await app.mock.initUser('22', 1)
  const buyer = app.mock.client('22', group)
  await buyer.shouldReply('/steam price Demo test', /Second/)
  await buyer.shouldNotReply('我有 2')
  await app.mock.client('11', group).shouldNotReply('2')
  await buyer.shouldReply('2', /Store 2/)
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

test('Cordis v2 UI contract with simulated SDK entry, authenticated actions and client-supplied authority ignored', async t => {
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
  await ctx.plugin(Database).await()
  await ctx.plugin(MemoryDriver, {}).await()
  ctx.provide('koishi', {})
  ctx.provide('satori', { bots: [] })
  Object.defineProperty(ctx, 'command', {value:()=>({action(){}})})
  Object.defineProperty(ctx, 'middleware', {value:()=>{}})
  ctx.provide('permissions', {levelOf: (id:string)=>id==='alice'?3:1})
  const actions=new Map<string, Function>()
  const entries:string[]=[]
  ctx.provide('chatluna_webui', {
    entries: {},
    addEntry(files:{bundle:string}) {entries.push(files.bundle)},
    action(id:string, options:{authenticated:boolean}, fn:Function){
      assert.equal(options.authenticated,true)
      actions.set(id,fn)
    },
  })
  const fiber=ctx.plugin(chatluna,{instanceId:'v2ui',font_download_enabled:false})
  await fiber.await()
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
