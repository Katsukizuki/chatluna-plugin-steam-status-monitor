import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pilotCommand } from '../packages/runtime/src/pilot'
import type { ChatSession } from '../packages/runtime/src/host'
const require=createRequire(import.meta.url)
const { App }=require('koishi')
const mock=require('@koishijs/plugin-mock').default
const db=require('@koishijs/plugin-database-memory').default
const route={platform:'mock',selfId:'514',guildId:'g1',channelId:'g1'}
const session: ChatSession={...route,bot:{...route},messageId:'m1',userId:'u',isDirect:false,content:'/steam help'}
test('P11 matching requires the approved group, event, actual bot, user and exact read command',()=>{
  assert.equal(pilotCommand(session,route),'help')
  for (const patch of [{userId:'514'},{messageId:''},{bot:undefined},{platform:'qq'},{guildId:'other'},
    {channelId:'other'},{selfId:'other'},{bot:{...route,selfId:'other'}},{bot:{...route,platform:'qq'}},
    {content:'2'},{content:'steam rank all'},{content:'steam set x y'},{content:'/steam game 730'},
    {content:'steam help\n/steam list'},{content:'steam config unrelated'},{isDirect:true}]) {
    assert.equal(pilotCommand({...session,...patch},route),undefined)
  }
  const msg={type:'text',attrs:{content:' /steam config'}}
  assert.equal(pilotCommand({...session,elements:[{type:'at',attrs:{id:'514'}},msg]},route),'config')
  assert.equal(pilotCommand({...session,elements:[{type:'at',attrs:{id:'someone'}},msg]},route),undefined)
})
test('P11 Koishi trial allows four read-only commands, no private/global/admin/selection handler',async t=>{
  const steam=require('../packages/koishi')
  const app=new App({prefix:['/']})
  app.plugin(db)
  app.plugin(mock,{selfId:'514'})
  let count=0, monitor:any
  const plugin={name:'isolated-trial',inject:['database'],apply(ctx:any){
    const {runtime}=steam.mountPilot(ctx,{route,instanceId:'trial11',onReply:(n:number)=>{count=n}})
    monitor=runtime.monitor
  }}
  const f=app.plugin(plugin)
  await app.start()
  t.after(()=>app.stop())
  await app.mock.initUser('12',3)
  await app.mock.initChannel('g1')
  await app.mock.initChannel('g2')
  const client=app.mock.client('12','g1')
  await client.shouldReply('/steam help',/单群试点/)
  await client.shouldReply('steam config',/observe/)
  await client.shouldReply('/steam list',/暂无/)
  await client.shouldReply('/steam rank',/暂无/)
  await client.shouldNotReply('/steam addid 12345678')
  await client.shouldNotReply('2')
  await app.mock.client('12','g2').shouldNotReply('/steam help')
  await app.mock.client('12').shouldNotReply('/steam list')
  assert.equal(count,4)
  assert.equal(monitor.timer,undefined)
  assert.equal((await app.database.get('ssm_watch',{})).length,0)
  await f.dispose()
  await client.shouldNotReply('/steam help')
})
