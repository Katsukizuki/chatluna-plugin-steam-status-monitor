import test from 'node:test'
import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {liveInput,checkLiveScope} from '../packages/runtime/src/live'
import {emptyState,targetKey} from '../packages/core/src/state'
const require=createRequire(import.meta.url)
const route={platform:'mock',selfId:'514',channelId:'g1',guildId:'g1'}
const event={...route,bot:route,messageId:'1',userId:'2',isDirect:false,content:'/steam config'}
test('P13 command scope, disallowed fanout, wrong identity and stored route substitution',()=>{
  assert.deepEqual(liveInput(event,route),{name:'config',input:''})
  for(const patch of [{isDirect:true},{bot:{...route,selfId:'444'}},{userId:route.selfId},{channelId:'other'},
    {guildId:'other'},{platform:'other'},{messageId:''},{content:'steam rank_on all'},{content:'steam clear_allids'},
    {content:'/steam push_group 123'},{content:'steam qq菜单同步'},{content:'steam list\nsteam rank'}])
    assert.equal(liveInput({...event,...patch},route),undefined)
  const s=emptyState(),key=targetKey(route)
  s.target[key]={...route,monitor:true,verified:true,createdAt:0,achievement:true}
  checkLiveScope(s,route)
  s.target[key].channelId='other'
  assert.throws(()=>checkLiveScope(s,route))
})
test('P13 Koishi persistent single group, live delivery recheck, stale samples, reload and no reset of opt-outs',async t=>{
  const {App}=require('koishi'),db=require('@koishijs/plugin-database-memory').default
  const mock=require('@koishijs/plugin-mock').default
  const plugin=require('../packages/koishi')
  const app=new App({prefix:['/']})
  app.plugin(db);app.plugin(mock,{selfId:'514'})
  let live:any,enabled=false,privateProfile=false,game=false
  const sent:string[]=[]
  const orig=globalThis.fetch
  globalThis.fetch=async(input:any)=>{
    if(input.pathname.includes('GetPlayerSummaries'))return Response.json({response:{players:[{
      steamid:'76561197972611406',personaname:'样例玩家甲',communityvisibilitystate:privateProfile?1:3,personastate:1,
      ...(game&&{gameid:'3164330',gameextrainfo:'Infinity Nikki'})}]}})
    if(input.pathname.includes('appdetails'))return Response.json({3164330:{success:true,data:{name:'无限暖暖'}}})
    if(input.pathname.includes('GetOwnedGames'))return Response.json({response:{game_count:0,games:[]}})
    return new Response(null,{status:404})
  }
  const start=()=>app.plugin({name:'live',inject:['database'],apply(ctx:any){
    live=plugin.mountLive(ctx,{route,instanceId:'managed_demo',player:'12345678',apiKey:'B'.repeat(32),
      verify:async()=>enabled?{...route,async sendMessage(id:string,body:string,guild:string){
        assert.equal(id,'g1');assert.equal(guild,'g1');sent.push(body);return ['123']
      }}:undefined})
  }})
  let f=start()
  await app.start()
  t.after(async()=>{await app.stop();globalThis.fetch=orig})
  await app.mock.initUser('12',3)
  await app.mock.initChannel('g1');await app.mock.initChannel('g2')
  const client=app.mock.client('12','g1')
  assert.equal(await live.start(),false)
  assert.equal(live.status().targets,0)
  enabled=true
  assert.equal(await live.start(),true)
  assert.equal(live.status().players,1)
  assert.equal(live.status().library,1)
  assert.equal(live.status().pending,0)
  const m=live.runtime.monitor
  let now=Date.now()
  m.deps.now=()=>now
  const rendered:string[]=[]
  m.deps.messenger.render=async(card:any)=>{rendered.push(card.kind+':'+card.games[0]?.name);return 'data:image/png;base64,iVBOR'}
  await client.shouldReply('/steam config',/本群监控 已启用/)
  await client.shouldNotReply('/steam clear_groupids g1')
  await app.mock.client('12','g2').shouldNotReply('/steam config')
  await app.mock.client('12').shouldNotReply('/steam config')
  assert.ok((await live.admin('a','ssm.groups_add_group',{})).error)
  assert.ok((await live.admin('a','ssm.qq_menu',{})).error)
  game=true;now+=60000;await m.poll()
  enabled=false;await m.flush()
  assert.equal(sent.length,0)
  assert.equal(live.status().pending,1)
  enabled=true;now+=60000;await m.flush();await m.flush()
  const image='\n<img src="data:image/png;base64,iVBOR"/>'
  assert.deepEqual(sent,['🟢【样例玩家甲】开始游玩 无限暖暖'+image])
  game=false;privateProfile=true;now+=60000;await m.poll()
  assert.equal(live.status().playing,1)
  privateProfile=false;now+=420000;await m.poll()
  assert.equal(live.status().exiting,1)
  now+=180000;await m.poll();await m.flush()
  assert.equal(sent.length,2)
  assert.equal(sent[1],'👋 【样例玩家甲】 不玩 无限暖暖，游玩时间 9.0分钟'+image)
  // The first start was rendered before verification failed, then retried once.
  assert.deepEqual(rendered,['start:无限暖暖','start:无限暖暖','end:无限暖暖'])
  assert.equal(live.status().sessions,1)
  assert.equal(live.status().confirmed,2)
  await client.shouldReply('/steam off',/已关闭/)
  await f.dispose()
  f=start()
  assert.equal(await live.start(),true)
  assert.equal(live.status().monitor,false)
  assert.equal(live.status().sessions,1)
  assert.equal(live.status().confirmed,2)
  assert.equal(live.status().players,1)
  await f.dispose()
  await client.shouldNotReply('/steam help')
})

test('managed deployment verifies group membership, opts in per group and persists removals',async t=>{
  const {App}=require('koishi'),db=require('@koishijs/plugin-database-memory').default
  const mock=require('@koishijs/plugin-mock').default
  const plugin=require('../packages/koishi')
  const app=new App({prefix:['/']})
  app.plugin(db);app.plugin(mock,{selfId:'514'})
  const first={...route,channelId:'710001',guildId:'710001'}
  const second={...route,channelId:'710002',guildId:'710002'}
  const outsider={...route,channelId:'710003',guildId:'710003'}
  const sid='76561197972611406'
  const orig=globalThis.fetch
  globalThis.fetch=async(input:any)=>{
    if(input.pathname.includes('GetPlayerSummaries'))return Response.json({response:{players:[
      {steamid:sid,personaname:'Guest',communityvisibilitystate:3,personastate:1}]}})
    if(input.pathname.includes('GetOwnedGames'))return Response.json({response:{game_count:0,games:[]}})
    return new Response('',{status:404})
  }
  let live:any,joined=true
  const sendLog:string[]=[]
  const start=()=>app.plugin({name:'managed-live',inject:['database'],apply(ctx:any){
    live=plugin.mountLive(ctx,{route:first,instanceId:'managed',player:'12345678',apiKey:'A'.repeat(32),manageGroups:true,
      verify:async (_:AbortSignal,dest:typeof first)=>{
        const channel=dest.channelId
        if(channel!==first.channelId && !(channel===second.channelId&&joined))return
        return {platform:route.platform,selfId:route.selfId,groupName:'Verified '+channel,async sendMessage(id:string,body:string,guild:string){
          assert.equal(id,channel);assert.equal(guild,channel);sendLog.push(id);return ['ok']
        }}
      }})
  }})
  let pluginScope=start()
  await app.start()
  t.after(async()=>{await app.stop();globalThis.fetch=orig})
  await app.mock.initUser('12',3)
  for (const dest of [first,second,outsider])await app.mock.initChannel(dest.channelId)
  assert.equal(await live.start(),true)
  const call=async(op:string,p:object={},fail=false)=>{
    const {version}=await live.admin('admin','ssm.groups_list',{})
    const response=await live.admin('admin','ssm.'+op,{version,...p})
    assert.equal(!!response.error,fail,response.error||op)
    return response.result
  }
  const send=(dest:typeof first)=>live.runtime.monitor.deps.messenger.send(dest,'test',new AbortController().signal)
  const group=targetKey(second)
  const client=app.mock.client('12',second.channelId)
  await client.shouldNotReply('/steam config')
  for(const data of [{channelId:'123'},{channelId:outsider.channelId},{channelId:second.channelId,selfId:'other'},
    {channelId:second.channelId,version:'old'}]) await call('groups_add_group',data,true)
  assert.equal(live.status().targets,1)
  assert.equal((await call('groups_add_group',{channelId:second.channelId})).group,group)
  await call('groups_add_group',{channelId:second.channelId},true)
  const prefs=(await call('push_settings')).rows.find((r:any)=>r.id===group)
  assert.ok(prefs.verified&&!prefs.monitor&&!prefs.achievement&&!prefs.rank)
  await call('push_rank_scope',{globalRank:true},true)
  await client.shouldReply('/steam config',/本群监控 未启用/)
  await client.shouldNotReply('/steam delid '+sid+' '+first.channelId)
  await client.shouldNotReply('/steam allrank')
  assert.equal(await send(second),'retry')
  const rows=await call('groups_import_batch',{group,ids:['12345678',sid,'bad']})
  assert.ok(rows[0].type==='联动'&&rows[1].error&&rows[2].error)
  assert.equal(live.status().players,1)
  joined=false
  await call('push_update',{group,monitor:true},true)
  joined=true
  await call('push_update',{group,monitor:true})
  assert.equal((await call('settings_get')).delivery.selected,2)
  assert.equal(await send(second),'sent')
  joined=false
  assert.equal(await send(second),'retry')
  joined=true
  assert.equal(await send(outsider),'retry')
  assert.deepEqual(sendLog,[second.channelId])
  const restart=async()=>{
    await pluginScope.dispose()
    pluginScope=start()
    assert.equal(await live.start(),true)
  }
  await restart()
  assert.equal(live.status().targets,2)
  const remove=async(dest:typeof first)=>{
    const group=targetKey(dest)
    const {confirm}=await call('groups_delete_group',{group})
    assert.ok(confirm)
    await call('groups_delete_group',{group,confirm})
    assert.equal(await send(dest),'retry')
  }
  await remove(first)
  await restart()
  assert.equal(live.runtime.monitor.deps.repo.read().watch[sid].primary,group)
  await remove(second)
  await restart()
  assert.equal(live.status().targets,0)
  assert.equal(live.status().players,0)
  await client.shouldNotReply('/steam config')
  assert.deepEqual(sendLog,[second.channelId])
  await pluginScope.dispose()
})
