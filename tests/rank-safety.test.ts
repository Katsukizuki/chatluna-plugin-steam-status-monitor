import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { targetKey, type Card } from '../packages/core/src/state'
import { calendar } from '../packages/core/src/rules'
import { layout } from '../packages/runtime/src/layout'
import { revision } from '../packages/runtime/src/admin'
import { createLive } from '../packages/runtime/src/live'
import type { PilotContext } from '../packages/runtime/src/pilot'
import { FakeDb } from './fake-db'

const route = { platform: 'mock', selfId: '514', channelId: '710001', guildId: '710001' }
const a = targetKey(route)
const b = targetKey({ ...route, channelId: '710002', guildId: '710002' })
const first = '76561197972611406', second = '76561197972611407'
const day = '2026-12-13'

async function setup(t: TestContext, database = new FakeDb()) {
  let middleware!: Parameters<PilotContext['middleware']>[0]
  const sent: string[] = [], rendered: Card[] = []
  let event = 0
  const hooks = { verify: async () => {}, draw: async () => {} }
  const live = createLive({ database, model: { extend() {} }, middleware(fn) { middleware = fn } }, {
    route, instanceId: 'rank_safety', apiKey: 'A'.repeat(32), player: '12345678', manageGroups: true,
    async verify(_, dest) {
      await hooks.verify()
      return { ...dest, async sendMessage(id, body) { sent.push(id + ' ' + body); return ['ok'] } }
    },
  }, () => [], () => {}, '', false)
  t.after(() => live.dispose())
  const m = live.runtime.monitor, { repo, steam, media } = m.deps
  m.start = () => {} // Drive the clock and flush manually.
  m.deps.now = () => Date.parse('2026-12-14T08:30:00+08:00')
  steam.summaries = async ids => ids.map(steamid => ({ steamid, personastate: 1 }))
  steam.owned = async () => []
  media!.draw = async card => {
    rendered.push(card)
    await hooks.draw()
    return 'data:image/png;base64,AAA='
  }
  assert.equal(await live.start(), true)
  async function admin(op: string, args: object) {
    const reply = await live.admin('admin', 'ssm.' + op, { version: revision(repo.read()), ...args })
    if ('error' in reply) throw Error(reply.error)
    return reply.result as any
  }
  async function command(input: string, observeUser?: () => Promise<{ authority: number }>) {
    return await middleware({ ...route, bot: route, messageId: String(++event), userId: 'admin',
      user: observeUser ? undefined : { authority: 3 }, observeUser,
      isDirect: false, content: 'steam ' + input }, async () => 'next') as string | undefined
  }
  if (!repo.read().remark[first]) {
    await admin('groups_add_group', { channelId: '710002' })
    await admin('groups_add', { group: b, sid: second })
    await admin('push_update', { group: b, monitor: true })
    await admin('push_rank_scope', { globalRank: true, acknowledge: true })
    await repo.write(s => {
      s.remark[first] = 'Alpha'
      s.remark[second] = 'Bravo'
      s.daily.first = { sid: first, date: day, gameId: '10', minutes: 21, title: 'Game' }
      s.daily.second = { ...s.daily.first, sid: second, minutes: 82 }
    })
  }
  return { live, m, repo, command, admin, hooks, database, sent, rendered }
}

function gate() {
  const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>()
  return { entered: entered.promise, resume: resume.resolve, wait: () => { entered.resolve(); return resume.promise } }
}

for (const action of ['scope', 'unsubscribe', 'command', 'monitor', 'remove-player']) {
  test('P1 rank rechecks ' + action + ' after asynchronous bot verification', async t => {
    const f = await setup(t)
    await f.m.daily()
    const pause = gate()
    f.hooks.verify = pause.wait
    const job = f.m.flush()
    await pause.entered
    try {
      if (action === 'scope') await f.admin('push_rank_scope', { globalRank: false })
      if (action === 'unsubscribe') await f.admin('push_group_remove', { group: a })
      if (action === 'command') await f.command('rank_on del')
      if (action === 'monitor') await f.admin('push_update', { group: a, monitor: false })
      if (action === 'remove-player') await f.admin('groups_delete', { group: b, sid: second })
    } finally { pause.resume() }
    await job
    assert.deepEqual(f.sent, [])
    assert.equal(f.live.status().confirmed, 0)
    assert.equal(f.live.status().pending, 0)
  })
}

for (const input of ['allrank yesterday', 'rank_on test']) {
  test('P1 ' + input + ' discards stale image and text when sharing is revoked', async t => {
    const f = await setup(t), pause = gate()
    f.hooks.draw = pause.wait
    const answer = f.command(input)
    await pause.entered
    assert.equal(f.rendered[0].players?.length, 2)
    await f.admin('push_rank_scope', { globalRank: false })
    pause.resume()
    assert.doesNotMatch(await answer || '', /Bravo|<img/)
    assert.deepEqual(f.sent, [])
  })
}

test('P1 rank_on test validates the scope actually used after authority lookup', async t => {
  const f = await setup(t), pause = gate()
  await f.admin('push_rank_scope', { globalRank: false })
  f.hooks.draw = pause.wait
  const reply = f.command('rank_on test', async () => {
    await f.admin('push_rank_scope', { globalRank: true, acknowledge: true })
    return { authority: 3 }
  })
  await pause.entered
  assert.equal(f.rendered[0].players?.length, 2)
  await f.admin('push_rank_scope', { globalRank: false })
  pause.resume()
  assert.doesNotMatch(await reply || '', /Bravo|<img/)
})

test('P1 disabling a rank command while rendering discards the pending result', async t => {
  const f = await setup(t), pause = gate()
  f.hooks.draw = pause.wait
  const reply = f.command('allrank yesterday')
  await pause.entered
  await f.admin('permissions_update', { command: 'allrank', permission: 'disabled' })
  pause.resume()
  assert.doesNotMatch(await reply || '', /Bravo|<img/)
})

test('P1 removing a player while rendering drops the old reply and permits a fresh rank', async t => {
  const f = await setup(t), pause = gate()
  f.hooks.draw = pause.wait
  const reply = f.command('allrank yesterday')
  await pause.entered
  await f.admin('groups_delete', { group: b, sid: second })
  pause.resume()
  assert.equal(await reply, undefined)
  const current = await f.command('allrank yesterday')
  assert.match(current!, /Alpha/)
  assert.doesNotMatch(current!, /Bravo/)
  assert.deepEqual(f.rendered.at(-1)?.players?.map(p => p.sid), [first])
})

for (const action of ['delete-group', 'delete-player', 'unlink']) {
  test('P1 queued rank uses current roster after restart: ' + action, async t => {
    const f = await setup(t)
    if (action === 'unlink') {
      await f.admin('push_rank_scope', { globalRank: false })
      await f.admin('push_group_add', { group: a, sid: second })
    }
    await f.m.daily()
    assert.match(Object.values(f.repo.read().delivery)[0].message, /Bravo/)
    if (action === 'unlink') await f.admin('push_group_remove', { group: a, sid: second })
    else if (action === 'delete-player') await f.admin('groups_delete', { group: b, sid: second })
    else {
      const { confirm } = await f.admin('groups_delete_group', { group: b })
      await f.admin('groups_delete_group', { group: b, confirm })
    }
    await f.live.dispose()
    const next = await setup(t, f.database)
    await next.m.flush()
    await next.m.daily()
    await next.m.flush()
    assert.equal(next.sent.length, 1)
    assert.match(next.sent[0], /Alpha/)
    assert.doesNotMatch(next.sent[0], /Bravo/)
    assert.deepEqual(next.rendered[0].players?.map(x => x.sid), [first])
    assert.equal(next.repo.read().rank_run[a], day)
  })
}

test('P1 replacing the queue entry during verification invalidates the original claim and acknowledgement', async t => {
  const f = await setup(t), pause = gate()
  await f.m.daily()
  f.hooks.verify = pause.wait
  const job = f.m.flush()
  await pause.entered
  await f.repo.write(s => {
    const [id, current] = Object.entries(s.delivery)[0]
    s.delivery[id] = { ...current, claimId: 'replacement' }
  })
  pause.resume()
  await job
  assert.deepEqual(f.sent, [])
  assert.equal(Object.values(f.repo.read().delivery)[0].claimId, 'replacement')
})

test('P1 an empty roster drops the rank without resetting the delivery date', async t => {
  const f = await setup(t)
  await f.m.daily()
  await f.admin('groups_delete', { group: b, sid: second })
  await f.admin('groups_delete', { group: a, sid: first })
  await f.m.flush()
  assert.deepEqual(f.sent, [])
  assert.deepEqual(f.repo.read().delivery, {})
  assert.equal(f.repo.read().rank_run[a], day)
})

for (const change of ['empty-group', 'rank-only', 'switch-rank']) {
  test('P1 clear_allids needs fresh confirmation after ' + change, async t => {
    const f = await setup(t)
    const old = (await f.command('clear_allids'))!.slice(-8)
    if (change === 'empty-group') await f.admin('groups_add_group', { channelId: '710003' })
    else {
      if (change === 'switch-rank') await f.admin('push_group_remove', { group: a })
      await f.admin('push_group_add', { group: b })
    }
    const before = structuredClone(f.repo.read())
    const preview = await f.command('clear_allids ' + old)
    assert.match(preview!, /60 秒内确认/)
    assert.match(preview!, change === 'empty-group' ? /3 个群/ : change === 'rank-only' ? /2 个排行订阅/ : /1 个排行订阅/)
    assert.deepEqual(f.repo.read(), before)
    await f.repo.write(s => { s.watch[first].next++ })
    assert.match((await f.command('clear_allids ' + preview!.slice(-8)))!, /已完成/)
    assert.deepEqual(f.repo.read().target, {})
  })
}

for (const time of ['03:59', '04:00', '08:30']) {
  test('P2 yesterday dates agree for commands, admin preview and delivery at ' + time, async t => {
    const f = await setup(t)
    const now = Date.parse('2026-12-14T' + time + ':00+08:00')
    f.m.deps.now = () => now
    const local = calendar('Asia/Shanghai')(now)
    const expected = time === '03:59' ? '2026-12-12' : day
    assert.equal(local.dayKey(-1), expected)
    await f.repo.write(s => {
      s.daily.first.date = s.daily.second.date = expected
      s.settings.overrides = { rank_push_hour: local.hour, rank_push_minute: local.minute }
    })
    for (const name of ['rank yesterday', 'rank 昨天', 'rank 昨日', 'allrank yesterday', 'rank_on test']) {
      const answer = await f.command(name)
      if (name.startsWith('rank ')) {
        assert.equal(answer, '<img src="data:image/png;base64,AAA="/>')
        assert.ok((await f.command(name+' text'))?.includes(expected))
      } else assert.ok(answer?.includes(expected), name + ' ' + answer)
      assert.equal(f.rendered.at(-1)?.day, expected)
      const svg = layout(f.rendered.at(-1)!, { covers: [] })
      assert.ok(svg.includes(expected.replaceAll('-', '/')))
    }
    await f.command('rank week')
    assert.equal(f.rendered.at(-1)?.day, local.dayKey())
    await f.admin('dashboard_rank_image', { days: 1, offset: -1, group: a })
    assert.equal(f.rendered.at(-1)?.day, expected)
    await f.m.daily()
    const queued = Object.values(f.repo.read().delivery)[0]
    assert.equal(queued.card?.day, expected)
    assert.ok(queued.message.includes(expected))
    if (time === '03:59') {
      // A pre-fix item had no rankDay, and may be claimed after the 04:00 boundary.
      await f.repo.write(s => { delete Object.values(s.delivery)[0].rankDay })
      f.m.deps.now = () => now + 60000
    }
    await f.m.flush()
    assert.equal(f.rendered.at(-1)?.day, expected)
    assert.ok(f.sent[0].includes(expected))
  })
}

test('P2 the rolling 366-day ledger is pruned at 04:00 and unchanged by restart', async t => {
  const f = await setup(t)
  let now = Date.parse('2026-12-14T03:59:00+08:00')
  f.m.deps.now = () => now
  const local = calendar('Asia/Shanghai')(now)
  await f.repo.write(s => {
    s.daily = {}
    for (const offset of [0, 1, 2, 3, 364, 365]) {
      s.daily[offset] = { sid: first, date: local.dayKey(-offset), title: 'Game', gameId: '10', minutes: 10 }
    }
  })
  const total = async (live: typeof f) => (await live.admin('player_info', { group: a, sid: first })).total
  await f.m.daily()
  assert.equal(await total(f), 60)
  now += 60000
  await f.m.daily()
  assert.ok(f.repo.read().daily[364])
  assert.ok(!f.repo.read().daily[365])
  assert.equal(await total(f), 50)
  assert.equal((await f.admin('heatmap_player', { group: a, sid: first, days: 366 })).games[0].minutes, 50)
  await f.live.dispose()
  const next = await setup(t, f.database)
  next.m.deps.now = () => now
  await next.m.daily()
  assert.equal(await total(next), 50)
})
test('B5 managed last subscription requires a fresh code after binding or remark edits', async t => {
  const f = await setup(t)
  const action = 'clear_groupids '+route.channelId
  const preview = (await f.command(action))!
  assert.match(preview,/删除 0 条绑定、1 条备注/)
  await f.admin('bindings_add',{platform:route.platform,selfId:route.selfId,user:'demo.17',sid:first,nickname:'New'})
  const next = (await f.command(action+' '+preview.slice(-8)))!
  assert.match(next,/删除 1 条绑定、1 条备注/)
  assert.equal(Object.keys(f.repo.read().binding).length,1)
  await f.repo.write(s=>{s.remark[first]='changed'})
  const approved = (await f.command(action+' '+next.slice(-8)))!
  assert.match(approved,/60 秒内确认/)
  assert.equal(f.repo.read().remark[first],'changed')
  await f.repo.write(s=>{s.watch[first].next++})
  assert.match((await f.command(action+' '+approved.slice(-8)))!,/已完成/)
  assert.equal(Object.keys(f.repo.read().binding).length,0)
  assert.equal(f.repo.read().remark[first],undefined)
  assert.ok(f.repo.read().watch[second])
})

test('B5 managed promotion only removes the originating subscription', async t=>{
  const f=await setup(t)
  await f.admin('push_group_add',{group:b,sid:first})
  const action='clear_groupids '+route.channelId
  const preview=(await f.command(action))!
  assert.match(preview,/涉及 1 条订阅.*联动接管 1 人.*库快照 0 人.*删除 0 条绑定、0 条备注/)
  assert.match((await f.command(action+' '+preview.slice(-8)))!,/已完成/)
  assert.equal(f.repo.read().watch[first].primary,b)
  assert.equal(f.repo.read().remark[first],'Alpha')
})

test('B6 managed chat addition respects disabled groups and verifies explicit activation',async t=>{
  const f=await setup(t)
  await f.command('off')
  await f.command('addid 12345680')
  assert.equal(f.repo.read().target[a].monitor,false)
  f.hooks.verify=async()=>{throw Error('not a member')}
  assert.match((await f.command('on'))!,/未能核验/)
  assert.equal(f.repo.read().target[a].monitor,false)
  f.hooks.verify=async()=>{}
  assert.match((await f.command('on'))!,/已开启/)
})

for (const choice of ['text','image','none','theme']) {
  test('B6 last-mile delivery uses latest preference '+choice,async t=>{
    const f=await setup(t)
    await f.m.daily()
    const pause=gate()
    f.hooks.verify=pause.wait
    const sending=f.m.flush()
    await pause.entered
    const patch=choice==='theme'?{image_render_style:f.m.settings().image_render_style==='glass'?'classic':'glass'}:
      {notify_send_text:choice==='text',notify_send_image:choice==='image'}
    await f.admin('settings_update',{patch})
    pause.resume()
    await sending
    if(choice==='none')assert.deepEqual(f.sent,[])
    else {
      assert.equal(f.sent.length,1)
      assert.equal(f.sent[0].includes('<img '),choice==='image')
      assert.equal(f.sent[0].includes('Alpha'),choice!=='image')
    }
  })
}

test('B8 persisted rank is safe for a reader without rank reconstruction',async t=>{
  const f=await setup(t)
  await f.m.daily()
  await f.admin('groups_delete',{group:b,sid:second})
  const [rank]=Object.values(f.repo.read().delivery)
  assert.match(rank.message,/Alpha/)
  assert.doesNotMatch(JSON.stringify(rank),/Bravo/)
  assert.deepEqual(rank.card?.players?.map(p=>p.sid),[first])
  await f.live.dispose()
  const cold=await setup(t,f.database)
  assert.doesNotMatch(JSON.stringify(cold.repo.read().delivery),/Bravo/)
})
