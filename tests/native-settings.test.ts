import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mount } from '../packages/runtime/src/host'
import { Repository } from '../packages/runtime/src/repository'
import { FakeDb } from './fake-db'
import { applyNative, liveDefaults, liveKeys, nativeValues } from '../scripts/p13-settings'
import { updateSetting } from '../packages/runtime/src/commands'
import { fixture, group, sid } from './admin-fixture'

const notifications = { enable_user_online_notify: true, enable_user_offline_notify: true }

// Run the actual native update handler without the UI schema or the deployment's
// file/OneBot bootstrap. The runtime, repository and network client are real.
const nativeEntry = (async () => {
  const bundle = await build({
    entryPoints: ['scripts/p13-native.mjs'], platform: 'node', format: 'esm', bundle: true, write: false,
    plugins: [{ name: 'native-test', setup(builder) {
      builder.onResolve({ filter: /^@chatluna\/schema$/ }, args => ({ path: args.path, namespace: 'stub' }))
      builder.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const Schema = new Proxy({}, { get: () => () => Schema })' }))
    } }],
  })
  return import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
})()

for (const phase of ['create', 'upsert', 'success']) {
  test('H2 native settings and endpoints stay committed during journal writes: ' + phase, async t => {
    const entry = await nativeEntry
    const db = new FakeDb(), instanceId = 'native_commit'
    const serverKey = 'B'.repeat(32)
    const runtime = mount({ instanceId, steam_api_key: serverKey }, { extend() {} }, db, () => [], () => {},
      undefined, undefined, undefined, 'managed')
    t.after(() => runtime.dispose())
    const { monitor } = runtime, { repo, steam } = monitor.deps
    const initial = { ...notifications, steam_api_base: 'https://before.invalid', itad_api_key: 'old-itad', sgdb_api_key: 'old-sgdb' }
    const next = { rank_push_hour: 21, notify_send_text: false, fixed_poll_interval: 120,
      steam_api_base: 'https://after.invalid', steam_api_key: 'F'.repeat(32), itad_api_key: 'new-itad', sgdb_api_key: 'new-sgdb' }
    let update!: (input: typeof next) => Promise<void>, published = 0
    const native = entry.apply({ on(event: string, fn: typeof update) {
      assert.equal(event, 'internal/update')
      update = fn
    } }, initial)
    assert.equal(await native.connect(runtime, () => published++, serverKey), true)
    await repo.write(s => {
      s.settings.overrides = { image_render_style: 'classic' }
      s.presence[sid] = { pending: { detected: 2, lastSeen: 1 } }
      s.watch[sid] = { primary: group, next: 555, version: 'watch' }
    })
    const before = monitor.settings(), saved = structuredClone(repo.read())
    const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>()
    const create = db.create.bind(db), upsert = db.upsert.bind(db)
    db.create = async (table, row) => {
      if (table === 'ssm_commit') {
        entered.resolve()
        await resume.promise
        if (phase === 'create') throw Error('journal failed')
      }
      await create(table, row)
    }
    db.upsert = async (table, rows) => {
      if (phase === 'upsert' && table === 'ssm_settings') throw Error('upsert failed')
      await upsert(table, rows)
    }
    const requests: URL[] = []
    t.mock.method(globalThis, 'fetch', async (input: URL) => {
      requests.push(new URL(input))
      return Response.json({ response: { players: [] } })
    })
    const pending = update(next)
    await entered.promise
    const during = monitor.settings()
    const snapshot = structuredClone(repo.read())
    await steam.summaries([sid], monitor.signal)
    // A monitor tick queued behind the commit must see matching native and runtime settings.
    const observer = phase === 'success' ? repo.write(s => {
      const settings = monitor.settings(s)
      return [s.settings.native?.rank_push_hour, settings.rank_push_hour, settings.steam_api_base, settings.itad_api_key]
    }) : undefined
    resume.resolve()
    if (phase === 'success') await pending
    else await assert.rejects(pending, /failed/)
    assert.deepEqual(during, before)
    assert.deepEqual(snapshot, saved)
    assert.equal(requests[0].hostname, 'before.invalid')
    assert.equal(requests[0].searchParams.get('key'), serverKey)
    await steam.summaries([sid], monitor.signal)
    assert.equal(published, phase === 'success' ? 1 : 0)
    if (phase === 'success') {
      assert.deepEqual(await observer, [21, 21, next.steam_api_base, next.itad_api_key])
      assert.equal(monitor.settings().rank_push_hour, 21)
      assert.equal(monitor.settings().notify_send_text, false)
      assert.equal(monitor.settings().image_render_style, 'classic')
      assert.equal(monitor.settings().itad_api_key, next.itad_api_key)
      assert.equal(monitor.settings().sgdb_api_key, next.sgdb_api_key)
      assert.equal(repo.read().presence[sid].pending, undefined)
      assert.equal(repo.read().watch[sid].next, 0)
      assert.equal(requests[1].hostname, 'after.invalid')
      assert.equal(requests[1].searchParams.get('key'), next.steam_api_key)
    } else {
      assert.deepEqual(monitor.settings(), before)
      assert.deepEqual(repo.read(), saved)
      assert.equal(requests[1].hostname, 'before.invalid')
      assert.equal(requests[1].searchParams.get('key'), serverKey)
    }
    assert.doesNotMatch(JSON.stringify([...db.data.values()].flatMap(rows => [...rows.values()])), /-itad|-sgdb|F{32}|B{32}|\.invalid/)
    db.upsert = upsert
    const reopened = new Repository(db, instanceId)
    await reopened.load()
    // Only writes that created a journal can be completed by normal crash recovery.
    assert.equal(reopened.read().settings.native?.rank_push_hour, phase === 'create' ? 8 : 21)
  })
}

test('H2 overlapping native updates compare against the latest successful save and can restore the original endpoint', async t => {
  const entry = await nativeEntry, db = new FakeDb()
  const runtime = mount({ instanceId: 'native_order' }, { extend() {} }, db, () => [], () => {},
    undefined, undefined, undefined, 'managed')
  t.after(() => runtime.dispose())
  const initial = { steam_api_base: 'https://before.invalid', rank_push_hour: 8 }
  let update!: (patch: typeof initial) => Promise<void>
  const published: [number, string][] = []
  const native = entry.apply({ on(_: string, fn: typeof update) { update = fn } }, initial)
  assert.equal(await native.connect(runtime, () => {
    const settings = runtime.monitor.settings()
    published.push([settings.rank_push_hour, settings.steam_api_base])
  }, 'B'.repeat(32)), true)
  const held = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>()
  const create = db.create.bind(db)
  db.create = async (table, row) => {
    held.resolve()
    await resume.promise
    await create(table, row)
  }
  const first = update({ steam_api_base: 'https://changed.invalid', rank_push_hour: 21 })
  await held.promise
  const revert = update(initial)
  resume.resolve()
  await Promise.all([first, revert])
  assert.deepEqual(published, [[21, 'https://changed.invalid'], [8, 'https://before.invalid']])
  await assert.rejects(update({ ...initial, steam_api_base: 'http://invalid' }))
  await update({ ...initial, rank_push_hour: 9 })
  assert.deepEqual(published.at(-1), [9, 'https://before.invalid'])
})

test('H2 failed first native commit does not preinstall preferences or optional credentials', async t => {
  const entry = await nativeEntry, db = new FakeDb()
  const runtime = mount({ instanceId: 'native_boot' }, { extend() {} }, db, () => [], () => {},
    undefined, undefined, undefined, 'managed')
  t.after(() => runtime.dispose())
  assert.equal(await runtime.ready, true)
  const before = runtime.monitor.settings()
  db.create = async () => { throw Error('journal failed') }
  const native = entry.apply({ on() {} }, { rank_push_hour: 21, itad_api_key: 'fake', sgdb_api_key: 'fake' })
  await assert.rejects(native.connect(runtime, () => assert.fail(), 'B'.repeat(32)), /journal failed/)
  assert.deepEqual(runtime.monitor.settings(), before)
  assert.equal(runtime.monitor.deps.repo.read().settings.native, undefined)
})

test('H2 built ChatLuna runtime commits key-only updates and restores server credentials without writing secrets', async t => {
  const entry = await nativeEntry
  const { mountLive } = await import(pathToFileURL(resolve('packages/chatluna/lib/index.js')).href)
  const db = new FakeDb(), serverKey = 'B'.repeat(32)
  let update!: (input: object) => Promise<void>
  const ctx = {
    model: { extend() {} }, database: db, middleware() {}, effect() {}, satori: { bots: [] },
    logger: { debug() {}, warn() {} }, on(event: string, fn: typeof update) {
      if (event === 'internal/update') update = fn
    },
  }
  const live = mountLive(ctx, { instanceId: 'native_keys', apiKey: serverKey, player: '12345678',
    route: { platform: 'mock', selfId: '1234', channelId: '123456', guildId: '123456' },
    manageGroups: true, verify: async () => undefined })
  t.after(() => live.dispose())
  const native = entry.apply(ctx, {})
  assert.equal(await native.connect(live.runtime, () => {}, serverKey), true)
  const { config } = live.runtime.monitor.deps
  const saved = structuredClone(db.data)
  const newKey = 'A'.repeat(32)
  await update({ steam_api_key: newKey, sgdb_api_key: 'new-sgdb', itad_api_key: 'new-itad' })
  assert.deepEqual([config.steam_api_key, config.sgdb_api_key, config.itad_api_key], [newKey, 'new-sgdb', 'new-itad'])
  assert.deepEqual(db.data, saved)
  await update({})
  assert.deepEqual([config.steam_api_key, config.sgdb_api_key, config.itad_api_key], [serverKey, '', ''])
  assert.deepEqual(db.data, saved)
})

test('H2 enabling achievement polling on a committed native update tracks an active game', async () => {
  const { monitor, repo, now } = await fixture()
  await applyNative(monitor, { enable_achievement_poll: false })
  await repo.write(s => {
    s.playing[sid] = { sid, groupId: group, gameId: '570', title: 'Game', state: 'playing', startedAt: now() }
  })
  await applyNative(monitor, { enable_achievement_poll: true })
  assert.equal(Object.keys(repo.read().achievement_task).length, 1)
  await applyNative(monitor, { enable_achievement_poll: false })
  assert.deepEqual(repo.read().achievement_task, {})
})

test('P13 native settings only store public preferences and keep single-group defaults', async () => {
  const { monitor, repo } = await fixture()
  const input = { ...notifications, instanceId: 'other', deliveryMode: 'observe', pilotTargets: ['other'],
    steam_api_key: 'example', sgdb_api_key: 'example', itad_api_key: 'example' }
  const before = { ...monitor.deps.config }
  await repo.write(s => { s.settings.overrides = { ...notifications } })
  await applyNative(monitor, input)
  assert.equal(liveKeys.length, 41)
  assert.deepEqual(repo.read().settings.native, { ...liveDefaults, ...notifications })
  assert.deepEqual(monitor.settings(), { ...before, ...liveDefaults, ...notifications })
  assert.equal(monitor.settings().fixed_poll_interval, 60)
  assert.equal(monitor.settings().retry_times, 1)
  assert.equal(monitor.settings().owned_games_notify_style, 'compact')
})

test('P13 invalid native settings do not partially update the running monitor', async () => {
  const { monitor, repo } = await fixture()
  await applyNative(monitor, notifications)
  const before = monitor.settings()
  const state = repo.read()
  for (const patch of [{ fixed_poll_interval: -1 }, { rank_push_minute: 60 }, { notify_quiet_hours: '24,0' },
    { smart_poll_intervals: '1,2,3,4,5,1441' }, { image_render_style: 'bad' }]) {
    await assert.rejects(applyNative(monitor, { ...patch, notify_send_image: false }))
    assert.deepEqual(monitor.settings(), before)
    assert.equal(repo.read(), state)
  }
  assert.equal(nativeValues({ notify_quiet_hours: '22，07' }).notify_quiet_hours, '22,7')
})

test('P13 native saves and restarts respect unrelated command overrides', async () => {
  const { monitor, repo } = await fixture()
  await applyNative(monitor, notifications)
  await repo.write(s => {
    updateSetting(monitor, s, 'image_render_style', 'classic')
    updateSetting(monitor, s, 'notify_send_text', false)
    s.watch[sid].next = 1234
  })
  const next = { ...notifications, rank_push_hour: 9 }
  await applyNative(monitor, next)
  assert.equal(monitor.settings().image_render_style, 'classic')
  assert.equal(repo.read().watch[sid].next, 1234)

  const restarted = await fixture()
  await restarted.repo.write(s => { s.settings = structuredClone(repo.read().settings) })
  await applyNative(restarted.monitor, next)
  assert.equal(restarted.monitor.settings().image_render_style, 'classic')
  await applyNative(restarted.monitor, { ...next, image_render_style: 'classic' })
  assert.deepEqual(restarted.repo.read().settings.overrides, { notify_send_text: false })
  await applyNative(restarted.monitor, next)
  assert.equal(restarted.monitor.settings().image_render_style, 'glass')
  assert.equal(restarted.monitor.settings().notify_send_text, false)
})

test('P13 native poll and offline switches also update watch and pending state', async () => {
  const { monitor, repo } = await fixture()
  await repo.write(s => { s.settings.overrides = { ...notifications } })
  await applyNative(monitor, notifications)
  await repo.write(s => {
    s.watch[sid].next = 1234
    s.presence[sid] = { pending: { detected: 10, lastSeen: 9 } }
  })
  await applyNative(monitor, { ...notifications, enable_user_offline_notify: false, fixed_poll_interval: 120 })
  assert.equal(repo.read().watch[sid].next, 0)
  assert.equal(repo.read().presence[sid].pending, undefined)
  assert.equal(monitor.settings().enable_user_offline_notify, false)
  assert.equal(monitor.settings().enable_user_online_notify, true)
  assert.equal(monitor.settings().fixed_poll_interval, 120)
})
