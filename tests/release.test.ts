import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempDisposable } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { configure } from '../packages/core/src/config'
import { emptyState, userKey, type State } from '../packages/core/src/state'
import { calendar } from '../packages/core/src/rules'
import { saveSnapshot } from '../packages/importer/src/snapshot'
import { mount } from '../packages/runtime/src/host'
import { resolveId, SteamError } from '../packages/runtime/src/steam'
import { actor, group, sid, fixture, principal } from './admin-fixture'
import { FakeDb } from './fake-db'

function pause() {
  const entered = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>()
  return { enter: async () => { entered.resolve(); await resume.promise }, wait:entered.promise, resume:resume.resolve }
}
const session = { ...actor, messageId:'one', isDirect:false, user:{authority:1} }
async function setup(t:TestContext) {
  const host=mount({ instanceId:'candidate', deliveryMode:'observe',steam_api_key:'fixture',enable_achievement_poll:true },
    {extend(){}},new FakeDb(),()=>[],()=>{},undefined,undefined,undefined,'managed')
  t.after(()=>host.dispose())
  assert.equal(await host.ready,true)
  const m=host.monitor
  const {repo,steam,media}=m.deps
  await repo.write(s=>{
    s.target[group]={...actor,verified:true,createdAt:1,monitor:true,achievement:true}
    s.watch[sid]={primary:group,version:'v1',next:0}
    s.binding[userKey(actor,'other')]={sid,nickname:'restricted',verified:true}
  })
  steam.summaries=async()=>[{steamid:sid,personastate:1,name:'synthetic'}]
  return {host,m,repo,steam,media:media!}
}

test('B1/B2 no implicit diagnostic player, default font download with explicit opt-out, uniform ID boundaries',async()=>{
  assert.equal(configure().font_download_enabled,true)
  assert.equal(configure({font_download_enabled:false}).font_download_enabled,false)
  const {admin,repo,monitor}=await fixture()
  await repo.write(s=>{s.watch={}})
  let calls=0
  monitor.deps.steam.summaries=async()=>{calls++;return []}
  await admin.handle(principal,'ssm.test_steam',{})
  assert.equal(calls,0)
  for(const input of ['0','4294967296','9999999999']) {
    await assert.rejects(resolveId(input,monitor.deps.steam,monitor.signal),/好友码无效/)
  }
  assert.equal(await resolveId('4294967295',monitor.deps.steam,monitor.signal),'76561202255233023')
})

for(const change of ['delete','disable','unbind','render','alias']) {
  test('B4 response cancelled on '+change,async t=>{
    const {host,repo,steam,media}=await setup(t)
    const p=pause()
    const lookup=change==='unbind'||change==='alias'
    steam.summaries=async()=>{if(change!=='render')await p.enter();return [{steamid:sid,personastate:1}]}
    media.draw=async()=>{if(change==='render')await p.enter();return 'data:image/png;base64,AAA='}
    const answer=host.invoke({...session,elements:lookup?[{type:'at',attrs:{id:'other'}}]:[]},
      lookup?'在干嘛':'list',change==='render'?'':'text')
    await p.wait
    await repo.write(s=>{
      if(change==='disable')s.settings.commandRules={list:'disabled'}
      else if(change==='alias')s.settings.commandRules={steamwho:'disabled'}
      else if(change==='unbind')s.binding={}
      else delete s.watch[sid]
    })
    p.resume()
    assert.equal(await answer,undefined)
  })
}

for(const change of ['endpoint','key','back','limited','failed-save']) {
  test('B7 in-flight status cannot cross a committed change '+change,async t=>{
    const {host,m,repo,steam}=await setup(t)
    const p=pause()
    const previous=m.serviceSignal
    steam.summaries=async()=>{
      await p.enter()
      if(change==='limited')throw new SteamError('limited')
      return [{steamid:sid,personastate:1,name:'old',gameid:'10',gameextrainfo:'old-game'}]
    }
    const polling=m.poll()
    await p.wait
    const next={steam_api_base:'https://new.invalid'}
    if(change==='failed-save')await assert.rejects(host.configureHost(next,async()=>{throw Error('simulate')}))
    else {
      await host.configureHost(change==='key'?{steam_api_key:'test-replacement'}:next)
      if(change==='back')await host.configureHost({steam_api_base:''})
    }
    p.resume()
    await polling
    assert.equal(previous.aborted,change!=='failed-save')
    if(change==='failed-save') {
      assert.equal(repo.read().playing[sid]?.title,'old-game')
      return
    }
    assert.equal(repo.read().watch[sid].snapshot,undefined)
    assert.deepEqual(repo.read().playing,{})
    assert.deepEqual(repo.read().delivery,{})
    steam.summaries=async()=>[{steamid:sid,personastate:1,name:'new'}]
    await m.poll()
    assert.equal(repo.read().watch[sid].snapshot?.name,'new')
  })
}

for (const fail of [false,true]) test('B7 stale library and achievements ignored on '+(fail?'failure':'success'),async t=>{
  const {host,m,repo,steam}=await setup(t)
  const a=pause(),b=pause()
  await repo.write(s=>{s.achievement_task.test={sid,gameId:'10',title:'x',started:1,group,version:'v1',next:0,final:true,known:[]}})
  steam.owned=async()=>{await a.enter();if(fail)throw new SteamError('limited');return [{appid:'1',name:'old'}]}
  steam.achievements=async()=>{await b.enter();if(fail)throw new SteamError('no_stats');return [{id:'stale',name:'x',at:1}]}
  const jobs=[m.library.sync(true),m.achievements.poll()]
  await Promise.all([a.wait,b.wait])
  const before=structuredClone(repo.read())
  await host.configureHost({steam_api_key:'replacement'})
  a.resume();b.resume()
  await Promise.all(jobs)
  assert.deepEqual(repo.read(),before)
})

test('B8 backup preflight refuses unsettled queues, activity and wrong identity',async t=>{
  const tmp=await mkdtempDisposable(join(tmpdir(),'handoff-'))
  t.after(()=>tmp.remove())
  let seq=0
  async function check(state:State,instance='demo',age=0) {
    const path=join(tmp.path,String(seq++)+'.ssm')
    const batch=createHash('sha256').update(JSON.stringify(state)).digest('hex')
    const sha=await saveSnapshot(path,{format:'ssm/1',batch,instance:'demo',zone:'Asia/Shanghai',capturedAt:Date.now()-age,state})
    return spawnSync(process.execPath,['--import','tsx','scripts/check-handoff.ts',path,sha,instance,'Asia/Shanghai'],{encoding:'utf8'}).status
  }
  const state=emptyState()
  assert.equal(await check(state),0)
  assert.equal(await check(state,'wrong'),1)
  assert.equal(await check(state,'demo',1_000_000),1)
  for(const status of ['queued','sending','uncertain','frozen'] as const) {
    state.delivery.test={status,kind:'rank',target:group,created:1,at:1,attempts:0,message:'demo'}
    assert.equal(await check(state),2)
  }
  state.delivery={}
  state.playing[sid]={sid,groupId:group,gameId:'1',state:'playing',startedAt:1,title:'demo'}
  assert.equal(await check(state),2)
})

test('90 detail days and 366 ledger days at the local 04:00 boundary across a new year',async()=>{
  const {monitor,repo}=await fixture()
  let now=Date.parse('2027-01-01T03:59:00+08:00')
  monitor.deps.now=()=>now
  const local=calendar('Asia/Shanghai')
  async function seed(i:number) {
    const date=local(now).dayKey(-i)
    const row={sid,date,minutes:1,title:'demo',gameId:'1'}
    await repo.write(s=>{
      s.daily[date]=row
      s.history[date]={...row,group,start:now-60000,end:now}
    })
  }
  for(let i=0;i<370;i++)await seed(i)
  for(const step of [0,60_000]) {
    now+=step
    await seed(0)
    await monitor.daily()
    assert.equal(Object.keys(repo.read().daily).length,366)
    assert.equal(Object.keys(repo.read().history).length,90)
    assert.ok(repo.read().history[local(now).dayKey(-89)])
    assert.equal(repo.read().history[local(now).dayKey(-90)],undefined)
  }
})
test('B4 unverified routes and bindings cannot reveal a profile or a roster',async t=>{
  const {host,repo,steam}=await setup(t)
  let requests=0
  steam.summaries=async()=>{requests++;return []}
  await repo.write(s=>{s.target[group].verified=false})
  const mention={...session,elements:[{type:'at',attrs:{id:'other'}}]}
  for(const cmd of ['steamwho','在干嘛']){
    assert.match((await host.invoke(mention,cmd,''))!,/未订阅/)
    assert.match((await host.invoke(session,cmd,'other'))!,/未订阅/)
  }
  assert.match((await host.invoke(session,'list','text'))!,/核验路由/)
  await repo.write(s=>{s.target[group].verified=true;s.binding[userKey(actor,'other')].verified=false})
  assert.match((await host.invoke(mention,'steamwho',''))!,/绑定/)
  assert.equal(requests,0)
})

test('B7 native key replacement rotates only after the committed write',async t=>{
  const {host,m,steam,repo}=await setup(t)
  const {applyNative}=await import('../scripts/p13-settings')
  const p=pause()
  steam.summaries=async()=>{await p.enter();return [{steamid:sid,name:'obsolete',personastate:1}]}
  const pending=m.poll()
  await p.wait
  const previous=m.serviceSignal
  const publish=host.prepareHost({steam_api_key:'replacement'})
  assert.equal(previous.aborted,false)
  await applyNative(m,{},publish)
  p.resume()
  await pending
  assert.equal(previous.aborted,true)
  assert.equal(repo.read().watch[sid].snapshot,undefined)
  assert.doesNotMatch(JSON.stringify(repo.read()),/replacement/)
})
