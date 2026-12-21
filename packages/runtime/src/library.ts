import { UserError } from '../../core/src/config'
import { calendar, parseAppIds, skipGame, pages, notifyStyle } from '../../core/src/rules'
import { displayName, userKey, type Route, type State } from '../../core/src/state'
import { permits } from './rollout'
import { enqueue } from './delivery'
import { ownedText } from './format'
import type { Monitor } from './monitor'
import { SteamError, type OwnedGame } from './steam'

type Requester = Pick<Route, 'platform' | 'selfId'> & { userId: string }
interface Result {
  error?: string
  total_owned?: number
  synced_at?: number
  recent?: OwnedGame[]
  games?: OwnedGame[]
  matched?: number
  offset?: number
  next_offset?: number | null
}

function parseQuery(args: unknown) {
  if (!args || typeof args !== 'object' || Array.isArray(args) ||
    Object.keys(args).some(key => !['query', 'offset', 'limit'].includes(key))) return
  const { query = '', offset = 0, limit = 20 } = args as Record<string, unknown>
  if (typeof query !== 'string' || query.length > 128 ||
    typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 ||
    typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) return
  return { query: query.trim().toLowerCase(), offset, limit }
}

export class LibraryService {
  private busy = new Set<string>()
  private active = 0
  private waiting: (() => void)[] = []
  constructor(private monitor: Monitor) {}

  async resume(target: string) {
    const { repo, now } = this.monitor.deps
    return repo.write(s => {
      let pending = 0
      if (!this.monitor.settings(s).enable_owned_games_notify || !s.target[target]?.verified || !s.target[target]?.monitor)
        throw new UserError('请先在本群核验并开启监控及入库播报。')
      if (!permits(s, this.monitor.settings(s), target, false)) throw new UserError('当前投递阶段不允许恢复该群的消息。')
      for (const item of Object.values(s.delivery)) {
        if (item.target !== target || item.status !== 'frozen' || item.kind !== 'owned' || !item.sid) continue
        const source = s.target[s.watch[item.sid]?.primary]
        if (!source?.verified || !source.monitor || item.attempts > 5) continue
        item.status = 'queued'
        item.at = now()
        pending++
      }
      return '本群恢复 ' + pending + ' 条已确认失败的入库投递。未知结果继续隔离。'
    })
  }

  private async fetch(sid: string, check: (s: State) => boolean, signal: AbortSignal) {
    if (this.active >= 2) await new Promise<void>(resolve => this.waiting.push(resolve))
    else this.active++
    try {
      signal.throwIfAborted()
      return await this.request(sid, check, signal)
    } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.active--
    }
  }

  private async request(sid: string, check: (s: State) => boolean, signal: AbortSignal) {
    const { repo, steam, now } = this.monitor.deps
    const includeFree = await repo.write(s => {
      signal.throwIfAborted()
      const c = this.monitor.settings(s)
      if (!check(s) || !c.steam_api_key) throw new UserError('绑定或配置不可用。')
      const date = calendar(c.timeZone)(now()).dayKey()
      const used = s.budget[date] || 0
      if (used >= c.owned_games_daily_budget || s.budget.until > now() || s.budget['until:' + sid] > now()) {
        throw new UserError('游戏库暂缓查询，稍后再试。')
      }
      s.budget[date] = used + 1
      for (const k of Object.keys(s.budget)) if (/^\d{4}-/.test(k) && k < date) delete s.budget[k]
      return c.owned_games_include_free
    })
    signal.throwIfAborted()
    try {
      const games = await steam.owned(sid, includeFree, signal)
      signal.throwIfAborted()
      const unique = new Map(games.map(g => [g.appid, g]))
      if (unique.size !== games.length) throw new SteamError('unavailable')
      await repo.write(s => {
        signal.throwIfAborted()
        delete s.budget['fail:' + sid]
        delete s.budget['until:' + sid]
        if (!(s.budget.until > now())) delete s.budget.streak
      })
      return games
    } catch (err) {
      signal.throwIfAborted()
      await repo.write(s => {
        signal.throwIfAborted()
        if (err instanceof SteamError && err.code === 'limited') {
          s.budget.streak = (s.budget.streak || 0) + 1
          s.budget.until = now() + Math.min(3600000, 60000 * 2 ** s.budget.streak)
        } else {
          const count = s.budget['fail:' + sid] = (s.budget['fail:' + sid] || 0) + 1
          s.budget['until:' + sid] = now() + Math.min(21600000, 300000 * 2 ** (count - 1))
        }
      })
      throw err
    }
  }

  async query(user: Requester, args: unknown, cancellation?: AbortSignal): Promise<Result> {
    const options = parseQuery(args)
    if (!options) return { error: '仅支持 query、offset 和 limit，请检查参数。' }
    const { repo } = this.monitor.deps
    const signal = cancellation ? AbortSignal.any([this.monitor.serviceSignal, cancellation]) : this.monitor.serviceSignal
    const key = userKey({ ...user, channelId: '' }, user.userId)
    const sid = repo.read().binding[key]?.sid
    const valid = (s: State) => !!sid && s.binding[key]?.sid === sid && s.binding[key]?.verified !== false && !!s.watch[sid]
    if (signal.aborted || !valid(repo.read())) return { error: '请联系管理员在群里使用 steam addid SteamID @用户 绑定本人账号。' }
    const cache = repo.read().library[sid]
    const stats = cache && { total_owned: cache.ids.length, synced_at: Math.floor(cache.lastOk / 1000) }
    const { query, offset, limit } = options
    if (!query && cache) return { ...stats, recent: cache.recent.slice().reverse(), games: [] }
    if (this.busy.has(sid)) return { error: '游戏库同步中，请稍后再试。' }
    this.busy.add(sid)
    try {
      const games = await this.fetch(sid, valid, signal)
      if (!valid(repo.read()) || signal.aborted) return { error: '查询已取消。' }
      const matches = games.filter(g => g.name.toLowerCase().includes(query))
      return { total_owned: games.length, matched: matches.length, offset, games: matches.slice(offset, offset + limit),
        next_offset: offset + limit < matches.length ? offset + limit : null }
    } catch {
      if (stats && valid(repo.read()) && !signal.aborted) return { ...stats, error: '实时读取失败，仅返回缓存统计。' }
      return { error: '游戏库暂不可用，请检查公开状态或稍后重试。' }
    } finally { this.busy.delete(sid) }
  }

  async sync(announce: boolean, primary?: string) {
    const { repo, now } = this.monitor.deps
    const signal = this.monitor.serviceSignal
    const initial = repo.read()
    const selected = Object.entries(initial.watch).filter(([sid, watch]) =>
      (!primary || watch.primary === primary) && !this.busy.has(sid) &&
      initial.target[watch.primary]?.monitor && initial.target[watch.primary].verified)
    for (const [sid] of selected) this.busy.add(sid)
    const work = selected.slice()
    let ok = 0, failed = 0
    const worker = async () => {
      while (work.length && !signal.aborted) {
        const [sid, watch] = work.shift()!
        const valid = (s: State) => s.watch[sid]?.version === watch.version &&
          s.target[watch.primary]?.monitor && s.target[watch.primary].verified
        if (!valid(repo.read())) continue
        try {
          const free = this.monitor.settings().owned_games_include_free
          const games = await this.fetch(sid, s => valid(s) && this.monitor.settings(s).owned_games_include_free === free, signal)
          await repo.write(s => {
            if (!valid(s) || signal.aborted) return
            const time = now()
            const c = this.monitor.settings(s)
            if (c.owned_games_include_free !== free) return
            const saved = s.library[sid]
            const old = saved && (saved.includeFree ?? true) === free ? saved : undefined
            const ids = new Set(games.map(g => g.appid))
            const previous = new Set(old?.ids)
            const grace = old?.grace ?? {}
            const recent = saved?.recent ?? []
            for (const id of previous) if (!ids.has(id)) grace[id] = time
            for (const id of Object.keys(grace)) if (time - grace[id] > Math.max(14, 2 * c.owned_games_grace_days) * 86400000) delete grace[id]
            const ignored = new Set(parseAppIds(c.owned_games_ignore_appids)[0])
            const added = old ? games.filter(g => !previous.has(g.appid) && (grace[g.appid] == null || time - grace[g.appid] > c.owned_games_grace_days * 86400000) &&
              !ignored.has(g.appid) && !skipGame(c, g.appid)) : []
            recent.push(...added.map(g => ({ ...g, added: time })))
            s.library[sid] = { includeFree: free, ids: [...ids], baseline: old?.baseline ?? time, lastOk: time, grace, recent: recent.slice(-20) }
            if (!announce || !added.length) return
            const compact = notifyStyle(c.owned_games_notify_style, added.length, c.owned_games_auto_compact_threshold) === 'compact'
            const batches = compact ? pages(added, c.owned_games_compact_page_size, c.owned_games_compact_max_pages) :
              added.map(game => [game])
            const count = batches.reduce((n, group) => n + group.length, 0)
            for (const [i, page] of batches.entries()) {
              const title = ownedText(displayName(s, sid), compact ? added.length + ' 款' : page[0].name, ids.size)
              const body = compact ? [`第 ${i + 1}/${batches.length} 页`, ...page.map(g => '• ' + g.name)] : []
              if (compact && !i && count < added.length) body.push(`另有 ${added.length - count} 款未列出（达到播报页数上限）`)
              const card = compact || i < c.owned_games_max_per_notify
                ? { title, games: page, compact, pageSize: c.owned_games_compact_page_size,
                  ownedCount: ids.size, addedCount: added.length } : undefined
              enqueue(s, JSON.stringify(['owned', sid, time, i]), {
                sid, kind: 'owned', created: time, message: [title, ...body].join('\n'), card,
                appIds: page.map(g => g.appid), page: i + 1, pages: batches.length,
              }, c, c.timeZone)
            }
          })
          if (valid(repo.read()) && !signal.aborted) ok++
        } catch { failed++ }
      }
    }
    try { await Promise.all([worker(), worker()]) }
    finally { for (const [sid] of selected) this.busy.delete(sid) }
    return { ok, failed }
  }
}
