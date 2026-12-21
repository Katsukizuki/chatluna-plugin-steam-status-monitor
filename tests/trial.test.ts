import {test} from 'node:test'
import assert from 'node:assert/strict'
import { createTrial,playerId } from '../packages/runtime/src/trial'

const apiKey='a'.repeat(32)
const player='12345678', sid='76561197972611406'
const idle={personastate:1,communityvisibilitystate:3}
const game={...idle,gameid:'730',gameextrainfo:'Private Title'}
type Input=Record<string,unknown>|'missing'|number
async function scenario(full=false) {
  let time=Date.parse('2026-12-15T09:00:00+08:00'), snapshot:Input=idle
  const calls={summaries:0,store:0,achievements:0,library:0}
  const request:typeof fetch=async (input,options)=>{
    assert.ok(input instanceof URL)
    assert.equal(options?.redirect,'error')
    assert.equal(input.protocol,'https:')
    const q=input.searchParams
    if (input.hostname==='store.steampowered.com') {
      assert.equal(input.pathname,'/api/appdetails')
      assert.equal(q.has('key'),false)
      assert.equal(q.get('appids'),'730')
      calls.store++
      return Response.json({'730':{success:true,data:{name:'Store title',is_free:true}}})
    }
    assert.equal(input.hostname,'api.steampowered.com')
    assert.equal(q.get('key'),apiKey)
    assert.equal(q.get('steamid')||q.get('steamids'),sid)
    if (input.pathname==='/ISteamUser/GetPlayerSummaries/v2/') {
      calls.summaries++
      if (typeof snapshot==='number') return new Response('',{status:snapshot})
      return Response.json({response:{players:snapshot==='missing'?[]:[
        {steamid:sid,personaname:'Private Name',avatarfull:'https://example.org/avatar',...snapshot}]}})
    }
    if (input.pathname==='/IPlayerService/GetOwnedGames/v1/') {
      const games=[{appid:730,name:'Private Title'}]
      if (++calls.library>1) games.push({appid:10,name:'New Title'})
      return Response.json({response:{games,game_count:games.length}})
    }
    if (input.pathname==='/ISteamUserStats/GetPlayerAchievements/v1/') {
      assert.equal(q.get('appid'),'730')
      const achievements=[{apiname:'baseline',achieved:1,unlocktime:100}]
      if (++calls.achievements>1) achievements.push({apiname:'new',achieved:1,unlocktime:time/1000})
      return Response.json({playerstats:{steamID:sid,success:true,achievements}})
    }
    throw Error('Unexpected provider')
  }
  const trial=await createTrial({player,apiKey,request,now:()=>time,store:full,library:full,achievements:full})
  return {trial,calls,async step(input:Input,minutes=1){
    time+=minutes*60000
    snapshot=input
    const status=await trial.sample()
    for (const s of [sid,player,apiKey,'Private','example.org','New Title']) assert.ok(!JSON.stringify(status).includes(s))
    assert.equal(status.sends,0)
    assert.equal(status.queued,0)
    return status
  }}
}

test('P12 real Steam client with synthetic HTTP, one closed session, unlock, library delta, price, no deliveries',async t=>{
  const {trial,step,calls}=await scenario(true)
  t.after(()=>trial.stop())
  const initial=await step(idle)
  assert.equal(initial.baseline,'idle')
  assert.equal(initial.libraryBaseline,true)
  assert.equal(initial.services.store,'ok')
  assert.equal(initial.suppressed,0)
  assert.equal(initial.newGames,0)
  const started=await step(game)
  assert.equal(started.starts,1)
  assert.equal(started.unlocked,0)
  assert.equal(started.achievementBaselines,1)
  assert.equal((await step(idle)).state,'confirming_exit')
  assert.equal((await step(game)).resumes,1)
  assert.equal((await step(game,18)).unlocked,1)
  assert.equal((await step(idle)).state,'confirming_exit')
  assert.equal((await step(idle,2)).sessions,0)
  const settled=await step(idle)
  assert.deepEqual(settled.minutes,[21])
  assert.equal(settled.ranked,1)
  assert.equal(settled.sessions,1)
  assert.equal(settled.closedPairs,1)
  const last=await step(idle,5)
  assert.equal(last.newGames,1)
  assert.equal(last.unlocked,1)
  assert.equal(last.suppressed,4)
  assert.deepEqual(calls,{summaries:9,store:1,achievements:3,library:2})
})
test('P12 a playing baseline is silent and an incomplete first session is never counted as a full pair',async t=>{
  const {trial,step,calls}=await scenario()
  t.after(()=>trial.stop())
  const start=await step(game)
  assert.equal(start.suppressed,0)
  assert.equal(start.baseline,'playing')
  await step(idle)
  const end=await step(idle,3)
  assert.equal(end.sessions,1)
  assert.equal(end.closedPairs,0)
  assert.equal(end.starts,0)
  assert.equal(calls.library+calls.store+calls.achievements,0)
})
test('P12 missing, private, mismatched and malformed replies cannot close a game or advance a baseline',async t=>{
  const {trial,step}=await scenario(true)
  t.after(()=>trial.stop())
  assert.equal((await step({personastate:0,communityvisibilitystate:1})).baseline,'pending')
  await step(idle)
  await step(game)
  for (const data of ['missing',{...idle,communityvisibilitystate:2},{...idle,steamid:'other'},
      {...game,gameid:'?bad'},503] as const) {
    const s=await step(data,4)
    assert.equal(s.state,'playing')
    assert.notEqual(s.services.profile,'ok')
    assert.equal(s.sessions,0)
  }
  await step(idle)
  const s=await step('missing',4)
  assert.equal(s.state,'confirming_exit')
  assert.equal(s.sessions,0)
  assert.equal((await step(idle)).closedPairs,1)
})
test('P12 player validation, cancellation, minimum sample spacing, rejected or throttled key stops secondary queries',async()=>{
  assert.equal(playerId(player),sid)
  assert.equal(playerId(sid),sid)
  for(const value of ['0','4294967296','00000000000000000',sid+',1','https://example.org'])assert.throws(()=>playerId(value))
  await assert.rejects(createTrial({player,apiKey:'bad'}))
  for(const status of [403,429]) {
    const {trial,calls,step}=await scenario(true)
    const s=await step(status)
    assert.equal(s.services.profile,status===403?'auth':'limited')
    await assert.rejects(trial.sample(),/too soon/)
    assert.deepEqual(calls,{summaries:1,library:0,store:0,achievements:0})
    await trial.stop()
    await assert.rejects(step(idle))
  }
})

test('P12 command accepts only private input, redacts secrets, and never contacts Steam in validation mode',async()=>{
  const {spawnSync}=await import('node:child_process')
  const probe=(mode:string,body:string,reply:string,count='1')=>{
    // Set the transport before importing the CLI, including for the validation failure cases.
    const program=`globalThis.fetch=async url=>{
      if(`+JSON.stringify(reply)+`==='ok')return Response.json({response:{players:[{steamid:url.searchParams.get('steamids'),personastate:1,communityvisibilitystate:3}]}})
      if(`+JSON.stringify(reply)+`==='auth')return new Response(null,{status:403})
      process.exitCode=90
      throw Error(String(url))
    }
    await import('./scripts/p12-run.ts')`
    const r=spawnSync(process.execPath,['--import','tsx','--input-type=module','-e',program,'probe',mode,count,'--stdin'],
      {input:body,encoding:'utf8',timeout:10000})
    for (const value of [apiKey,sid,player,'api.steampowered.com']) assert.ok(!(r.stdout+r.stderr).includes(value))
    return r
  }
  const input=JSON.stringify({steam_api_key:apiKey,player})
  assert.equal(probe('--validate',input,'never').status,0)
  assert.equal(probe('--profile',input,'never','62').status,2)
  assert.equal(probe('--full',JSON.stringify({steam_api_key:apiKey,player,extra:'forbidden'}),'never').status,2)
  assert.equal(probe('--profile',input,'auth').status,3)
  const result=probe('--profile',input,'ok')
  assert.equal(result.status,0)
  assert.equal(JSON.parse(result.stdout).valid,1)
  assert.equal(JSON.parse(result.stdout).sends,0)
})
