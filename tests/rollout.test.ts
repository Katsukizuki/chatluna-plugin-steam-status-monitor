import test from 'node:test'
import assert from 'node:assert/strict'
import { fixture, group, actor, sid } from './admin-fixture'
import { configure } from '../packages/core/src/config'
import { targetKey, userKey } from '../packages/core/src/state'
import { Commands } from '../packages/runtime/src/commands'
import { enqueue, trimQueue } from '../packages/runtime/src/delivery'
import { scope } from '../packages/runtime/src/rollout'

const secondary = { ...actor, selfId:'other' }
const linked = targetKey(secondary)
const add = (now: number) => ({ sid, kind:'start' as const, message:'game', created:now })
test('H1 switching back to group mode by command cancels queued global ranks in the regular host', async()=>{
  const {monitor,repo}=await fixture()
  const commands=new Commands(monitor)
  monitor.deps.now=()=>Date.parse('2026-12-14T08:30:00+08:00')
  await repo.write(s=>{s.daily.yesterday={sid,date:'2026-12-13',gameId:'10',title:'Game',minutes:30}})
  await commands.execute(actor,'rank_on','all')
  await monitor.daily()
  assert.equal(Object.values(repo.read().delivery)[0].globalRank,true)
  await commands.execute(actor,'rank_on')
  assert.deepEqual(repo.read().delivery,{})
  assert.equal(repo.read().rank_target[group],true)
  await monitor.daily()
  await monitor.flush()
  assert.ok(!repo.read().metrics.confirmed)
})

test('H04 pilot: exact bot identity, no partial links, scope recheck across rendering and no global leak',async()=>{
  const { monitor,repo,now }=await fixture()
  const cmd=new Commands(monitor)
  await cmd.execute(secondary,'push_group',sid)
  await cmd.execute(secondary,'on')
  const cfg=monitor.deps.config
  const sent:string[]=[]
  monitor.deps.messenger.send=async route=>{sent.push(targetKey(route));return 'sent'}
  cfg.deliveryMode='pilot'
  cfg.pilotTargets=[group]
  assert.equal(scope(repo.read(),cfg).status.split,1)
  await repo.write(s=>enqueue(s,'one',add(now()),cfg,cfg.timeZone))
  assert.equal(Object.keys(repo.read().delivery).length,0)
  cfg.pilotTargets.push(linked)
  await repo.write(s=>{s.target[linked].verified=false})
  assert.equal(scope(repo.read(),cfg).status.open,false)
  await repo.write(s=>{s.target[linked].verified=true; enqueue(s,'two',add(now()),cfg,cfg.timeZone)})
  await monitor.flush()
  assert.deepEqual(new Set(sent),new Set([group,linked]))
  await repo.write(s=>enqueue(s,'three',{...add(now()),card:{title:'test',games:[]}},cfg,cfg.timeZone))
  monitor.deps.messenger.render=async()=>{cfg.pilotTargets=[group];return 'fake'}
  await monitor.flush()
  assert.equal(sent.length,2)
  cfg.pilotTargets.push(linked)
  await repo.write(s=>{
    const other={...s.target[group],channelId:'outside'}
    s.target[targetKey(other)]=other
    s.settings.globalRank=true
    s.rank_target[group]=true
    assert.equal(enqueue(s,'rank',{kind:'rank',message:'rank',created:now()},cfg,cfg.timeZone,group),false)
  })
  assert.equal(scope(repo.read(),cfg).status.globalRankBlocked,true)
  assert.throws(()=>configure({deliveryMode:'pilot',pilotTargets:['123']}))
  assert.equal(scope(repo.read(),configure({deliveryMode:'pilot'})).status.open,false)
})

test('P06 image-only failure falls back to online once per target, without text or duplicate sends',async()=>{
  const {monitor,repo,advance}=await fixture()
  const cfg=monitor.deps.config
  Object.assign(cfg,{enable_user_online_notify:true,notify_send_text:false,notify_send_image:true,fixed_poll_interval:60})
  const cmd=new Commands(monitor)
  await cmd.execute(secondary,'push_group',sid)
  await cmd.execute(secondary,'on')
  let running=false
  monitor.deps.steam.summaries=async()=>[{steamid:sid,personastate:running?1:0,gameid:running?'42':undefined}]
  const images:string[]=[]
  let startDraws = 0
  monitor.deps.messenger.render=async card=>{
    if (card.kind==='start' && startDraws++ === 0) throw Error('mock missing start image')
    return 'image-'+card.kind
  }
  monitor.deps.messenger.send=async (target,text,signal,image)=>{
    assert.equal(text,'')
    images.push(image!)
    return 'sent'
  }
  await monitor.poll()
  running=true
  advance(120000)
  await monitor.poll()
  assert.equal(Object.keys(repo.read().delivery).length,2)
  await monitor.flush()
  assert.deepEqual(images.sort(),['image-online','image-start'])
  assert.equal(repo.read().metrics.renderFailed,1)
  assert.equal(repo.read().metrics.confirmed,2)
  await monitor.flush()
  assert.equal(images.length,2)
})

test('M03 ambiguous rebind refused atomically; H02 slow reply cannot outlive dispose',async()=>{
  const {monitor,repo}=await fixture()
  const cmd=new Commands(monitor)
  const a={...actor,mentions:['guest']}
  await cmd.execute(a,'addid',sid)
  assert.match(await cmd.execute(a,'addid','12345679'),/其他玩家/)
  assert.equal(repo.read().binding[userKey(a,'guest')].sid,sid)
  assert.equal(Object.keys(repo.read().watch).length,1)
  const deferred=Promise.withResolvers<void>()
  monitor.deps.steam.summaries=async()=>{await deferred.promise;return [{steamid:sid,personastate:1,gameid:'42'}]}
  const poll=monitor.poll()
  await monitor.stop()
  deferred.resolve()
  await poll
  assert.equal(repo.read().watch[sid].snapshot?.gameid,undefined)
  assert.deepEqual(repo.read().delivery,{})
})

test('P08 expiry and overflow counted; in-flight uncertainty is never resent; observe freezes owned pages',async()=>{
  const {monitor,repo,now,advance}=await fixture()
  const cfg=monitor.deps.config
  await repo.write(s=>{
    for(let i=0;i<101;i++) enqueue(s,'batch'+i,add(now()),cfg,cfg.timeZone)
    trimQueue(s,now())
    assert.equal(s.metrics.overflow,1)
    trimQueue(s,now()+1800000)
    assert.equal(s.metrics.expired,100)
    enqueue(s,'lost',add(now()),cfg,cfg.timeZone)
  })
  let sends=0
  monitor.deps.messenger.send=async()=>{sends++;return 'uncertain'}
  await monitor.flush()
  advance(60000)
  await monitor.flush()
  assert.equal(sends,1)
  assert.equal(repo.read().metrics.uncertain,1)
  cfg.enable_owned_games_notify=true
  await repo.write(s=>enqueue(s,'owned',{...add(now()),kind:'owned'},cfg,cfg.timeZone))
  cfg.deliveryMode='observe'
  await monitor.flush()
  assert.equal(sends,1)
  assert.equal(Object.values(repo.read().delivery).find(d=>d.kind==='owned')?.status,'frozen')
  await assert.rejects(monitor.library.resume(group))
})

test('R01 P07 24h replay crosses 04:00 and 08:30, restart-safe rank, dedup and quiet observation',async()=>{
  const {monitor,repo,advance,now}=await fixture()
  const c=monitor.deps.config
  Object.assign(c,{deliveryMode:'observe',fixed_poll_interval:60,notify_send_image:false,enable_achievement_poll:false})
  const log:string[]=[]
  monitor.deps.messenger.send=async(_,text)=>{log.push(text);return 'sent'}
  await repo.write(s=>{s.rank_target[group]=true})
  const jump=(stamp:string)=>advance(Date.parse(stamp+'+08:00')-now())
  async function poll(at:string,id?:string){
    jump(at)
    monitor.deps.steam.summaries=async()=>[{steamid:sid,personastate:1,gameid:id}]
    await monitor.poll()
    await monitor.flush()
  }
  await poll('2026-12-14T21:30:00')
  await poll('2026-12-14T21:32:00','10')
  await poll('2026-12-14T21:33:48','20')
  await poll('2026-12-14T21:35:36')
  jump('2026-12-14T21:40:10')
  await monitor.settleDue()
  assert.deepEqual(Object.values(repo.read().history).map(h=>h.minutes),[1.8,1.8])
  assert.equal(Object.values(repo.read().daily).reduce((n,r)=>n+r.minutes,0),2)
  assert.equal(log.length,0)
  assert.equal(repo.read().metrics.suppressed,4)
  c.deliveryMode='pilot'
  c.pilotTargets=[group]
  c.notify_quiet_hours='23,8'
  await poll('2026-12-15T03:49:00','42')
  await poll('2026-12-15T03:59:00')
  jump('2026-12-15T04:02:00')
  await monitor.settleDue()
  await monitor.flush()
  const last=Object.values(repo.read().history).at(-1)!
  assert.equal(last.date,'2026-12-15')
  assert.equal(last.minutes,10)
  assert.equal(log.length,0)
  jump('2026-12-15T08:30:00')
  await monitor.daily()
  await monitor.flush()
  const { Monitor }=await import('../packages/runtime/src/monitor')
  await monitor.stop()
  const restarted=new Monitor(monitor.deps)
  await restarted.daily()
  await restarted.flush()
  assert.equal(log.length,1)
  assert.match(log[0],/2026-12-14[\s\S]*2 分钟/)
  jump('2026-12-15T21:30:00')
  await restarted.daily()
  await restarted.flush()
  assert.equal(log.length,1)
  await restarted.stop()
})

test('R02 two distinct sessions close exactly 299 or 300 seconds apart, only daily rows deduplicate',async()=>{
  for (const gap of [299,300]) {
    const {monitor,repo,advance}=await fixture()
    Object.assign(monitor.deps.config,{deliveryMode:'observe',fixed_poll_interval:60,enable_achievement_poll:false})
    for (const [elapsed,id] of [[0,'42'],[108,'20'],[108,'42'],[gap-108,'30']] as const) {
      advance(elapsed*1000)
      monitor.deps.steam.summaries=async()=>[{steamid:sid,personastate:1,gameid:id}]
      await monitor.poll()
    }
    assert.equal(Object.values(repo.read().history).filter(h=>h.gameId==='42').length,2)
    assert.equal(Object.values(repo.read().daily).find(h=>h.gameId==='42')?.minutes,gap===299?1:4)
    await monitor.stop()
  }
})

test('M04 destructive previews expire, change when cancelled and protect unrelated groups and history', async () => {
  const {monitor,repo,now,advance} = await fixture()
  const cmd = new Commands(monitor)
  const other = { ...actor, channelId: 'Other_group', guildId: 'Other_group' }
  const otherKey = targetKey(other)
  const call = (name: string, text = '') => cmd.execute(actor,name,text)
  const secondId = '76561197972611407'
  await cmd.execute(other,'addid',secondId)
  await cmd.execute(other,'push_group',sid)
  const start = now() - 60000
  await repo.write(s => {
    s.history[JSON.stringify([sid,'1',start])] = {
      sid,group,start,end:now(),minutes:1,gameId:'1',title:'Demo',date:'2026-12-14'
    }
  })
  const original = structuredClone(repo.read())
  const preview = await call('clear_groupids',actor.channelId)
  assert.match(preview,/1 位玩家，涉及 2 条订阅/)
  advance(61000)
  assert.match(await call('clear_groupids',actor.channelId+' '+preview.slice(-8)),/60 秒/)
  const reset = await call('rs')
  await call('rs','取消')
  const updated = await call('rs',reset.slice(-8))
  assert.match(updated,/60 秒/)
  assert.deepEqual(repo.read(),original)
  assert.match(await call('rs',updated.slice(-8)),/已完成/)
  assert.equal(repo.read().target[group].monitor,false)
  assert.equal(Object.keys(repo.read().watch).length,2)
  assert.match(await call('on'),/开启/)
  const next = await call('clear_groupids',actor.channelId)
  assert.match(await call('clear_groupids',actor.channelId+' '+next.slice(-8)),/已完成/)
  assert.deepEqual(Object.keys(repo.read().watch),[secondId])
  assert.deepEqual(Object.keys(repo.read().target),[otherKey])
  assert.equal(repo.read().link[sid],undefined)
  const all = await call('clear_allids')
  assert.match(await call('clear_allids',all.slice(-8)),/已完成/)
  assert.deepEqual(repo.read().watch,{})
  assert.deepEqual(repo.read().history,original.history)
  await monitor.stop()
})

test('P05 H04 a pending offline sample 901 seconds old is discarded on restart, direct and missing channels rejected', async () => {
  const {monitor,repo,now,advance} = await fixture()
  const cmd = new Commands(monitor)
  for (const bad of [{...actor,direct:true},{...actor,channelId:''}]) {
    assert.match(await cmd.execute(bad,'rank_on'),/群聊/)
  }
  assert.deepEqual(repo.read().rank_target,{})
  await repo.write(s => { s.presence[sid] = { pending: { detected: now(), lastSeen: now() } } })
  await monitor.stop()
  advance(901000)
  const { Monitor } = await import('../packages/runtime/src/monitor')
  const next = new Monitor(monitor.deps)
  next.deps.config.enable_user_offline_notify = true
  next.deps.steam.summaries = async () => [{steamid:sid, personastate:0}]
  await next.poll()
  assert.equal(repo.read().presence[sid].pending,undefined)
  assert.deepEqual(repo.read().delivery,{})
  await next.stop()
})

