import { calendar } from '../../core/src/rules'
import { displayName, members, rankPlayers, rankLines, type State } from '../../core/src/state'
import { gameId, online } from '../../core/src/game'
import { UserError } from '../../core/src/config'

export type Params = Record<string, unknown>
export function integer(n: unknown, min: number, max: number, fallback: number) {
  if (n === undefined) return fallback
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) throw new UserError('查询范围无效。')
  return n
}
export function groupOf(s: State, p: Params) {
  if (typeof p.group !== 'string' || !Object.hasOwn(s.target, p.group)) throw new UserError('目标群不存在。')
  return p.group
}
const round = (n: number) => Math.round(n * 100) / 100
export function playerStatus(s: State, sid: string) {
  const snapshot=s.watch[sid]?.snapshot, playing=gameId(snapshot?.gameid)
  const status=online(snapshot)
  return { sid, name: displayName(s,sid), hasAvatar: !!snapshot?.avatar,
    status: playing?'游戏中':status===null?'待采样':status?'在线':'离线',
    title: playing ? snapshot?.gameextrainfo || s.playing[sid]?.title || playing : '' }
}
type Played=State['daily'][string]
// Imported ledgers may have exact sessions for only some games on a given day.
function playKey(row: Played) {
  return row.sid + '|' + row.date + '|' + row.gameId
}
type Games=Map<string,{title:string,minutes:number}>
function addGame(map:Games,row:Played){
  map.set(row.gameId,{title:row.title,minutes:(map.get(row.gameId)?.minutes||0)+row.minutes})
}
function gameList(map?:Games){
  return Array.from(map||[],([appid,g])=>({...g,appid,minutes:round(g.minutes)})).sort((a,b)=>b.minutes-a.minutes)
}
export function playerStats(s:State,sid:string,zone:string,now:number){
  const key=calendar(zone)(now).dayKey(),games:Games=new Map()
  let today=0,total=0,first=Infinity,last=0,sessions=0
  const exact=new Set<string>()
  function record(row:Played){
    total+=row.minutes
    if(row.date===key)today+=row.minutes
    addGame(games,row)
  }
  for(const row of Object.values(s.history))if(row.sid===sid && row.minutes>0){
    record(row)
    sessions++
    first=Math.min(first,row.start)
    last=Math.max(last,row.end||row.start+row.minutes*60000)
    exact.add(playKey(row))
  }
  for(const row of Object.values(s.daily))if(row.sid===sid && row.minutes>0 && !exact.has(playKey(row)))record(row)
  return {zone,total:round(total),today:round(today),sessions,first:sessions?first:0,last,games:gameList(games)}
}
export function report(s: State, op: string, p: Params, zone: string, now: number) {
  const local = calendar(zone), today = local(now)
  const group = p.group ? groupOf(s, p) : undefined
  const allowed = new Set(members(s, group))
  const filter = op === 'heatmap_player' || p.sid
  if (filter) {
    if (typeof p.sid !== 'string' || !allowed.has(p.sid)) throw new UserError('玩家不在查询范围内。')
    allowed.clear()
    allowed.add(p.sid)
  }
  const requested = integer(p.days, 1, op === 'gantt_data' ? 31 : op.startsWith('heatmap') ? 366 : 90, op.startsWith('heatmap') ? 30 : 1)
  const days=op==='heatmap_activity'?Math.min(requested,90):requested
  const offset = integer(p.offset, -365, 0, 0)
  const dates = Array.from({ length: days }, (_, i) => today.dayKey(offset + i - days + 1))
  const inRange=new Set(dates)
  if (op === 'dashboard_stats') {
    const games = new Map<string, { title: string, minutes: number, players: Map<string,number> }>()
    const active = new Set<string>()
    let total = 0
    for (const row of Object.values(s.daily)) {
      if (!allowed.has(row.sid) || !(row.minutes>0)) continue
      if (row.date===today.dayKey()) active.add(row.sid)
      if (!inRange.has(row.date)) continue
      total += row.minutes
      const game = games.get(row.gameId) || { title: row.title, minutes: 0, players: new Map<string,number>() }
      game.minutes += row.minutes
      game.players.set(row.sid,(game.players.get(row.sid)||0)+row.minutes)
      games.set(row.gameId, game)
    }
    const order=['游戏中','在线','离线','待采样']
    const roster=[...allowed].map(sid=>playerStatus(s,sid)).sort((a,b)=>order.indexOf(a.status)-order.indexOf(b.status))
    const sorted=[...games.entries()].sort((a,b)=>b[1].minutes-a[1].minutes)
    const breakdown=(players:Map<string,number>)=>[...players].map(([sid,minutes])=>({sid,name:displayName(s,sid),minutes:round(minutes)})).sort((a,b)=>b.minutes-a.minutes)
    const topGames=sorted.slice(0,9).map(([appid,g])=>({appid,title:g.title,minutes:round(g.minutes),count:g.players.size,players:breakdown(g.players)}))
    if(sorted.length>9){
      const rest=sorted.slice(9),other=new Map<string,number>()
      for(const [,g] of rest)for(const [id,n] of g.players)other.set(id,(other.get(id)||0)+n)
      topGames.push({appid:'',title:'其他',minutes:round(rest.reduce((sum,[,g])=>sum+g.minutes,0)),count:other.size,players:breakdown(other)})
    }
    const ranking=rankPlayers(s,dates,group).filter(r=>allowed.has(r.sid))
    const bindings=Object.entries(s.binding).filter(([key,b])=>{
      if(!allowed.has(b.sid))return false
      if(!group)return true
      const [platform,selfId]=JSON.parse(key)
      return s.target[group].platform===platform && s.target[group].selfId===selfId
    }).length
    return { dates, zone, players: allowed.size, roster, bindings, todayActive:active.size,
      online: roster.filter(r=>r.status==='在线'||r.status==='游戏中').length,
      playing: roster.filter(r=>r.status==='游戏中').length, minutes: round(total),
      groups: group ? 1 : Object.keys(s.target).length, queued: Object.values(s.delivery).filter(d => !group || d.target === group).length,
      topGames, ranking: rankLines(ranking.slice(0,25)), ranked:ranking.length }
  }
  if (op === 'heatmap_data' || op === 'heatmap_player') {
    const daily = Object.fromEntries(dates.map(d => [d, 0]))
    const totals=new Map<string,number>()
    const byDay=new Map<string, Map<string,number>>()
    const titles=new Map<string,Games>(),games:Games=new Map()
    const collect=(row:Played)=>{
      if (!titles.has(row.date))titles.set(row.date,new Map())
      addGame(titles.get(row.date)!,row)
      addGame(games,row)
      daily[row.date]+=row.minutes
      totals.set(row.sid,(totals.get(row.sid)||0)+row.minutes)
      const day=byDay.get(row.date)??new Map<string,number>()
      day.set(row.sid,(day.get(row.sid)||0)+row.minutes)
      byDay.set(row.date,day)
    }
    const leaders=(map?:Map<string,number>)=>[...(map||[])].sort((a,b)=>b[1]-a[1]).map(([sid,minutes])=>({sid,minutes:round(minutes)}))
    const exact = new Set<string>()
    for (const row of Object.values(s.history)) {
      if (!allowed.has(row.sid) || !inRange.has(row.date) || !(row.minutes > 0)) continue
      collect(row)
      exact.add(playKey(row))
    }
    for (const row of Object.values(s.daily)) {
      if (allowed.has(row.sid) && inRange.has(row.date) && row.minutes>0 && !exact.has(playKey(row))) collect(row)
    }
    return { zone, games:gameList(games), players: leaders(totals).map(row=>({...row,...playerStatus(s,row.sid)})),
      daily: dates.map(date => ({ date, minutes: round(daily[date]), games:gameList(titles.get(date)), contributors:leaders(byDay.get(date)) })) }
  }
  // Solve the local boundary in the instance time zone, including DST changes.
  const boundary = (date: string, hour: number) => {
    const wall = Date.parse(date + 'T00:00:00Z') + hour * 3600000
    let time = wall
    for (let i = 0; i < 3; i++) {
      const d = local(time)
      const delta = wall - (Date.parse(d.date() + 'T00:00:00Z') + (d.hour * 60 + d.minute) * 60000)
      if (!delta) break
      time += delta
    }
    return time
  }
  const profile = op === 'heatmap_activity'
  const start = profile ? boundary(today.date(offset + 1 - days), 0) : boundary(dates[0], 4)
  const end = profile ? boundary(today.date(offset + 1), 0) : boundary(today.dayKey(offset + 1), 4)
  const rows: { sid: string, name: string, title: string, appid: string, start: number, end: number, active: boolean }[] = []
  const buckets = Array.from({ length: 144 }, () => new Map<string, Set<string>>())
  const indexCache = new Map<number, [number, string]>()
  let total = 0
  function add(sid: string, title: string, from: number, until: number, active: boolean, appid:string) {
    if (!allowed.has(sid) || !Number.isFinite(from) || from <= 0 || !Number.isFinite(until)) return
    const a = Math.max(start, from), b = Math.min(end, until, now, profile ? from + 86400000 : Infinity)
    if (b <= a) return
    if (!profile) {
      total++
      rows.push({ sid, name: displayName(s, sid), title, appid, start: a, end: b, active: active && until >= now })
      return
    }
    for (let t = Math.floor(a / 600000) * 600000; t < b; t += 600000) {
      if (!indexCache.has(t)) {
        const d = local(t)
        indexCache.set(t, [d.hour * 6 + Math.floor(d.minute / 10), d.date()])
      }
      const [index, day] = indexCache.get(t)!
      const bucket = buckets[index]
      if (!bucket.has(day)) bucket.set(day, new Set())
      bucket.get(day)!.add(sid)
    }
  }
  if (!profile) for (const [sid, game] of Object.entries(s.playing)) add(sid, game.title, game.startedAt, game.exitedAt ?? now, true,game.gameId)
  for (const row of Object.values(s.history)) add(row.sid, row.title, row.start, row.end || row.start + row.minutes * 60000, false,row.gameId)
  if (!profile) return { start, end, total, zone, dates, rows: rows.sort((a, b) => a.start - b.start).slice(-500) }
  return { days, buckets: buckets.map((map, i) => {
    const sizes = [...map.values()].map(set => set.size)
    return { minute: i * 10, average: round(sizes.reduce((a, b) => a + b, 0) / days), peak: Math.max(0, ...sizes) }
  }) }
}
