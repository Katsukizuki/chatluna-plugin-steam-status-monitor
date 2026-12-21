import test from 'node:test'
import assert from 'node:assert/strict'
import { actor,principal,fixture,group,sid } from './admin-fixture'
import { revision } from '../packages/runtime/src/admin'
import { Commands } from '../packages/runtime/src/commands'
import { report } from '../packages/runtime/src/statistics'
import { userKey } from '../packages/core/src/state'
import { steamClient } from '../packages/runtime/src/steam'
import { mount } from '../packages/runtime/src/host'
import { FakeDb } from './fake-db'

async function setup(request?:typeof fetch) {
  const f=await fixture(request)
  async function call(op:string,data:Record<string,unknown>={},error=false):Promise<any>{
    const a=await f.admin.handle(principal,'ssm.'+op,{version:revision(f.repo.read()),...data})
    assert.equal('error' in a,error,op)
    return 'result' in a?a.result:a.error
  }
  return {...f,call}
}

test('P2 rank preview returns a recoverable render error only for the same revision', async()=>{
  const {call,monitor,repo,admin}=await setup()
  await repo.write(s=>{s.daily.yesterday={sid,gameId:'10',date:'2026-12-13',title:'Game',minutes:42}})
  const args={days:1,group,offset:-1}
  const stats=await call('dashboard_stats',args)
  assert.match(stats.ranking[0],/样例甲.*42 分钟/)
  monitor.deps.media!.draw=async()=>{throw Error('private renderer details')}
  assert.deepEqual(await call('dashboard_rank_image',args),{image:'',renderFailed:true})
  monitor.deps.media!.draw=async()=>{
    await repo.write(s=>{s.remark[sid]='changed'})
    throw Error()
  }
  assert.match(await call('dashboard_rank_image',args,true),/数据已变化/)
  await assert.rejects(admin.handle({...principal,authority:1},'ssm.dashboard_rank_image',args),/管理员权限/)
  assert.deepEqual(repo.read().delivery,{})
})

test('P2 single and batch dash placeholders save remarks without claiming a platform user', async()=>{
  const {call,repo}=await setup()
  for (const [index,nickname] of ['样例甲','月见','流星'].entries()) {
    const entry={sid:String(12345679+index),user:index===1?' - ':'-',nickname}
    const [row]=index===2?await call('groups_import_batch',{group,ids:[entry]}):await call('groups_add',{group,...entry})
    assert.equal(row.type,'主监控')
    assert.equal(repo.read().remark[row.sid],nickname)
  }
  assert.equal(Object.keys(repo.read().remark).length,3)
  assert.deepEqual(repo.read().binding,{})
})

test('P2 dotted accounts have the same verified lookup as a mention, scoped to group and bot', async()=>{
  const {call,monitor}=await setup()
  const cmd=new Commands(monitor), user='member.42', tagged={...actor,mentions:[user]}
  const [entry]=await call('groups_add',{group,sid:'12345679',user})
  assert.ok(entry.sid)
  assert.match(await cmd.execute(actor,'steamwho',user),/核验/)
  assert.match(await cmd.execute(tagged,'addid',entry.sid),/订阅/)
  for (const name of ['steamwho','在干嘛']) {
    const answer=await cmd.execute(actor,name,user)
    assert.equal(answer,await cmd.execute(tagged,name))
    assert.ok(answer.includes(entry.sid))
    assert.match(await cmd.execute({...actor,channelId:'other'},name,user),/本群未订阅/)
    assert.match(await cmd.execute({...actor,selfId:'other'},name,user),/核验/)
  }
})

for (const origin of ['bindings_add', 'groups_import_batch']) {
  test('H3 verification retains the saved nickname and grants library access only for the same SID via '+origin, async()=>{
    const {call,monitor,repo}=await setup()
    const commands=new Commands(monitor), user='member.42', nickname='样例甲的昵称'
    const target=origin==='bindings_add'?sid:'76561197972611407'
    if(origin==='bindings_add')await call(origin,{sid:target,platform:actor.platform,selfId:actor.selfId,user,nickname})
    else await call(origin,{group,ids:[{sid:target,user,nickname}]})
    const key=userKey(actor,user), tagged={...actor,mentions:[user]}, requester={...actor,userId:user}
    const pending=structuredClone(repo.read().binding[key])
    assert.deepEqual(pending,{sid:target,nickname,verified:false})
    assert.match((await monitor.library.query(requester,{})).error!,/绑定/)
    const wrong='76561197972611409'
    assert.match(await commands.execute(tagged,'addid',wrong),/绑定其他玩家/)
    assert.deepEqual(repo.read().binding[key],pending)
    assert.equal(repo.read().watch[wrong],undefined)
    await commands.execute(tagged,'addid',target+' <at id="member.42"/>')
    assert.deepEqual(repo.read().binding[key],{sid:target,nickname,verified:true})
    assert.equal((await monitor.library.query(requester,{})).total_owned,0)
    assert.equal((await call('players_search',{group,query:nickname})).total,1)
    assert.match(await commands.execute(actor,'steamwho',user),/样例甲的昵称/)
    await commands.execute(tagged,'addid',target+' 新昵称')
    await commands.execute(tagged,'addid',target)
    assert.deepEqual(repo.read().binding[key],{sid:target,nickname:'新昵称',verified:true})
    assert.match(await commands.execute(tagged,'addid',wrong),/绑定其他玩家/)
    assert.equal(repo.read().binding[key].sid,target)
  })
}

test('mixed import resolves profiles, preserves remarks, rejects collisions and leaves account ownership unverified', async()=>{
  const {call,repo,monitor}=await setup()
  const another='76561197972611407'
  const items=await call('groups_import_batch',{group,ids:[
    {sid:'https://steamcommunity.com/profiles/'+another,user:'42',nickname:'昵称 A'},
    {sid:'12345680',user:'42'}, {sid:'0'}, {sid:'https://example.org/id/1'}, {sid:'12345681',nickname:'备注 B'},
    'https://steamcommunity.com/id/test',
  ]})
  assert.equal(items[0].sid,another)
  assert.ok([1,2,3,5].every(i=>items[i].error))
  assert.equal(repo.read().remark[items[4].sid],'备注 B')
  const key=userKey(actor,'42')
  assert.deepEqual(repo.read().binding[key],{sid:another,nickname:'昵称 A',verified:false})
  assert.ok((await monitor.library.query({...actor,userId:'42'},{})).error)
  assert.equal((await call('players_search',{group,query:'昵称 A'})).total,1)
  assert.equal(Object.keys(repo.read().watch).length,3)
  assert.equal(Object.keys(repo.read().delivery).length,0)
})

test('command restrictions survive saves, apply to aliases and cannot lower the host floor',async()=>{
  const {call,monitor}=await setup()
  const cmd=new Commands(monitor), member={...actor,admin:false}
  await call('permissions_update',{command:'在干嘛',permission:'disabled'})
  for(const name of ['在干嘛','steamwho'])assert.match(await cmd.execute(actor,name),/停用/)
  assert.doesNotMatch(await cmd.execute(member,'help'),/steamwho/)
  await call('permissions_update',{command:'config',permission:'admin'})
  assert.match(await cmd.execute(member,'config'),/管理员/)
  assert.match(await cmd.execute(actor,'config'),/轮询模式/)
  await call('permissions_update',{command:'config',permission:'default'})
  assert.match(await cmd.execute(member,'config'),/轮询模式/)
  for(const command of ['addid','__proto__'])await call('permissions_update',{command,permission:'member'},true)
  assert.match(await cmd.execute(member,'addid'),/管理员/)
  assert.equal((await call('permissions_list')).rules.steamwho,'disabled')
})

test('one-year heatmap, filtered daily and cumulative stats, player breakdown and yesterday command',async()=>{
  const {repo,now,call,monitor}=await setup()
  await repo.write(s=>{
    const row={sid,group,gameId:'42',title:'测试游戏',minutes:12,date:'2026-12-13',start:now()-86400000,end:now()-86400000+720000}
    s.history.a=row
    s.daily.a=row
    s.daily.b={...row,date:'2026-12-14',minutes:3}
  })
  const stats=await call('dashboard_stats',{days:7,group})
  assert.equal(stats.topGames[0].players[0].minutes,15)
  const info=await call('player_info',{group,sid})
  assert.equal(info.total,15)
  assert.equal(info.today,3)
  assert.equal(info.sessions,1)
  for(const days of [180,366]){
    const r=await call('heatmap_player',{group,sid,days})
    assert.equal(r.daily.length,days)
    assert.equal(r.games[0].minutes,15)
    assert.equal(r.daily.at(-2).games[0].minutes,12)
  }
  assert.throws(()=>report(repo.read(),'heatmap_data',{days:367},'Asia/Shanghai',now()))
  assert.match(await new Commands(monitor).execute(actor,'rank','yesterday'),/昨日/)
})

test('P2 host update isolates pending covers and invalidates both price selection paths after save',async t=>{
  const pending=Promise.withResolvers<Response>(), entered=Promise.withResolvers<void>()
  const hosts:string[]=[], priceRequests:string[]=[]
  t.mock.method(globalThis,'fetch',async (input:unknown)=>{
    const {hostname,pathname}=new URL(String(input))
    if (pathname.startsWith('/games/')) {
      priceRequests.push(hostname+pathname)
      return Response.json([{id:'A',title:'One'},{id:'B',title:'Two'}])
    }
    if (hostname.endsWith('steamstatic.com')) return new Response('',{status:404})
    if (hostname==='cdn.steamgriddb.com') return new Response(Uint8Array.of(255,216,255,pathname.endsWith('old.jpg')?1:2))
    hosts.push(hostname)
    if (hostname==='old.invalid') {entered.resolve();return pending.promise}
    return Response.json({data:[{url:'https://cdn.steamgriddb.com/grid/new.jpg'}]})
  })
  const runtime=mount({instanceId:'updates',sgdb_api_key:'fake',sgdb_api_base:'https://old.invalid',
    itad_api_key:'fake',itad_api_base:'https://prices.invalid'}, {extend(){}},new FakeDb(),()=>[],()=>{},undefined,undefined,undefined,'managed')
  t.after(async()=>{
    pending.resolve(new Response('',{status:404}))
    await runtime.dispose()
  })
  assert.ok(await runtime.ready)
  const {monitor}=runtime
  const {media,config}=monitor.deps
  const session={...actor,user:{authority:1},messageId:'1',content:'1'}
  const other={...session,userId:'other'}
  for (const user of [session,other]) assert.match((await runtime.invoke(user,'price','title'))!,/Two/)
  const cover=()=>media!.cover('123',monitor.signal)
  const old=cover()
  await entered.promise
  const next={sgdb_api_base:'https://new.invalid',itad_api_base:'https://newprices.invalid'}
  await assert.rejects(runtime.configureHost(next,async()=>{throw Error('save failed')}),/save failed/)
  assert.equal(config.sgdb_api_base,'https://old.invalid')
  assert.match((await runtime.invoke(session,'price','title'))!,/尚未结束/)
  await runtime.configureHost(next,async()=>{})
  assert.match((await runtime.selection(session))!,/重新查询/)
  assert.match((await runtime.invoke(other,'price','1'))!,/重新查询/)
  assert.deepEqual(priceRequests,['prices.invalid/games/search/v1'])
  const [a,b]=await Promise.all([cover(),cover()])
  assert.equal(a,'data:image/jpeg;base64,/9j/Ag==')
  assert.equal(b,a)
  pending.resolve(Response.json({data:[{url:'https://cdn.steamgriddb.com/grid/old.jpg'}]}))
  assert.equal(await old,'data:image/jpeg;base64,/9j/AQ==')
  assert.equal(await cover(),a)
  assert.deepEqual(hosts,['old.invalid','new.invalid'])
})

test('P2 diagnostics distinguish missing keys, partial failures and total failures without exposing keys',async()=>{
  const {monitor,call,advance}=await setup()
  const {steam,config}=monitor.deps
  let requests=0
  steam.inspect=async ids=>{requests++;return ids.map(steamid=>({steamid}))}
  steam.vanity=async()=>{requests++;return sid}
  config.steam_api_key=''
  const missing=await call('test_steam',{extended:true})
  const single=await call('test_steamid',{sid:'https://steamcommunity.com/id/test'})
  assert.equal(requests,0)
  assert.equal(missing.checks[0].result,'未配置')
  for (const r of [missing,single]) {
    assert.equal(r.ok,false)
    assert.match(r.message,/未配置/)
  }
  config.steam_api_key='dummy-secret'
  advance(5000)
  const partial=await call('test_steam',{extended:true})
  assert.equal(partial.ok,false)
  assert.match(partial.message,/部分检测失败/)
  assert.equal(partial.checks[0].result,'正常')
  assert.doesNotMatch(JSON.stringify(partial),/dummy-secret|连接正常/)
  steam.inspect=async()=>{throw Error('dummy-secret')}
  advance(5000)
  const all=await call('test_steam',{extended:true})
  assert.match(all.message,/均失败/)
  assert.doesNotMatch(JSON.stringify(all),/dummy-secret/)
})

test('service probes disclose only status and avoid editing the roster or poll state',async()=>{
  const {monitor,repo,call}=await setup(async input=>{
    const url=new URL(String(input))
    if(url.hostname.includes('steamstatic')||url.hostname.startsWith('cdn.'))return new Response(Uint8Array.of(255,216,255,1))
    if(url.hostname.includes('steamgriddb'))return Response.json({data:url.pathname.includes('/grids/')?[{url:'https://cdn.steamgriddb.com/grid/mock.jpg'}]:{id:123}})
    if(url.hostname.includes('isthereanydeal'))return Response.json([{id:1}])
    return Response.json({'730':{success:true}})
  })
  Object.assign(monitor.deps.config,{itad_api_key:'itad-test',sgdb_api_key:'sgdb-test'})
  monitor.deps.steam.inspect=async ids=>ids.map(steamid=>({steamid,name:'测试',personastate:1}))
  monitor.deps.steam.summaries=async()=>{throw Error('poll only')}
  const r=await call('test_steam',{extended:true})
  assert.equal(r.ok,true)
  assert.equal(r.message,'连接正常。')
  assert.equal(r.checks.length,6)
  assert.ok(r.checks.every((x:any)=>x.result==='正常'))
  assert.doesNotMatch(JSON.stringify(r),/itad-test|sgdb-test|testing-only/)
  const user=await call('test_steamid',{sid:'23456789'})
  assert.equal(user.watched,false)
  assert.equal(user.status,'在线')
  assert.deepEqual(Object.keys(repo.read().watch),[sid])
})

test('the Steam client follows trusted host endpoint changes without a restart',async()=>{
  let base='https://first.invalid'
  const hosts:string[]=[]
  const client=steamClient('fake',()=>0,async url=>{
    hosts.push(new URL(String(url)).hostname)
    return Response.json({response:{players:[]}})
  },()=>base)
  const signal=new AbortController().signal
  await client.summaries([sid],signal)
  base='https://second.invalid'
  await client.summaries([sid],signal)
  assert.deepEqual(hosts,['first.invalid','second.invalid'])
})
test('yearly daily totals survive detailed history cleanup and time-of-day profiles use at most 90 days',async()=>{
  const {call,monitor,repo}=await setup()
  const row={sid,group,gameId:'8',title:'历史游戏',date:'2026-01-02',start:1,end:600001,minutes:10}
  await repo.write(s=>{
    s.history.old=row
    s.daily.old=row
    s.daily.expired={...row,date:'2025-10-01'}
  })
  await monitor.daily()
  assert.equal(Object.keys(repo.read().history).length,0)
  assert.deepEqual(Object.keys(repo.read().daily),['old'])
  assert.equal((await call('heatmap_player',{sid,days:366})).games[0].minutes,10)
  assert.equal((await call('heatmap_activity',{days:366})).days,90)
  await call('push_group_add',{group})
  assert.equal(repo.read().rank_target[group],true)
  await call('push_group_remove',{group})
  assert.equal(repo.read().rank_target[group],undefined)
  assert.ok(repo.read().watch[sid])
})
test('account lookup checks verified membership and openbox only returns selected public fields',async()=>{
  const {monitor,repo}=await setup()
  let visibility=3
  monitor.deps.steam=steamClient('key',()=>0,async()=>Response.json({response:{players:[{
    steamid:sid,personaname:'合成',personastate:1,communityvisibilitystate:visibility,realname:'private-name',
    gameid:'730',gameextrainfo:'合成游戏',timecreated:1700000000,loccountrycode:'hidden-location',
  }]}}))
  const cmd=new Commands(monitor)
  const key=userKey(actor,'42')
  await repo.write(s=>{s.binding[key]={nickname:'test',sid,verified:false}})
  assert.match(await cmd.execute(actor,'steamwho','42'),/核验/)
  await repo.write(s=>{s.binding[key].verified=true})
  assert.match(await cmd.execute(actor,'在干嘛','42'),/合成游戏/)
  assert.match(await cmd.execute({...actor,channelId:'other'},'steamwho','42'),/本群未订阅/)
  const text=await cmd.execute(actor,'openbox',sid)
  assert.match(text,/账号创建时间/)
  assert.match(text,/AppID 730/)
  assert.doesNotMatch(text,/private-name|hidden-location/)
  visibility=1
  assert.match(await cmd.execute(actor,'openbox',sid),/未公开/)
})
