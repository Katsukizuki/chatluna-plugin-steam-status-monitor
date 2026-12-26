import test from 'node:test'
import assert from 'node:assert/strict'
import { configure } from '../packages/core/src/config'
import { type Actor, targetKey, userKey } from '../packages/core/src/state'
import { calendar, nextPoll, intervals } from '../packages/core/src/rules'
import type { Snapshot } from '../packages/core/src/game'
import { Monitor } from '../packages/runtime/src/monitor'
import { Commands } from '../packages/runtime/src/commands'
import { Repository } from '../packages/runtime/src/repository'
import { FakeDb } from './fake-db'
import { resolveId, steamClient, SteamError, type SteamClient } from '../packages/runtime/src/steam'
import { trimQueue } from '../packages/runtime/src/delivery'

const sid = '76561198000000001'
const actor: Actor = { platform: 'mock', selfId: 'bot1', guildId: 'group', channelId: 'A',
  userId: 'user', direct: false, admin: true, mentions: [] }
const second: Actor = { ...actor, channelId: 'B_Bb' }

async function setup(overrides = {}) {
  const config = configure({ steam_api_key: 'test-only', fixed_poll_interval: 60, ...overrides })
  const db = new FakeDb()
  const repo = new Repository(db, 'test')
  const sent: string[] = []
  const calls: string[][] = []
  let time = Date.parse('2026-10-01T10:00:00+08:00')
  let current: Partial<Snapshot> = { personastate: 1 }
  const steam: SteamClient = {
    async summaries(ids) {
      calls.push(ids)
      return ids.map(steamid => ({ steamid, ...current }))
    },
    async vanity() { return sid },
    async owned() { return [] },
  }
  const deps = { repo, steam, config, now: () => time, warn() {},
    messenger: { async send(target: { channelId: string }, text: string): Promise<'retry'|'sent'|'uncertain'> {
      sent.push(target.channelId + ':' + text)
      return 'sent'
    } },
  }
  const monitor = new Monitor(deps)
  await monitor.init()
  const commands = new Commands(monitor)
  const admin = (cmd: string, raw = '', user = actor) => commands.execute(user, cmd, raw)
  async function observe(next: Partial<Snapshot>, elapsed = 60_000) {
    time += elapsed
    current = next
    await monitor.poll()
    await monitor.flush()
  }
  return { monitor, admin, deps, config, db, steam, repo, calls, sent, observe, advance(ms: number) { time += ms } }
}

test('ID normalization and time boundaries', async () => {
  const { steam, monitor } = await setup()
  for (const s of [sid, 's.team/p/' + sid, 'https://steamcommunity.com/profiles/' + sid, 'steamcommunity.com/id/demo']) {
    assert.equal(await resolveId(s, steam, monitor.signal), sid)
  }
  await assert.rejects(resolveId('https://steamcommunity.com.example/profiles/' + sid, steam, monitor.signal))
  assert.equal(nextPoll(25_000, 30, intervals), 60_000)
  const shanghai = calendar('Asia/Shanghai')
  assert.equal(shanghai(Date.parse('2026-01-02T03:59:59+08:00')).dayKey(), '2026-01-01')
  assert.equal(shanghai(Date.parse('2026-01-02T04:00:00+08:00')).dayKey(), '2026-01-02')
})

test('new groups opt in separately, including a linked group with its primary switched off', async () => {
  const { admin, repo, observe, sent, calls } = await setup()
  await admin('addid', sid)
  await admin('push_group', sid, second)
  await observe({ personastate: 1 })
  assert.equal(calls.length, 0)
  assert.match(await admin('on', '', second), /已开启/)
  await observe({ personastate: 1 })
  await observe({ gameid: '10' })
  assert.equal(sent.length, 1)
  assert.match(sent[0], /^B_Bb:/)
  const started = repo.read().playing[sid].startedAt
  await admin('on')
  await admin('off', '', second)
  assert.equal(repo.read().playing[sid].startedAt, started)
  await observe({ gameid: '20' })
  assert.ok(sent.length > 1)
  assert.ok(sent.slice(1).every(message => message.startsWith('A:')))
  await admin('off')
  assert.equal(repo.read().playing[sid], undefined)
  const count = calls.length
  await observe({ gameid: '30' })
  assert.equal(calls.length, count)
})

test('one primary, revalidated linked route, promotion keeps the same session, persisted off', async () => {
  const { admin, repo, observe, sent, db } = await setup()
  await Promise.all([admin('addid', sid), admin('addid', sid, second)])
  await admin('on')
  await admin('on', '', second)
  assert.equal(Object.keys(repo.read().watch).length, 1)
  assert.equal(repo.read().link[sid].length, 1)
  await observe({ personastate: 1 })
  await observe({ gameid: '730', gameextrainfo: 'Game' })
  assert.equal(sent.length, 2)
  const start = repo.read().playing[sid].startedAt
  await admin('delid', sid)
  assert.equal(repo.read().playing[sid].startedAt, start)
  assert.equal(repo.read().watch[sid].primary, targetKey(second))
  await admin('off', '', second)
  const restored = new Repository(db, 'test')
  await restored.load()
  assert.equal(restored.read().target[targetKey(second)].monitor, false)
})

test('invalid batch is atomic, capacity never creates an unrelated binding, permissions and confirmation', async () => {
  const { repo, admin } = await setup({ max_group_size: 1 })
  await admin('addid', sid + ',bad')
  assert.equal(Object.keys(repo.read().watch).length, 0)
  await admin('addid', sid, { ...actor, mentions: ['who'] })
  await admin('addid', '123456', { ...actor, mentions: ['who'] })
  assert.equal(repo.read().binding[userKey(actor, 'who')].sid, sid)
  assert.match(await admin('clear_allids', '', { ...actor, admin: false }), /管理员/)
  const preview = await admin('clear_allids')
  assert.ok(repo.read().watch[sid])
  await admin('clear_allids', preview.slice(-8))
  assert.equal(repo.read().watch[sid], undefined)
})

test('101 distinct players batch into 100+1, first valid snapshot silent even after failure', async () => {
  const { admin, steam, monitor, calls, repo, sent, observe } = await setup({ max_group_size: 101 })
  const ids = Array.from({ length: 101 }, (_, i) => String(BigInt(sid) + BigInt(i)))
  await admin('addid', ids.slice(0, 100).join(','))
  await admin('on')
  await admin('addid', ids[100])
  await admin('addid', sid, second)
  await admin('on', '', second)
  const ok = steam.summaries
  steam.summaries = async () => { throw new SteamError('unavailable') }
  await monitor.poll()
  steam.summaries = ok
  await observe({ gameid: '100' })
  assert.deepEqual(calls.map(x => x.length), [100, 1])
  assert.equal(Object.keys(repo.read().playing).length, 101)
  assert.deepEqual(sent, [])
})

test('independent deadline closes during a slow request, does not charge 180s, history survives restart', async () => {
  const { monitor, admin, observe, advance, repo, steam, sent, db } = await setup()
  await admin('addid', sid)
  await admin('on')
  await observe({ gameid: '730' })
  await observe({ personastate: 1 }, 600_000)
  const slow = Promise.withResolvers<Snapshot[]>()
  steam.summaries = () => slow.promise
  advance(180_000)
  const waiting = monitor.poll()
  await monitor.settleDue()
  await monitor.settleDue()
  await monitor.flush()
  assert.equal(Object.values(repo.read().daily)[0].minutes, 10)
  assert.equal(sent[0], 'A:👋 【' + sid + '】 不玩 AppID 730，游玩时间 10.0分钟')
  slow.resolve([])
  await waiting
  const restored = new Repository(db, 'test')
  await restored.load()
  assert.equal(Object.values(restored.read().history)[0].minutes, 10)
  assert.equal(restored.read().playing[sid], undefined)
})

test('late response after off does not reopen an old watch', async () => {
  const { admin, monitor, steam, repo } = await setup()
  await admin('addid', sid)
  await admin('on')
  const deferred = Promise.withResolvers<Snapshot[]>()
  steam.summaries = () => deferred.promise
  const waiting = monitor.poll()
  await admin('off')
  await admin('on')
  deferred.resolve([{ steamid: sid, gameid: '10' }])
  await waiting
  assert.equal(repo.read().playing[sid], undefined)
})

test('presence uses request start, not response time, and merges simultaneous online and start', async () => {
  const { admin, observe, sent, advance, monitor, steam } = await setup({ enable_user_offline_notify: true, enable_user_online_notify: true })
  await admin('addid', sid)
  await admin('on')
  await observe({ personastate: 1 })
  await observe({ personastate: 0 })
  advance(179_000)
  const slow = Promise.withResolvers<Snapshot[]>()
  const previous = steam.summaries
  steam.summaries = () => slow.promise
  const waiting = monitor.poll()
  advance(3000)
  slow.resolve([{ steamid: sid, personastate: 0 }])
  await waiting
  await monitor.flush()
  assert.equal(sent.length, 0)
  steam.summaries = previous
  await observe({ personastate: 0 }, 1000)
  assert.equal(sent[0], 'A:🌑【' + sid + '】已离线，本次在线 1.0分钟')
  await observe({ personastate: 1, gameid: '730' })
  assert.equal(sent.length, 2)
  assert.equal(sent[1], 'A:🟢【' + sid + '】开始游玩 AppID 730')
})

test('text-only notifications preserve the original name, punctuation, fractional time and offline timestamp', async () => {
  const { admin, observe, sent, monitor } = await setup({
    enable_user_offline_notify: true, enable_user_online_notify: true, notify_send_image: false,
  })
  await admin('addid', sid)
  await admin('on')
  const player = { name: '样例玩家甲' }
  await observe({ ...player, personastate: 0 })
  await observe({ ...player, personastate: 1 })
  await observe({ ...player, gameid: '3164330', gameextrainfo: 'Infinity Nikki' }, 120000)
  await observe({ ...player, personastate: 0 }, 540000)
  await observe({ ...player, personastate: 0 }, 180000)
  await monitor.settleDue()
  await monitor.flush()
  assert.deepEqual(sent, [
    'A:🔵【样例玩家甲】已上线',
    'A:🟢【样例玩家甲】开始游玩 Infinity Nikki',
    'A:👋 【样例玩家甲】 不玩 Infinity Nikki，游玩时间 9.0分钟',
    'A:🌑【样例玩家甲】已离线，本次在线 11.0分钟',
  ])
  await observe({ ...player, personastate: 1 })
  await observe({ ...player, personastate: 0 }, 93000)
  await observe({ ...player, personastate: 0 }, 180000)
  assert.equal(sent.at(-1), 'A:🌑【样例玩家甲】已离线，本次在线 1.6分钟')
})

test('filtered or quiet game still records minutes, automatic rank only once per target', async () => {
  const { admin, observe, sent, advance, monitor, deps } = await setup({ notify_quiet_hours: '10,12' })
  await admin('addid', sid)
  await admin('on')
  await admin('rank_on')
  await observe({ gameid: '730' })
  await observe({ gameid: '20' }, 601_000)
  assert.equal(sent.length, 0)
  assert.match(await admin('rank'), /10 分钟/)
  advance(Date.parse('2026-10-02T08:30:00+08:00') - deps.now())
  await monitor.daily()
  await monitor.flush()
  await monitor.daily()
  await monitor.flush()
  assert.equal(sent.length, 1)
  assert.match(sent[0], /昨日排行/)
})

test('only failed destination retries, deleted route never retargeted', async () => {
  const { admin, observe, deps, repo, monitor, advance } = await setup()
  const deliveries: string[] = []
  deps.messenger.send = async t => { deliveries.push(t.channelId); return t.channelId === 'A' ? 'sent' : 'retry' }
  await admin('addid', sid)
  await admin('on')
  await admin('push_group', sid, second)
  await admin('on', '', second)
  await observe({ personastate: 1 })
  await observe({ gameid: '730' })
  assert.equal(Object.keys(repo.read().delivery).length, 1)
  await admin('delpush_group', sid, second)
  advance(60_000)
  await monitor.flush()
  assert.deepEqual(deliveries.sort(), ['A', 'B_Bb'])
  assert.equal(Object.keys(repo.read().delivery).length, 0)
})

test('recovery replays the interrupted journal once', async () => {
  const { db, repo, monitor, admin, observe } = await setup()
  await admin('addid', sid)
  await admin('on')
  await observe({ gameid: '730' })
  db.fail = true
  await assert.rejects(observe({ gameid: '570' }, 600_000))
  assert.equal(Object.keys(repo.read().daily).length, 0)
  await monitor.stop()
  db.fail = false
  const copy = new Repository(db, 'test')
  await copy.load()
  await copy.load()
  assert.equal(Object.values(copy.read().daily)[0].minutes, 10)
  assert.equal(Object.keys(copy.read().history).length, 1)
  assert.equal(copy.read().playing[sid].gameId, '570')
})

test('HTTP implementation keeps missing persons unknown, distinguishes empty library and throttling', async () => {
  const signal = new AbortController().signal
  let response = Response.json({ response: { players: [{ steamid: sid, personastate: 1 }, { steamid: 'bad' }] } })
  const client = steamClient('test', () => 0, async () => response)
  assert.equal((await client.summaries([sid], signal)).length, 1)
  response = Response.json({ response: {} })
  await assert.rejects(client.owned(sid, true, signal), { code: 'private' })
  response = Response.json({ response: { game_count: 0 } })
  assert.deepEqual(await client.owned(sid, true, signal), [])
  response = new Response(null, { status: 429 })
  await assert.rejects(client.summaries([sid], signal), { code: 'limited' })
})

test('bounded queue and TTL', async () => {
  const { repo } = await setup()
  await repo.write(s => {
    for (let i = 0; i < 2000; i++) s.delivery[i] = { sid, target: 'T' + Math.floor(i / 110), status: 'queued',
      kind: 'start', created: i, message: 'a', attempts: 0, at: i }
    trimQueue(s, 2000)
    const items = Object.values(s.delivery)
    assert.equal(items.length, 1000)
    assert.equal(items.filter(x => x.target === 'T17').length, 100)
    trimQueue(s, 1_802_000)
    assert.equal(Object.keys(s.delivery).length, 0)
  })
})

test('owned games baseline, suppressed reappearance, text pages and per-group manual sync', async () => {
  const { monitor, steam, repo, admin, sent, advance } = await setup({ enable_owned_games_notify: true })
  await admin('addid', sid, { ...actor, mentions: [actor.userId] })
  await admin('on')
  await admin('push_group', sid, second)
  await admin('on', '', second)
  let games = [{ appid: '1', name: 'Half Test' }]
  let requests = 0
  steam.owned = async () => { requests++; return games }
  assert.match(await admin('syncgames', '', second), /成功 0/)
  assert.equal(requests, 0)
  await admin('syncgames', 'now')
  await monitor.flush()
  assert.equal(sent.length, 0)
  assert.match(await admin('mygames'), /共 1 款/)
  assert.equal(requests, 1)
  games = []
  await monitor.library.sync(true)
  advance(3600000)
  games = Array.from({ length: 10 }, (_, i) => ({ appid: String(i + 1), name: 'Game ' + i }))
  await monitor.library.sync(true)
  assert.equal(repo.read().library[sid].recent.length, 9)
  assert.equal(Object.keys(repo.read().delivery).length, 4)
  await monitor.flush()
  assert.equal(sent.length, 4)
  assert.ok(!sent.join('').includes('Game 0'))
  assert.match(await admin('mygames', 'game 4'), /匹配 1 款/)
  const result = await monitor.library.query(actor, { query: 'GAME', offset: 2, limit: 3 })
  assert.equal(result.games?.[0].name, 'Game 2')
  assert.equal(result.next_offset, 5)
  assert.equal(JSON.stringify(result).includes(sid), false)
  for (const args of [{ userId: 'other' }, { limit: 51 }, { offset: -1 }, { query: 1 }, { sid }]) {
    assert.match((await monitor.library.query(actor, args)).error!, /参数/)
  }
  assert.match((await monitor.library.query({ ...actor, selfId: 'different' }, {})).error!, /绑定/)
})

test('late library result after unbinding is discarded and manual sync is silent', async () => {
  const { monitor, steam, repo, admin } = await setup({ enable_owned_games_notify: true })
  await admin('addid', sid, { ...actor, mentions: [actor.userId] })
  await admin('on')
  await admin('syncgames')
  steam.owned = async () => [{ appid: '2', name: 'Example' }]
  await admin('syncgames')
  assert.equal(repo.read().library[sid].ids.length, 1)
  assert.deepEqual(repo.read().delivery, {})
  const ready = Promise.withResolvers<void>()
  const delay = Promise.withResolvers<{ appid: string, name: string }[]>()
  steam.owned = async () => { ready.resolve(); return delay.promise }
  const pending = monitor.library.query(actor, { query: 'secret' })
  await ready.promise
  await admin('delid', sid)
  delay.resolve([{ appid: '3', name: 'secret' }])
  assert.deepEqual(await pending, { error: '查询已取消。' })
  assert.deepEqual(repo.read().library, {})
})

test('private/429 never wipe cache, reserve the last daily request once and reset at 04:00', async () => {
  const { monitor, admin, repo, steam, advance, deps } = await setup({ owned_games_daily_budget: 50 })
  await admin('addid', sid, { ...actor, mentions: [actor.userId] })
  await admin('on')
  steam.owned = async () => [{ appid: '1', name: 'One' }]
  await monitor.library.sync(false)
  const day = calendar('Asia/Shanghai')(deps.now()).dayKey()
  await repo.write(s => { s.budget[day] = 49 })
  let count = 0
  steam.owned = async () => { count++; throw new SteamError('limited') }
  await monitor.library.sync(false)
  assert.equal(repo.read().budget[day], 50)
  assert.ok(repo.read().budget.until > deps.now())
  advance(180000)
  const fallback = await monitor.library.query(actor, { query: 'abc' })
  assert.equal(fallback.total_owned, 1)
  assert.match(fallback.error!, /缓存/)
  assert.equal(count, 1)
  advance(18 * 3600000)
  steam.owned = async () => { count++; throw new SteamError('private') }
  await monitor.library.sync(false)
  assert.equal(count, 2)
  assert.deepEqual(repo.read().library[sid].ids, ['1'])
  assert.equal(repo.read().budget[day], undefined)
})


test('P4 dry run and isolated replay preserve separate ledgers, switches and exact IDs', async t => {
  const { preflight, stageRehearsal } = await import('../packages/importer/src/preflight')
  const { mkdtempDisposable, writeFile, readdir } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const dir = await mkdtempDisposable(join(tmpdir(), 'ssm-fixture-'))
  t.after(() => dir.remove())
  const file = (name: string) => join(dir.path, name + '.json')
  const put = (name: string, input: unknown) => writeFile(file(name), JSON.stringify(input))
  const { repo, monitor, deps, sent, steam, admin } = await setup({ enable_owned_games_notify: true })
  const seconds = deps.now() / 1000 - 200
  const day = calendar('Asia/Shanghai')(deps.now()).dayKey()
  const channel = 'Ab_Cd_123456'
  const mapping = { instanceId: 'trial', timeZone: 'Asia/Shanghai',
    users: [{ legacyUser: 'testuser', platform: actor.platform, selfId: actor.selfId, userId: actor.userId }],
    routes: [
      { sourceGroup: '100', sourceAdapter: 'onebot', sourceInstance: 'legacyA', target: actor },
      { sourceGroup: channel, sourceAdapter: 'qq', sourceInstance: 'legacyB', target: second },
    ] }
  await put('map', mapping)
  await writeFile(file('steam_groups'), '{"100":[' + sid + ']}')
  await put('push_groups', { [sid]: [channel, channel] })
  await put('notify_sessions', { '100': 'legacyA:GroupMessage:0_100', [channel]: 'legacyB:GroupMessage:' + channel })
  await put('group_switches', { monitor: { [channel]: false } })
  await put('bind_data', { testuser: { sid, nickname: '*' }, ['__remark:' + sid]: { sid, nickname: 'Example' } })
  await put('owned_games', { version: 1, players: { [sid]: { ids: [570, 730], baseline_at: seconds - 90, last_ok_at: seconds } } })
  await put('session_records', { [sid]: [{ session_id: 'legacy-id', gameid: '570', game_name: 'test',
    start_time: seconds - 2000, end_time: seconds - 1355, duration_min: 10.75, date: day, group_id: '100' }] })
  await put('play_records', { [day]: { [sid]: { '570': { name: 'test', minutes: 10 } } } })
  await put('playing_sessions', { '100': { [sid]: { gameid: '570', state: 'confirming_exit',
    started_at: seconds - 600, exited_at: seconds, exit_deadline: seconds + 180 } } })
  const before = await readdir(dir.path)
  const check = () => preflight(dir.path, file('map'))
  const plan = await check()
  assert.deepEqual(await readdir(dir.path), before)
  assert.deepEqual(plan.report.conflicts, {})
  assert.deepEqual(plan.report.counts, { primary: 1, links: 1, bindings: 1, remarks: 1, history: 1, active: 1, games: 2, minutes: 10 })
  for (const secret of [sid, channel, 'testuser', 'legacyA']) assert.ok(!JSON.stringify(plan.report).includes(secret))
  assert.equal(await stageRehearsal(repo, plan), 'staged')
  assert.equal(await stageRehearsal(repo, await check()), 'replayed')
  assert.equal(repo.read().target[targetKey(second)].monitor, false)
  assert.equal(repo.read().target[targetKey(actor)].verified, false)
  assert.equal(Object.values(repo.read().history)[0].minutes, 10.75)
  await monitor.settleDue()
  await monitor.settleDue()
  assert.equal(Object.values(repo.read().history).length, 2)
  assert.equal(Object.values(repo.read().daily)[0].minutes, 20)
  // This explicit mark simulates the independent verification of both mock routes.
  await repo.write(s => { for (const target of Object.values(s.target)) target.verified = true })
  steam.owned = async () => [{ appid: '570', name: 'a' }, { appid: '730', name: 'b' }]
  await monitor.library.sync(true)
  await monitor.flush()
  assert.equal(sent.length, 0)
  await admin('delid', sid)
  assert.equal(repo.read().watch[sid].primary, targetKey(second))
  assert.equal(repo.read().target[targetKey(second)].monitor, false)
  await put('steam_groups', { '100': [sid], [channel]: [sid] })
  await writeFile(file('playing_sessions'), '{invalid')
  await put('group_100_pending_quit', { [sid]: { notified: false } })
  const bad = await check()
  assert.equal(bad.report.conflicts['multiple-primary'], 1)
  assert.equal(bad.report.conflicts['playing_sessions:invalid-file'], 1)
  assert.equal(bad.report.counts.active, 0)
  await assert.rejects(stageRehearsal(repo, bad))
  await put('playing_sessions', {})
  assert.equal((await check()).report.counts.active, 0)
})


test('legacy files, offline archive, frozen stage, verified activation, rollback and delta', async t => {
  const { preflight } = await import('../packages/importer/src/preflight')
  const { migrate, saveSnapshot, readSnapshot, compare } = await import('../packages/importer/src/snapshot')
  const { mkdtempDisposable, writeFile } = await import('node:fs/promises')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const dir = await mkdtempDisposable(join(tmpdir(), 'ssm-stage-'))
  t.after(() => dir.remove())
  const file = (name: string) => join(dir.path, name + '.json')
  const put = (name: string, input: unknown) => writeFile(file(name), JSON.stringify(input))
  const { repo, config, deps, db } = await setup()
  const stamp = deps.now() / 1000
  const g = 'Group_X_2'
  await put('map', { instanceId: 'default', timeZone: config.timeZone, capturedAt: stamp,
    users: [{ legacyUser: '42', platform: 'mock', selfId: 'bot1', userId: 'user' }],
    routes: [{ sourceGroup: g, sourceInstance: 'old', sourceAdapter: 'qq', target: actor }] })
  await put('steam_groups', { [g]: [sid] })
  await put('notify_sessions', { [g]: 'old:GroupMessage:' + g })
  await put('bind_data', { '42': { sid } })
  await put('group_' + g + '_start_play_times', { [sid]: { '730': stamp - 600 } })
  await put('group_' + g + '_states', { [sid]: { gameid: '730' } })
  await put('presence_pending_offline', { [sid]: { detected_at: stamp - 120, deadline: stamp + 60, online_since: stamp - 180 } })
  await put('achievement_blacklist', ['0730', 570])
  await put('owned_games', { version: 1, players: { [sid]: { baseline_at: stamp, last_ok_at: stamp, ids: [22],
    pending: [{ kind: 'owned_batch', items: [{ appid: 22, name: 'Test' }], page: 2, pages: 3,
      added_at: stamp, tries: 2, deliveries: [{ group_id: g, noti: {} }] }, { appid: 33, groups: [g] }] } } })
  const plan = await preflight(dir.path, file('map'))
  assert.deepEqual(plan.report.conflicts, {})
  assert.equal(plan.state.playing[sid].startedAt, (stamp - 600) * 1000)
  assert.equal(plan.state.presence[sid].pending?.lastSeen, (stamp - 120) * 1000)
  assert.equal(plan.state.achievement_block['730'].reason, 'legacy')
  assert.deepEqual(Object.values(plan.state.delivery).map(d => d.status), ['frozen', 'uncertain'])
  const archive = file('snapshot')
  const digest = await saveSnapshot(archive, { format: 'ssm/1', ...{
    state: plan.state, instance: plan.instance, zone: plan.zone, batch: plan.report.batch, capturedAt: plan.capturedAt } })
  await assert.rejects(readSnapshot(archive, 'a'.repeat(64)))
  const stage = { ...config, migrationFile: archive, migrationMode: 'stage' as const, migrationDigest: digest }
  const activate = { ...stage, migrationMode: 'activate' as const }
  await assert.rejects(migrate(repo, activate, deps.now()))
  assert.equal(await migrate(repo, stage, deps.now()), false)
  assert.equal(await migrate(repo, stage, deps.now()), false)
  const reopened = new Repository(db, 'test')
  await reopened.load()
  assert.equal(await migrate(reopened, config, deps.now()), false)
  assert.equal(await migrate(reopened, activate, deps.now() + 3600001), true)
  assert.ok(reopened.read().review[sid])
  assert.equal(reopened.read().playing[sid], undefined)
  assert.equal(reopened.read().target[targetKey(actor)].verified, false)
  assert.equal(reopened.read().binding[userKey(actor, actor.userId)].verified, false)
  const backup = { ...stage, migrationFile: file('backup'), migrationMode: 'backup' as const }
  assert.equal(await migrate(reopened, backup, deps.now()), false)
  await assert.rejects(migrate(reopened, backup, deps.now()))
  const saved = await readSnapshot(file('backup'))
  assert.equal(compare((await readSnapshot(archive)).file, saved.file).changes.review.added, 1)
  const restored = new Repository(new FakeDb(), 'test')
  await restored.load()
  await migrate(restored, { ...stage, migrationFile: file('backup'), migrationDigest: saved.sha256 }, deps.now())
  assert.ok(restored.read().review[sid])
  await put('group_' + g + '_pending_quit', { [sid]: { '730': { notified: false, quit_time: stamp - 10 } } })
  await put('achievement_blacklist', { version: 2, entries: { 730: { game_name: 'Game', added_at: stamp, source: 'manual', reason: 'manual' } } })
  const legacy = await preflight(dir.path, file('map'))
  assert.equal(legacy.state.playing[sid].exitDeadline, (stamp + 170) * 1000)
  assert.equal(legacy.state.achievement_block['730'].source, 'manual')
  await put('presence_state', { schema_version: 1, online_since: {}, pending_offline: {} })
  assert.deepEqual((await preflight(dir.path, file('map'))).state.presence, {})
})


test('P5 auto 2/3/25, retries only unsent destination pages after restart, free toggle rebaselines', async () => {
  const { monitor, steam, repo, admin, advance, db, deps } = await setup({ enable_owned_games_notify: true })
  await admin('addid', sid)
  await admin('on')
  await admin('push_group', sid, second)
  await admin('on', '', second)
  let count = 0
  steam.owned = async () => Array.from({ length: count }, (_, i) => ({ appid: String(i + 1), name: 'Demo ' + i }))
  const sync = async (n: number) => { count += n; advance(1000); await monitor.library.sync(true) }
  await sync(0)
  await sync(2)
  assert.equal(Object.keys(repo.read().delivery).length, 4)
  assert.equal(Object.values(repo.read().delivery)[0].card?.games.length, 1)
  await monitor.flush()
  await sync(3)
  assert.equal(Object.keys(repo.read().delivery).length, 2)
  assert.equal(Object.values(repo.read().delivery)[0].card?.games.length, 3)
  await monitor.flush()
  await sync(25)
  assert.equal(Object.keys(repo.read().delivery).length, 6)
  assert.equal(repo.read().library[sid].recent.length, 20)
  assert.equal(Object.values(repo.read().delivery)[0].card?.games.length, 8)
  deps.messenger.send = async (target, text) => target.channelId === second.channelId && text.includes('2/3') ? 'retry' : 'sent'
  await monitor.flush()
  assert.equal(Object.keys(repo.read().delivery).length, 2)
  const restored = new Repository(db, 'test')
  const sent: string[] = []
  const after = new Monitor({ ...deps, repo: restored, messenger: { async send(t, msg) {
    sent.push(t.channelId + ':' + msg); return 'sent'
  } } })
  await after.init()
  advance(30001)
  await after.flush()
  assert.equal(sent.length, 2)
  assert.match(sent[0], /^B_Bb:📚【.+】新入库 25 款（当前共 \d+ 款）\n第 2\/3 页\n• /)
  assert.match(sent[1], /^B_Bb:📚【.+】新入库 25 款（当前共 \d+ 款）\n第 3\/3 页\n• /)
  await new Commands(after).execute(actor, 'set', 'owned_games_include_free false')
  count++
  await after.library.sync(true)
  assert.equal(restored.read().library[sid].ids.length, count)
  assert.deepEqual(restored.read().delivery, {})
})

test('P5 PNG card limits concurrent downloads and falls back to labels', async () => {
  const { Cards } = await import('../packages/runtime/src/cards')
  let running = 0, peak = 0
  const renderer = new Cards(async () => {
    peak = Math.max(peak, ++running)
    await new Promise(resolve => setImmediate(resolve))
    running--
    return new Response('', { status: 404 })
  })
  const png = await renderer.draw({ title: 'New & Recent <test>', games: Array.from({ length: 8 }, (_, i) =>
    ({ appid: String(i + 1), name: 'Example & <game> ' + i })) }, 4, new AbortController().signal)
  assert.equal(peak, 4)
  assert.match(png, /^data:image\/png;base64,iVBOR/)
})


test('P6 achievement diff, independent final check after same game restarts, group opt out and quiet consumption', async () => {
  const { admin, monitor, repo, steam, advance, observe, sent } = await setup()
  await admin('addid', sid)
  await admin('on')
  await admin('push_group', sid, second)
  await admin('on', '', second)
  await admin('achievement_off', '', second)
  let unlocked = ['old']
  steam.achievements = async () => unlocked.map(id => ({ id, name: id, at: 0 }))
  const poll = async () => { await monitor.achievements.poll(); await monitor.flush() }
  await observe({ gameid: '730', gameextrainfo: 'Demo' })
  await poll()
  assert.equal(sent.length, 0)
  advance(1199999)
  unlocked.push('new')
  await poll()
  assert.equal(sent.length, 0)
  advance(1)
  await poll()
  assert.equal(sent.length, 1)
  assert.match(sent[0], /^A:🏆【.+】在 .+ 解锁成就：\n• new/)
  await observe({ personastate: 1 })
  advance(180000)
  await monitor.settleDue()
  await observe({ gameid: '730' })
  unlocked.push('late')
  await poll()
  const active = () => Object.values(repo.read().achievement_task).find(t => !t.final)!
  assert.deepEqual(active().known, ['old', 'new', 'late'])
  sent.length = 0
  advance(240000)
  await poll()
  assert.equal(sent.length, 1)
  assert.match(sent[0], /late/)
  assert.equal(Object.keys(repo.read().achievement_task).length, 1)
  await admin('set', 'notify_quiet_hours 9,15')
  advance(1200000)
  unlocked.push('quiet')
  await poll()
  await admin('set', 'notify_quiet_hours 0,0')
  advance(1200000)
  await poll()
  assert.equal(sent.length, 1)
  assert.ok(active().known?.includes('quiet'))
  await admin('off')
  assert.deepEqual(repo.read().achievement_task, {})
})

test('P6 cumulative natural-day failures, no_stats, manual protection and removal', async () => {
  const { admin, monitor, repo, steam, advance, observe } = await setup()
  await admin('addid', sid)
  await admin('on')
  await observe({ gameid: '730' })
  steam.achievements = async () => { throw new SteamError('unavailable') }
  const failures = async (n: number) => {
    for (let i = 0; i < n; i++) { await monitor.achievements.poll(); advance(1200000) }
  }
  await failures(9)
  assert.equal(repo.read().achievement_fail['730'].count, 9)
  advance(11 * 3600000)
  await failures(1)
  assert.equal(repo.read().achievement_fail['730'].count, 1)
  await failures(9)
  assert.equal(repo.read().achievement_block['730'].reason, 'fetch_failed_10x')
  await admin('achievement_blacklist', 'del 730')
  assert.deepEqual(repo.read().achievement_block, {})
  steam.achievements = async () => { throw new SteamError('no_stats') }
  await observe({ gameid: '730' })
  await monitor.achievements.poll()
  assert.equal(repo.read().achievement_block['730'].reason, 'no_stats')
  await admin('achievement_blacklist', 'add 570')
  await repo.write(s => { s.achievement_block['42'] = { name: 'Old', addedAt: 0, source: 'legacy', reason: 'legacy' } })
  steam.globalStats = async id => { assert.equal(id, '42'); return true }
  await admin('achievement_blacklist', 'verify')
  assert.ok(repo.read().achievement_block['570'])
  assert.equal(repo.read().achievement_block['42'], undefined)
  const code = await admin('achievement_blacklist', 'del all')
  assert.ok(repo.read().achievement_block['570'])
  await admin('achievement_blacklist', 'del all ' + code.slice(-8))
  assert.deepEqual(repo.read().achievement_block, {})
})

test('Steam playerstats supports localized titles and distinguishes private errors from no_stats', async () => {
  const signal = new AbortController().signal
  const client = (stats: unknown, status: number) => steamClient('mock', () => 0,
    async () => Response.json({ playerstats: stats }, { status }))
  const rows = await client({ success: true, achievements: [{ apiname: 'a', name: '测试', achieved: 1, unlocktime: 777 }] },
    200).achievements!(sid, '42', signal)
  assert.deepEqual(rows, [{ id: 'a', name: '测试', at: 777000 }])
  await assert.rejects(client({ error: 'no stats' }, 400).achievements!(sid, '42', signal), /no_stats/)
  await assert.rejects(client({ error: 'private' }, 403).achievements!(sid, '42', signal), /auth/)
})


test('P5 overlapping group and global sync share two slots and reserve each player once', async () => {
  const { admin, monitor, steam, repo } = await setup()
  await admin('addid', '11,12,13,14')
  await admin('on')
  await admin('addid', '21,22,23,24', second)
  await admin('on', '', second)
  let busy = 0, peak = 0
  const loaded: string[] = []
  steam.owned = async player => {
    peak = Math.max(peak, ++busy)
    loaded.push(player)
    await new Promise(resolve => setImmediate(resolve))
    busy--
    return []
  }
  await Promise.all([admin('syncgames'), monitor.library.sync(true), admin('syncgames', 'now', second)])
  assert.equal(loaded.length, 8)
  assert.equal(new Set(loaded).size, 8)
  assert.equal(peak, 2)
  assert.equal(Object.keys(repo.read().library).length, 8)
})

test('P4 only verified failed pages may resume, unconfirmed sends remain isolated', async () => {
  const { admin, repo, monitor, sent } = await setup({ enable_owned_games_notify: true })
  await admin('addid', sid)
  await admin('on')
  const target = targetKey(actor)
  await repo.write(s => {
    s.target[target].verified = false
    s.delivery.a = { kind: 'owned', sid, at: 1, attempts: 2, target, message: 'first', created: 1, status: 'frozen' }
    s.delivery.b = { ...s.delivery.a, message: 'second', status: 'uncertain' }
  })
  assert.match(await admin('syncgames', 'retry'), /核验/)
  await admin('on')
  assert.match(await admin('syncgames', 'retry'), /恢复 1/)
  await monitor.flush()
  assert.deepEqual(sent, ['A:first'])
  assert.equal(repo.read().delivery.b.status, 'uncertain')
})

