import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempDisposable, readFile, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { configure } from '../packages/core/src/config'
import { targetKey } from '../packages/core/src/state'
import { Repository, type Db, type Row } from '../packages/runtime/src/repository'
import { Monitor } from '../packages/runtime/src/monitor'
import { migrate, readSnapshot, saveSnapshot, compare, auditStage } from '../packages/importer/src/snapshot'
import { preflight } from '../packages/importer/src/preflight'
import { playerStats, report as statistics } from '../packages/runtime/src/statistics'
import { actor, group, sid } from './admin-fixture'

// Same repository, durable storage. The injected failure deliberately leaves a
// partially applied journal so the next connection must recover it from disk.
function disk(file: string, failAfter = Infinity) {
  const db = new DatabaseSync(file)
  db.exec('CREATE TABLE IF NOT EXISTS records (bucket TEXT, id TEXT, body TEXT, PRIMARY KEY(bucket,id))')
  const select = db.prepare('SELECT body FROM records WHERE bucket=?')
  const put = db.prepare('INSERT OR REPLACE INTO records VALUES (?,?,?)')
  const store: Db = {
    async create(table,row){ db.prepare('INSERT INTO records VALUES (?,?,?)').run(table,row.id,JSON.stringify(row)) },
    async upsert(table,rows) {
      for(const row of rows) {
        if (--failAfter === 0) throw Error('injected stop')
        put.run(table,row.id,JSON.stringify(row))
      }
    },
    async get(table,filter){
      return select.all(table).map(r=>JSON.parse(String(r.body)) as Row)
        .filter(row=>Object.entries(filter).every(([k,v])=>row[k as keyof Row]===v))
    },
    async remove(table,filter) {
      for (const row of await store.get(table,filter)) db.prepare('DELETE FROM records WHERE bucket=? AND id=?').run(table,row.id)
    },
  }
  return {repo:new Repository(store,'trial'), close:()=>db.close()}
}
const epoch = Date.parse('2026-12-14T12:00:00+08:00')
async function data(dir: string) {
  const source = join(dir,'source'), mapping = join(dir,'map.json')
  await mkdir(source)
  const seconds = epoch/1000-200, day='2026-12-14', second='Ab_Cd_123456'
  const b = {...actor,platform:'mock',channelId:second,guildId:second}
  const route={platform:actor.platform,selfId:actor.selfId,channelId:actor.channelId,guildId:actor.guildId}
  const map={instanceId:'trial',timeZone:'Asia/Shanghai',capturedAt:epoch/1000,
    routes:[{sourceGroup:'100',sourceInstance:'oldA',sourceAdapter:'onebot',target:route},
      {sourceGroup:second,sourceInstance:'oldB',sourceAdapter:'qq',target:b}],
    users:[{legacyUser:'user',platform:'qq',selfId:actor.selfId,userId:'alice'}]}
  await writeFile(mapping,JSON.stringify(map))
  const inputs = {
    steam_groups:{'100':[sid]}, push_groups:{[sid]:[second]},
    notify_sessions:{'100':'oldA:GroupMessage:0_100',[second]:'oldB:GroupMessage:'+second},
    group_switches:{monitor:{[second]:false}},
    bind_data:{user:{sid,nickname:'*'},['__remark:'+sid]:{sid,nickname:'demo'}},
    play_records:{[day]:{[sid]:{570:{name:'demo',minutes:10},730:{name:'other',minutes:5}}}},
    owned_games:{version:1,players:{[sid]:{ids:[570,730],baseline_at:seconds-100,last_ok_at:seconds}}},
    session_records:{[sid]:[{session_id:'history-a',gameid:'570',game_name:'demo',start_time:seconds-2000,
      end_time:seconds-1355,duration_min:10.75,date:day,group_id:'100'},
      {session_id:'history-b',gameid:'730',game_name:'legacy',start_time:seconds-45*86400,
      end_time:seconds-45*86400+120,duration_min:2,date:'2026-10-30',group_id:'100'}]},
    playing_sessions:{'100':{[sid]:{gameid:'570',state:'confirming_exit',started_at:seconds-600,
      exited_at:seconds,exit_deadline:seconds+180}}},
  }
  for (const [k,v] of Object.entries(inputs)) await writeFile(join(source,k+'.json'),JSON.stringify(v))
  return {source,mapping,second:targetKey(b)}
}
test('H4 preflight mixed history and daily games agree across personal, group and global heatmaps',async t=>{
  const tmp=await mkdtempDisposable(join(tmpdir(),'ssm-heatmap-'))
  t.after(()=>tmp.remove())
  const {source,mapping}=await data(tmp.path)
  const date='2026-12-14', seconds=epoch/1000
  await writeFile(join(source,'play_records.json'),JSON.stringify({[date]:{[sid]:{
    570:{name:'A',minutes:10},730:{name:'B',minutes:20},
  }}}))
  await writeFile(join(source,'session_records.json'),JSON.stringify({[sid]:[{
    session_id:'first',gameid:'570',game_name:'A',start_time:seconds-2000,end_time:seconds-1400,
    duration_min:10,date,group_id:'100',
  }]}))
  const {state,report,zone}=await preflight(source,mapping)
  assert.deepEqual(report.conflicts,{})
  assert.equal(report.counts.minutes,30)
  const now=epoch+86400000
  const get=(op:string,filter:object)=>statistics(state,op,{...filter,offset:-1,days:1},zone,now) as any
  assert.equal(playerStats(state,sid,zone,now).total,30)
  assert.equal(get('dashboard_stats',{group}).minutes,30)
  assert.match(get('dashboard_stats',{group}).ranking[0],/30 分钟/)
  for(const [op,filter] of [['heatmap_data',{}],['heatmap_data',{group}],['heatmap_player',{group,sid}]] as const){
    const heat=get(op,filter)
    assert.equal(heat.daily[0].minutes,30)
    assert.deepEqual(heat.daily[0].contributors,[{sid,minutes:30}])
    assert.equal(heat.players[0].minutes,30)
    assert.deepEqual(heat.games,[{appid:'730',title:'B',minutes:20},{appid:'570',title:'A',minutes:10}])
    assert.deepEqual(heat.daily[0].games,heat.games)
  }
})

function cli(status:number,...args:string[]) {
  const cmd=spawnSync(process.execPath,['--import','tsx','packages/importer/src/migrate.ts',...args],{encoding:'utf8'})
  assert.equal(cmd.status,status,cmd.stderr)
  assert.ok(!cmd.stdout.includes(sid))
  return JSON.parse(cmd.stdout)
}
test('D01 D02 D03 read-only source, interrupted import, CLI audit, zero-sum drift, silent settlement, timed restore',async t=>{
  const tmp=await mkdtempDisposable(join(tmpdir(),'ssm-cutover-'))
  t.after(()=>tmp.remove())
  const path=(x:string)=>join(tmp.path,x)
  const {source,mapping,second}=await data(tmp.path)
  const baseline=await preflight(source,mapping)
  assert.deepEqual(baseline.report.conflicts,{})
  const packagePath=path('approved.ssm'), staged=path('stage.ssm'), bad=path('drift.ssm')
  const digest=cli(0,'prepare',source,mapping,packagePath).sha256
  assert.equal(cli(0,'verify',packagePath,digest).batch,baseline.report.batch)
  const approved=(await readSnapshot(packagePath,digest)).file
  const config=configure({instanceId:'trial',migrationMode:'stage',migrationFile:packagePath,migrationDigest:digest,deliveryMode:'observe'})
  const broken=disk(path('target.db'),4)
  try {
    await broken.repo.load()
    await assert.rejects(migrate(broken.repo,config,epoch),/injected/)
  } finally {broken.close()}
  const target=disk(path('target.db'))
  const sent:string[]=[]
  const before=path('before.ssm'), after=path('after.ssm')
  try {
    const repo=target.repo
    await repo.load()
    assert.equal(await migrate(repo,config,epoch),false)
    assert.equal(await migrate(repo,{...config,migrationMode:'none'},epoch),false)
    assert.equal(repo.read().target[second].monitor,false)
    assert.equal(repo.read().target[group].verified,false)
    assert.equal(await migrate(repo,{...config,migrationMode:'backup',migrationFile:staged},epoch),false)
    const backup=await readSnapshot(staged)
    const audit=cli(0,'audit',packagePath,digest,staged,backup.sha256)
    assert.equal(audit.matched,true)
    assert.equal(audit.counts.history,2)
    assert.equal(audit.counts.routesAwaitingVerification,2)
    assert.equal(audit.counts.bindingsAwaitingVerification,1)
    const drift=structuredClone(backup.file)
    const rows=Object.values(drift.state.daily)
    rows[0].minutes++
    rows[1].minutes--
    const driftHash=await saveSnapshot(bad,drift)
    const rejected=cli(2,'audit',packagePath,digest,bad,driftHash)
    assert.deepEqual(rejected.changed,['daily'])
    assert.equal(rejected.minutes['2026-12-14'],0)
    await repo.write(s=>{s.daily=drift.state.daily})
    await assert.rejects(migrate(repo,{...config,migrationMode:'activate'},epoch),/mismatch/)
    await repo.write(s=>{s.daily=approved.state.daily})
    assert.equal(await migrate(repo,{...config,migrationMode:'activate'},epoch),true)
    await migrate(repo,{...config,migrationMode:'backup',migrationFile:before},epoch)
    const monitor=new Monitor({repo,config:{...config,migrationMode:'none'},now:()=>epoch,warn(){},
      steam:{async summaries(){return []},async vanity(){throw Error()},async owned(){return []}},
      messenger:{async send(route){sent.push(targetKey(route));return 'sent'}}})
    await monitor.init()
    await monitor.settleDue()
    await monitor.settleDue()
    await monitor.daily()
    await monitor.flush()
    assert.equal(Object.values(repo.read().history).length,3)
    assert.equal(Object.values(repo.read().daily).reduce((n,r)=>n+r.minutes,0),25)
    assert.equal(Object.values(repo.read().history).filter(x=>x.date==='2026-10-30').length,1)
    assert.ok(!Object.values(repo.read().daily).some(x=>x.date==='2026-10-30'))
    assert.deepEqual(sent,[])
    await monitor.stop()
    await migrate(repo,{...config,migrationMode:'backup',migrationFile:after},epoch+1000)
  } finally {target.close()}
  const delta=cli(0,'diff',before,after)
  assert.equal(delta.minutes['2026-12-14'],10)
  assert.equal(delta.changes.history.added,1)
  assert.equal(delta.changes.daily.changed,1)
  const saved=await readSnapshot(before)
  const start=performance.now()
  const recovery=disk(path('rollback.db'))
  try {
    const restore={...config,migrationFile:before,migrationDigest:saved.sha256}
    await recovery.repo.load()
    await migrate(recovery.repo,restore,epoch+2000)
    assert.equal(auditStage(saved.file,saved.sha256,{...saved.file,state:recovery.repo.read()}).matched,true)
    await migrate(recovery.repo,{...restore,migrationMode:'activate'},epoch+3000)
    const restored=compare(saved.file,{...saved.file,state:recovery.repo.read()})
    for (const name of ['daily','history','watch','playing','binding','link','target','library'])
      assert.deepEqual(restored.changes[name],{changed:0,added:0,removed:0})
    t.diagnostic('SQLite restore + integrity check '+Math.ceil(performance.now()-start)+' ms, 0 sends, +10 min after cutoff isolated')
  } finally {recovery.close()}
  assert.equal((await preflight(source,mapping)).report.batch,baseline.report.batch)
  assert.equal((await readSnapshot(packagePath)).sha256,digest)
  assert.ok((await readFile(after)).length)
})

test('D01 pre-P9 ssm/1 keeps its original digest and cannot inject deployment settings', async t => {
  const tmp = await mkdtempDisposable(join(tmpdir(),'ssm-legacy-'))
  t.after(() => tmp.remove())
  const {source,mapping} = await data(tmp.path)
  const {state,instance,zone,capturedAt,report} = await preflight(source,mapping)
  const {metrics, ...legacy} = state
  const old = {format:'ssm/1',instance,zone,capturedAt,batch:report.batch,state:legacy}
  const file = join(tmp.path,'legacy.ssm')
  await writeFile(file,JSON.stringify(old))
  const {sha256} = await readSnapshot(file)
  assert.deepEqual((await readSnapshot(file,sha256)).file.state.metrics,{})
  await assert.rejects(readSnapshot(file,'0'.repeat(64)),/hash mismatch/)
  const db = disk(join(tmp.path,'new.db'))
  try {
    await db.repo.load()
    const config = configure({instanceId:instance,timeZone:zone,migrationMode:'stage',migrationFile:file,migrationDigest:sha256,deliveryMode:'observe'})
    assert.equal(await migrate(db.repo,config,epoch),false)
    assert.equal(await migrate(db.repo,{...config,migrationMode:'activate'},epoch),true)
    assert.equal(Object.keys(db.repo.read().watch).length,1)
    assert.deepEqual(db.repo.read().metrics,{})
  } finally {db.close()}
  const unsafe = join(tmp.path,'changed.ssm')
  await writeFile(unsafe, JSON.stringify({...old,state:{...legacy,settings:{overrides:{deliveryMode:'live'}}}}))
  await assert.rejects(readSnapshot(unsafe))
})

