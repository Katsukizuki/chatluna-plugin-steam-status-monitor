// A finite, single-player acceptance run. No host configuration or existing database
// is used. The production Monitor and Steam client run against an ephemeral repository.
import { configure } from '../../core/src/config'
import { gameId, online, type Snapshot } from '../../core/src/game'
import { ranking, targetKey } from '../../core/src/state'
import { Monitor } from './monitor'
import { Prices } from './prices'
import { Repository, type Db, type Row } from './repository'
import { steamClient, SteamError, type SteamClient } from './steam'

class TrialStore implements Db {
  private rows = new Map<string, Row>()
  async get(table: string, where: Partial<Row>) {
    return [...this.rows].filter(([key,row]) => key.startsWith(table+'/') &&
      Object.entries(where).every(([k,v])=>row[k as keyof Row]===v)).map(([,row])=>row)
  }
  async create(table: string, row: Row) {
    if (this.rows.has(table+'/'+row.id)) throw Error('Uncommitted write')
    this.rows.set(table+'/'+row.id,row)
  }
  async upsert(table: string, rows: Row[]) {
    for (const row of rows) this.rows.set(table+'/'+row.id,row)
  }
  async remove(table: string, where: Partial<Row>) {
    for (const row of await this.get(table,where)) this.rows.delete(table+'/'+row.id)
  }
}

export function playerId(value: string) {
  const base=76561197960265728n
  if (typeof value!=='string' || !/^(?:[1-9]\d{0,9}|\d{17})$/.test(value)) throw Error('Invalid player')
  const id=BigInt(value)+(value.length===17 ? 0n : base)
  if (id<=base || id>base+4294967295n) throw Error('Invalid player')
  return String(id)
}

type Result = 'ok'|'pending'|'private'|'auth'|'limited'|'no_stats'|'unavailable'|'missing'|'disabled'
type Options = { player: string, apiKey: string, now?: ()=>number, request?: typeof fetch,
  library?: boolean, achievements?: boolean, store?: boolean }
const failure=(error:unknown):Result=>error instanceof SteamError ? error.code : 'unavailable'

// Never infer an exit from a hidden profile, malformed data or an absent player.
// Store no profile names, avatars or last-logoff values in the trial.
export function sanitize(row: Snapshot): Snapshot {
  if (row.visibility!==3) throw new SteamError('private')
  const id=gameId(row.gameid)
  if (online(row)===null || (row.gameid!=null && row.gameid!=='0' &&
      (!id || !/^[1-9]\d{0,9}$/.test(id) || Number(id)>4294967295))) throw new SteamError('unavailable')
  return {steamid:row.steamid,visibility:3,personastate:row.personastate,gameid:id,
    gameextrainfo:typeof row.gameextrainfo==='string'?row.gameextrainfo.slice(0,100):undefined}
}

export async function createTrial(o: Options) {
  const sid=playerId(o.player)
  if (typeof o.apiKey!=='string' || !/^[a-f0-9]{32}$/i.test(o.apiKey)) throw Error('Invalid Steam key format')
  const now=o.now??Date.now
  const route={platform:'trial',selfId:'local',guildId:'isolated',channelId:'isolated'}
  const primary=targetKey(route)
  const repo=new Repository(new TrialStore(),'local_trial')
  // Only the HTTP client receives the actual key. The scheduler only needs a configured flag.
  const config=configure({steam_api_key:'configured',instanceId:'local_trial',deliveryMode:'observe',
    pilotTargets:[primary],fixed_poll_interval:60,retry_times:0,enable_achievement_poll:!!o.achievements,
    enable_owned_games_notify:!!o.library,notify_send_image:false,enable_network_fluctuation_notify:false,
    enable_user_online_notify:false,enable_user_offline_notify:false,font_download_enabled:false})
  const api=steamClient(o.apiKey,()=>0,o.request)
  const outcomes:{profile:Result,library:Result,achievements:Result,store:Result}={
    profile:'pending',library:o.library?'pending':'disabled',achievements:o.achievements?'pending':'disabled',
    store:o.store?'pending':'disabled'}
  let samples=0, lastLibrary=-Infinity, lastPoll=-Infinity, storeChecked=false, busy=false, sends=0
  let baselinePlaying=false, valid=0, starts=0, resumes=0, closedPairs=0
  const observedStarts=new Set<number>()
  const steam:SteamClient={
    async summaries(ids,signal) {
      if (ids.length!==1 || ids[0]!==sid) throw Error('Scope mismatch')
      try {
        const rows=await api.summaries([sid],signal)
        if (!rows.length) {outcomes.profile='missing';return []}
        if (rows.length!==1) throw new SteamError('unavailable')
        const row=sanitize(rows[0])
        outcomes.profile='ok'
        return [row]
      } catch (e) {outcomes.profile=failure(e);throw e}
    },
    async owned(id,free,signal) {
      if (!o.library || id!==sid) throw Error('Scope mismatch')
      try {
        const games=await api.owned(sid,free,signal)
        outcomes.library='ok'
        return games
      } catch (e) {outcomes.library=failure(e);throw e}
    },
    async achievements(id,app,signal) {
      if (!o.achievements || id!==sid) throw Error('Scope mismatch')
      try {
        const values=await api.achievements!(sid,app,signal)
        outcomes.achievements='ok'
        return values
      } catch (e) {outcomes.achievements=failure(e);throw e}
    },
    async vanity(){throw Error('Outside scope')},
  }
  const monitor=new Monitor({config,repo,now,steam,warn(){},messenger:{async send(){
    sends++
    throw Error('Trial cannot send')
  }}})
  const prices=new Prices(()=>config,now,monitor.signal,undefined,o.request)
  await monitor.init()
  await repo.write(s=>{
    s.target[primary]={...route,monitor:true,verified:true,achievement:!!o.achievements,createdAt:now()}
    s.watch[sid]={primary,next:0,version:'trial'}
    s.remark[sid]='测试玩家'
  })
  function report() {
    const s=repo.read()
    const history=Object.values(s.history)
    const days=[...new Set(history.map(row=>row.date))]
    return {samples,valid,services:{...outcomes},baseline:!valid?'pending':baselinePlaying?'playing':'idle',
      state:!valid?'unknown':s.playing[sid]?.state??'idle',sessions:history.length,starts,resumes,closedPairs,
      minutes:history.map(row=>row.minutes),ranked:ranking(s,days,primary).length,
      libraryBaseline:!!s.library[sid],newGames:s.library[sid]?.recent.length??0,
      achievementBaselines:Object.values(s.achievement_task).filter(t=>!!t.known).length,
      unlocked:Object.keys(s.achievement_seen).length,suppressed:s.metrics.suppressed||0,
      queued:Object.keys(s.delivery).length,sends}
  }
  async function sample() {
    monitor.signal.throwIfAborted()
    if (busy || now()-lastPoll<60000) throw Error('Sample too soon')
    busy=true
    try {
      lastPoll=now()
      samples++
      outcomes.profile='pending'
      const before=repo.read().playing[sid]
      await monitor.poll()
      monitor.signal.throwIfAborted()
      if (report().services.profile!=='ok') return report()
      const after=repo.read().playing[sid]
      if (valid===0) baselinePlaying=!!after
      else {
        if (before && before.startedAt!==after?.startedAt && observedStarts.delete(before.startedAt)) closedPairs++
        if (after && after.startedAt!==before?.startedAt) {
          observedStarts.add(after.startedAt)
          starts++
        } else if (before?.state==='confirming_exit' && after?.state==='playing') resumes++
      }
      valid++
      if (o.library && now()-lastLibrary>=1800000) {
        lastLibrary=now()
        const r=await monitor.library.sync(true,primary)
        if (r.failed && outcomes.library==='ok') outcomes.library='unavailable'
      }
      if (o.achievements && monitor.achievements.due(now())) await monitor.achievements.poll()
      if (o.store && !storeChecked) {
        storeChecked=true
        try {
          const data=await prices.metadata('730')
          outcomes.store=data && /Steam (免费|[A-Z]{3} [0-9])/.test(data.lines[0])?'ok':'unavailable'
        } catch {outcomes.store='unavailable'}
      }
      const status=report()
      if (status.queued || sends) throw Error('Observe invariant violated')
      return status
    } finally {busy=false}
  }
  return {sample,report,stop:()=>monitor.stop()}
}
