import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { emptyState, targetKey } from '../packages/core/src/state'
import { observer, reportDate, reportReceipt } from '../scripts/p14-audit'

const day='2026-12-17'
const route={selfId:'33333',group:'55555'}
const target={selfId:route.selfId,channelId:route.group,guildId:route.group,platform:'onebot',monitor:true,verified:true}
const key=targetKey(target)
const sid='synthetic-player'
const mark=Date.parse('2026-12-18T08:30:00+08:00')

function createDb() {
  const db=new DatabaseSync(':memory:')
  for (const table of ['commit',...Object.keys(emptyState())]) {
    db.exec('CREATE TABLE ssm_'+table+' (instance TEXT,item TEXT,payload TEXT)')
  }
  const add=(table: keyof ReturnType<typeof emptyState> | 'commit',item:string,value:unknown,instance='default') =>
    db.prepare('INSERT INTO ssm_'+table+' VALUES(?,?,?)').run(instance,item,JSON.stringify(value))
  add('target',key,target)
  add('watch',sid,{primary:key,snapshot:{name:'private-alias'}})
  add('rank_target',key,true)
  add('daily','a',{date:day,sid,minutes:4})
  add('daily','b',{date:day,sid:'removed',minutes:13})
  add('daily','c',{date:'2026-12-18',sid,minutes:42})
  add('target','other',{platform:'test'},'unrelated')
  add('metrics','confirmed',100,'unrelated')
  return {db,add}
}

test('P14 previous report preview before reset, scope, redaction, and empty achievement baseline',t=>{
  assert.equal(reportDate(Date.parse('2026-12-18T00:15:00+08:00')),day)
  assert.equal(reportDate(mark),day)
  const {db,add}=createDb()
  t.after(()=>db.close())
  add('achievement_task','new',{started:mark,final:false,next:mark+1200000,known:[],title:'hidden-game'})
  add('achievement_task','unchecked',{started:mark+1,final:false,next:mark+1})
  add('library',sid,{baseline:mark-1000,lastOk:mark,ids:['55','66'],includeFree:true,recent:[{added:mark,name:'hidden-game'}]})
  const audit=observer(db,route,day)
  const snapshot=audit.snapshot()!
  assert.deepEqual(snapshot.rank,{day,players:1,minutes:4,enabled:true,hour:8,minute:30})
  assert.deepEqual(snapshot.achievements.tasks.map(t=>t.baseline),[true,false])
  assert.equal(snapshot.libraries[0].recent,1)
  assert.equal(snapshot.libraries[0].size,2)
  assert.equal(snapshot.delivery.confirmed,0)
  assert.doesNotMatch(JSON.stringify(snapshot),/33333|55555|hidden-game|synthetic-player|private-alias/)
  assert.throws(()=>add('metrics','confirmed',1),/readonly/)
  assert.throws(()=>observer(db,{...route,group:'88888'},day).snapshot(),/Single group/)
})

test('P14 inconsistent scope, other recipient and incomplete transaction fail closed',()=>{
  for(const kind of ['target','delivery','commit'] as const) {
    const {db,add}=createDb()
    try {
      add(kind,'x',{target:'other'})
      const audit=observer(db,route,day)
      if(kind==='commit')assert.equal(audit.snapshot(),undefined)
      else assert.throws(audit.snapshot)
    } finally {db.close()}
  }
})

test('P14 requires observed local rank send and one receipt, no mixed sends, render errors or counters alone',()=>{
  function read(run:boolean,confirmed:number,status?:string,textDay=day) {
    const {db,add}=createDb()
    try {
      if(run)add('rank_run',key,day)
      add('metrics','confirmed',confirmed)
      if(status)add('delivery',JSON.stringify(['daily:'+day,key]),{target:key,kind:'rank',globalRank:false,status,
        created:mark,message:'Steam 昨日排行 '+textDay+'\n1. private-alias · 4 分钟'})
      return observer(db,route,day).sample()!
    } finally {db.close()}
  }
  const start=read(false,2), queued=read(true,2,'queued'), send=read(true,2,'sending'), end=read(true,3)
  assert.equal(reportReceipt([start,queued,send,end]),true)
  assert.doesNotMatch(JSON.stringify(send),/private-alias|33333|55555/)
  assert.equal(reportReceipt([start,end]),false)
  assert.equal(reportReceipt([start,queued,end]),false)
  assert.equal(reportReceipt([start,read(true,2,'sending','2026-12-16'),end]),false)
  assert.equal(reportReceipt([start,send,read(true,2,'uncertain')]),false)
  assert.equal(reportReceipt([start,send,{...end,renderFailed:1}]),false)
  assert.equal(reportReceipt([start,send,read(true,4)]),false)
  assert.equal(reportReceipt([start,send,{...send,queue:[...send.queue,...send.queue]},end]),false)
})
