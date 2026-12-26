import { UserError } from '../../core/src/config'
import type { Snapshot } from '../../core/src/game'

export interface OwnedGame { appid: string, name: string }
export interface Achievement { id: string, name: string, at: number, description?: string }
export interface SteamClient {
  playerCount?(app: string, signal: AbortSignal): Promise<number | undefined>
  playtime?(sid: string, app: string, signal: AbortSignal): Promise<number | undefined>
  libraryCover?(app: string, signal: AbortSignal): Promise<string>
  achievementDetails?(app: string, signal: AbortSignal): Promise<Map<string, {
    name: string, description: string, icon: string, percent?: number
  }>>
  achievements?(sid: string, app: string, signal: AbortSignal): Promise<Achievement[]>
  globalStats?(app: string, signal: AbortSignal): Promise<boolean>
  frame?(sid: string, signal: AbortSignal): Promise<string>
  publicDetails?(sid:string,signal:AbortSignal):Promise<{player:Snapshot,created?:number,clan?:string,comments?:number}|undefined>
  inspect?(ids: string[], signal: AbortSignal): Promise<Snapshot[]>
  summaries(ids: string[], signal: AbortSignal): Promise<Snapshot[]>
  vanity(name: string, signal: AbortSignal): Promise<string>
  owned(sid: string, free: boolean, signal: AbortSignal): Promise<OwnedGame[]>
}

export class SteamError extends Error {
  constructor(public code: 'unavailable' | 'limited' | 'private' | 'auth' | 'no_stats') { super(code) }
}

function profileAvatar(p: { avatarfull?: unknown, avatarmedium?: unknown, avatar?: unknown }) {
  return [p.avatarfull, p.avatarmedium, p.avatar].find((v): v is string => typeof v === 'string' && !!v)?.slice(0, 512)
}

export function steamClient(source: string | (() => string), retries: () => number, request = fetch, base: string|(()=>string) = 'https://api.steampowered.com'): SteamClient {
  const currentBase=typeof base==='function'?base:()=>base
  const currentKey = typeof source === 'function' ? source : () => source
  async function get(path: string, params: Record<string, string>, signal: AbortSignal) {
    const key = currentKey()
    if (!key) throw new UserError('尚未配置 Steam Web API Key。')
    const url = new URL(currentBase() + path)
    url.search = new URLSearchParams({ key, ...params }).toString()
    const attempts = path.includes('GetOwnedGames') ? 1 : retries() + 1
    for (let i = 0; i < attempts; i++) {
      signal.throwIfAborted()
      try {
        const res = await request(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) })
        if (res.status === 429 || res.headers.get('x-eresult') === '84') throw new SteamError('limited')
        if ([401, 403].includes(res.status)) throw new SteamError('auth')
        if (!res.ok) throw new Error()
        return (await res.json()).response
      } catch (err) {
        if (err instanceof SteamError) throw err
        signal.throwIfAborted()
        if (i + 1 < attempts) {
          const { setTimeout } = await import('node:timers/promises')
          await setTimeout(Math.min(3000, 250 * 2 ** i), undefined, { signal })
        }
      }
    }
    throw new SteamError('unavailable')
  }
  return {
    async publicDetails(sid,signal){
      const data=await get('/ISteamUser/GetPlayerSummaries/v2/',{steamids:sid},signal)
      const p=data?.players?.find((x:{steamid:string})=>x?.steamid===sid)
      if(!p || p.communityvisibilitystate!==3)return
      // These optional profile details are read on demand, outside persisted monitoring snapshots.
      return {player:{steamid:sid,visibility:3,name:String(p.personaname||sid).slice(0,128),personastate:p.personastate,
        avatar:profileAvatar(p),
        gameid:p.gameid,gameextrainfo:typeof p.gameextrainfo==='string'?p.gameextrainfo.slice(0,256):undefined,
        lastlogoff:Number.isSafeInteger(p.lastlogoff)?p.lastlogoff:undefined},
        created:Number.isSafeInteger(p.timecreated)?p.timecreated:undefined,
        clan:typeof p.primaryclanid==='string'&&/^\d{1,20}$/.test(p.primaryclanid)?p.primaryclanid:undefined,
        comments:Number.isInteger(p.commentpermission)?p.commentpermission:undefined}
    },
    async playerCount(app, signal) {
      const url = new URL(currentBase() + '/ISteamUserStats/GetNumberOfCurrentPlayers/v1/')
      url.searchParams.set('appid', app)
      const res = await request(url, { redirect: 'error', signal })
      if (!res.ok) return
      const count = (await res.json())?.response?.player_count
      if (Number.isSafeInteger(count) && count >= 0) return count
    },
    async playtime(sid, app, signal) {
      const data = await get('/IPlayerService/GetOwnedGames/v1/', {
        steamid: sid, include_appinfo: '0', include_played_free_games: '1', 'appids_filter[0]': app,
      }, signal)
      if (!Array.isArray(data?.games)) return data?.game_count === 0 ? 0 : undefined
      const game = data.games.find((g: OwnedGame) => String(g.appid) === app)
      if (!game) return 0
      const minutes = game.playtime_forever
      if (Number.isFinite(minutes) && minutes >= 0) return minutes / 60
    },
    async libraryCover(app, signal) {
      const data = await get('/IStoreBrowseService/GetItems/v1/', { input_json: JSON.stringify({
        ids: [{ appid: app }], context: { language: 'schinese', country_code: 'CN' }, data_request: { include_assets: true },
      }) }, signal)
      const item = data?.store_items?.find((v: { appid?: number, id?: number }) => String(v?.appid ?? v?.id) === app)
      const path = item?.assets?.library_capsule_2x
      return typeof path === 'string' && /^[\w/-]+\.(jpg|png|jpeg)$/i.test(path) ? path : ''
    },
    async achievementDetails(app, signal) {
      const read = async (method: string, query: Record<string, string>) => {
        const url = new URL(currentBase() + '/ISteamUserStats/' + method + '/')
        url.search = new URLSearchParams(query).toString()
        const response = await request(url, { redirect: 'error', signal })
        if (response.ok) return response.json()
      }
      const [schema, global] = await Promise.all([
        read('GetSchemaForGame/v2', { key: currentKey(), appid: app, l: 'schinese' }).catch(() => undefined),
        read('GetGlobalAchievementPercentagesForApp/v2', { gameid: app }).catch(() => undefined),
      ])
      const percentages = new Map<string, number>()
      for (const row of global?.achievementpercentages?.achievements || []) {
        const n = Number(row?.percent)
        if (row?.percent != null && n >= 0 && n <= 100) percentages.set(row.name, n)
      }
      const details = new Map()
      for (const row of schema?.game?.availableGameStats?.achievements || []) {
        if (typeof row?.name !== 'string') continue
        details.set(row.name, { name: String(row.displayName || row.name).slice(0, 160),
          icon: String(row.icon || '').slice(0, 512), description: String(row.description || '').slice(0, 512),
          percent: percentages.get(row.name) })
      }
      return details
    },
    async achievements(sid, app, signal) {
      const key = currentKey()
      if (!key) throw new SteamError('auth')
      const url = new URL(currentBase() + '/ISteamUserStats/GetPlayerAchievements/v1/')
      url.search = new URLSearchParams({ key, steamid: sid, appid: app, l: 'schinese' }).toString()
      const res = await request(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) })
      if (res.status === 429) throw new SteamError('limited')
      if (res.status === 401 || res.status === 403) throw new SteamError('auth')
      const stats = (await res.json())?.playerstats
      if ((res.status === 400 || res.ok) && /no stats/i.test(String(stats?.error))) throw new SteamError('no_stats')
      if (!res.ok || stats?.success !== true || !Array.isArray(stats.achievements) ||
        (stats.steamID && stats.steamID !== sid)) throw new SteamError('unavailable')
      const result: Achievement[] = []
      for (const value of stats.achievements) {
        if (typeof value?.apiname !== 'string' || ![0, 1].includes(value.achieved)) throw new SteamError('unavailable')
        if (value.achieved === 1) result.push({ id: value.apiname, name: String(value.name || value.apiname).slice(0, 160),
          ...(value.description && { description: String(value.description).slice(0, 512) }),
          at: Number.isSafeInteger(value.unlocktime) ? value.unlocktime * 1000 : 0 })
      }
      return result
    },
    async globalStats(app, signal) {
      const url = new URL(currentBase() + '/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/')
      url.searchParams.set('gameid', app)
      const res = await request(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) })
      if (!res.ok) throw new SteamError('unavailable')
      const rows = (await res.json())?.achievementpercentages?.achievements
      if (!Array.isArray(rows)) throw new SteamError('unavailable')
      return rows.some(row => typeof row?.name === 'string' && row.name.length > 0)
    },
    async frame(sid, signal) {
      const data = await get('/IPlayerService/GetProfileItemsEquipped/v1/', { steamid: sid }, signal)
      const file = data?.avatar_frame?.image_small || data?.avatar_frame?.image_large
      return typeof file === 'string' && /^[\w/-]+\.png$/i.test(file)
        ? 'https://cdn.fastly.steamstatic.com/steamcommunity/public/' + file : ''
    },
    async summaries(ids, signal) {
      if (!ids.length || ids.length > 100) throw new RangeError('Steam batch must contain 1–100 IDs')
      const data = await get('/ISteamUser/GetPlayerSummaries/v2/', { steamids: ids.join(',') }, signal)
      if (!Array.isArray(data?.players)) throw new SteamError('unavailable')
      const rows: Snapshot[] = []
      for (const p of data.players) {
        if (!p || !ids.includes(p.steamid)) continue
        if (typeof p.gameid !== 'string' && !(Number.isInteger(p.personastate) && p.personastate >= 0 && p.personastate <= 6)) continue
        rows.push({
          steamid: p.steamid, name: String(p.personaname || p.steamid),
          avatar: profileAvatar(p),
          visibility: p.communityvisibilitystate, personastate: p.personastate, gameid: p.gameid,
          gameextrainfo: p.gameextrainfo, lastlogoff: p.lastlogoff,
        })
      }
      return rows
    },
    async vanity(name, signal) {
      const data = await get('/ISteamUser/ResolveVanityURL/v1/', { vanityurl: name }, signal)
      if (data?.success !== 1 || typeof data.steamid !== 'string' || !/^\d{17}$/.test(data.steamid)) throw new UserError('无法解析自定义 Steam ID。')
      return data.steamid
    },
    async owned(sid, free, signal) {
      const data = await get('/IPlayerService/GetOwnedGames/v1/', {
        steamid: sid, include_appinfo: '1', include_played_free_games: free ? '1' : '0',
      }, signal)
      if (data?.game_count === 0 && (data.games === undefined || (Array.isArray(data.games) && !data.games.length))) return []
      if (!Array.isArray(data?.games) || data.games.length !== data.game_count) throw new SteamError('private')
      return data.games.map((g: { appid: number, name?: string }) => {
        if (!Number.isSafeInteger(g?.appid) || g.appid <= 0) throw new SteamError('unavailable')
        return { appid: String(g.appid), name: typeof g.name === 'string' && g.name ? g.name.slice(0, 256) : 'AppID ' + g.appid }
      })
    },
  }
}

export async function resolveId(text: string, client: SteamClient, signal: AbortSignal) {
  if (/^\d{17}$/.test(text)) return text
  if (/^\d{1,10}$/.test(text)) {
    const code = BigInt(text)
    if (code < 1n || code > 4294967295n) throw new UserError('好友码无效。')
    return (76561197960265728n + code).toString()
  }
  let url: URL
  try { url = new URL(text.includes('://') ? text : 'https://' + text) }
  catch { throw new UserError('无效的 Steam ID 或链接。') }
  const match = /^\/(profiles|id|p)\/([^/]+)\/?$/.exec(url.pathname)
  if (match && /^https?:$/.test(url.protocol) && !url.username && !url.password) {
    const [, type, id] = match
    if (url.hostname === 's.team' && type === 'p' && /^\d{17}$/.test(id)) return id
    if (['steamcommunity.com', 'www.steamcommunity.com'].includes(url.hostname)) {
      if (type === 'profiles' && /^\d{17}$/.test(id)) return id
      if (type === 'id' && /^[a-zA-Z0-9_-]{1,64}$/.test(id)) return client.vanity(id, signal)
    }
  }
  throw new UserError('无法识别 SteamID64、好友码或 Steam 资料链接。')
}
