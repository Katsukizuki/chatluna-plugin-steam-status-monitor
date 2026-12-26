import { Achievements } from './achievements'
import { migrate } from '../../importer/src/snapshot'
import { LibraryService } from './library'
import { gameId, observe, minutes, online, updatePresence, expirePresence, type Snapshot } from '../../core/src/game'
import { calendar, nextPoll, schedule } from '../../core/src/rules'
import type { Config } from '../../core/src/config'
import { displayName, isPlatformAccount, monitored, targets, userKey, type State, type Watch, type Route } from '../../core/src/state'
import { dailyRank } from './ranking'
import { enqueue, trimQueue, deliver, type Messenger } from './delivery'
import { gameText, presenceText } from './format'
import { SteamError, type SteamClient } from './steam'
import type { Repository } from './repository'

export interface Dependencies {
  groupDirectory?: {
    bot: Pick<Route, 'platform' | 'selfId'>
    verify(route: Route, signal: AbortSignal): Promise<{ groupName?: string } | undefined>
  }
  confirmBySnapshot?: boolean
  qq?: import('./qq').QQMenu
  log?: (message: string) => void
  media?: import('./cards').Cards
  repo: Repository
  steam: SteamClient
  messenger: Messenger
  now: () => number
  config: Config
  warn: (message: string) => void
}

export class Monitor {
  private readonly controller = new AbortController()
  readonly signal = this.controller.signal
  private service = new AbortController()
  private requests = AbortSignal.any([this.signal, this.service.signal])
  get serviceSignal() { return this.requests }

  // Rotate only in the post-commit callback. Even a change back to the same
  // endpoint cannot revive requests belonging to a previous configuration.
  rotateSteam() {
    const old = this.service
    this.service = new AbortController()
    this.requests = AbortSignal.any([this.signal, this.service.signal])
    this.known.clear()
    this.deferPoll = 0
    this.achievements.resetCooldown()
    old.abort()
  }

  private readonly known = new Map<string, { version: string, online?: boolean }>()
  private readonly jobs = new Map<string, Promise<void>>()
  private timer?: ReturnType<typeof setInterval>
  private minute = -1
  readonly achievements = new Achievements(this)
  readonly library = new LibraryService(this)
  private nextSync = 0
  private lastInterval = 0
  private deferPoll = 0
  private readonly local
  private readonly boot: number

  constructor(readonly deps: Dependencies) {
    this.local = calendar(deps.config.timeZone)
    this.boot = deps.now()
    this.lastInterval = deps.config.owned_games_poll_interval
    this.nextSync = this.boot + 60_000
  }

  observed(sid: string) {
    const version = this.deps.repo.read().watch[sid]?.version
    return !!version && this.known.get(sid)?.version === version
  }

  settings(s = this.deps.repo.read()) {
    const c = { ...this.deps.config, ...s.settings.overrides }
    if (this.deps.groupDirectory && s.settings.approvedGroups) c.pilotTargets = s.settings.approvedGroups
    return c
  }

  paused = false

  async init() {
    const { repo } = this.deps
    await repo.load()
    this.paused = !await migrate(repo, this.deps.config, this.deps.now())
    if (this.paused) return
    await repo.write(s => {
      // Older admin forms saved inactive bindings. Snapshot imports also use
      // this flag, but must stay isolated until saved by the destination admin.
      if (!s.migration.batch && !Object.keys(s.import).length) {
        for (const [key, binding] of Object.entries(s.binding)) {
          if (binding.verified !== false) continue
          let parts: unknown
          try { parts = JSON.parse(key) } catch { continue }
          if (!Array.isArray(parts)) continue
          const account = parts[2]
          if (typeof account !== 'string' || !isPlatformAccount(account)) continue
          if (targets(s, binding.sid).some(k => s.target[k]?.verified && userKey(s.target[k], account) === key))
            binding.verified = true
        }
      }
      for (const item of Object.values(s.delivery)) {
        if (item.status === 'sending') {
          item.status = 'uncertain'
          delete item.claimId
        }
      }
      trimQueue(s, this.deps.now())
    })
  }

  start(afterLibrarySync = false) {
    if (afterLibrarySync) this.nextSync = this.deps.now() + this.settings().owned_games_poll_interval * 1000
    if (this.paused || this.timer || this.signal.aborted) return
    this.timer = setInterval(() => this.tick(), 1000)
    this.timer.unref()
  }

  private run(name: string, action: () => Promise<void>) {
    if (this.jobs.has(name) || this.signal.aborted) return
    const job = action().catch(() => {
      if (!this.signal.aborted) this.deps.warn('Steam 任务未完成，检查连接与数据库。任务 ' + name)
    }).finally(() => this.jobs.delete(name))
    this.jobs.set(name, job)
  }

  tick() {
    const now = this.deps.now()
    if (this.paused || this.signal.aborted) return
    const { playing, delivery } = this.deps.repo.read()
    if (!this.deps.confirmBySnapshot && Object.values(playing).some(p => (p.exitDeadline ?? Infinity) <= now)) this.run('deadline', () => this.settleDue())
    if (Object.values(delivery).some(x => x.status === 'queued' && x.at <= now &&
      (x.kind !== 'owned' || this.settings().enable_owned_games_notify))) this.run('send', () => this.flush())
    if (!this.checkedHistory && now - this.boot >= 30000 && this.settings().enable_achievement_poll &&
      this.deps.config.steam_api_key && Object.values(this.deps.repo.read().target).some(t => t.verified && t.monitor)) {
      this.checkedHistory = true
      this.run('verify-legacy', async () => { await this.achievements.verifyLegacy() })
    }
    if (this.achievements.due(now)) this.run('achievement', () => this.achievements.poll())
    const interval = this.settings().owned_games_poll_interval
    if (interval !== this.lastInterval) {
      this.nextSync = Math.min(this.nextSync, now + interval * 1000)
      this.lastInterval = interval
    }
    if (now >= this.nextSync && this.deps.config.steam_api_key && !this.jobs.has('library')) {
      this.nextSync = now + this.settings().owned_games_poll_interval * 1000
      this.run('library', async () => { await this.library.sync(true) })
    }
    if (this.minute !== Math.floor(now / 60_000)) {
      this.minute = Math.floor(now / 60_000)
      this.run('daily', () => this.daily())
      if (now - this.boot >= 10_000) this.run('poll', () => this.poll())
    }
    if (now - this.boot >= 10_000 && !this.initialized) {
      this.initialized = true
      this.run('poll', () => this.poll())
    }
  }
  private initialized = false
  private checkedHistory = false

  async stop() {
    this.controller.abort()
    clearInterval(this.timer)
    await Promise.allSettled(this.jobs.values())
    await this.deps.repo.idle()
    this.known.clear()
  }

  async flush() {
    const { repo, messenger, config, now } = this.deps
    await deliver(repo, messenger, () => this.settings(), config.timeZone, now, this.signal)
  }

  private settle(s: State, sid: string, watch: Watch, snapshot: Snapshot | undefined, timestamp: number, silent: boolean) {
    const now = Math.floor(timestamp / 1000) * 1000
    const c = this.settings(s)
    const old = s.playing[sid]
    const { session, events } = observe(old || null, sid, watch.primary, gameId(snapshot?.gameid), now)
    if (!session || session.state === 'closed') delete s.playing[sid]
    else s.playing[sid] = { ...session, title: snapshot?.gameextrainfo ||
      (old?.gameId === session.gameId && old.title) || 'AppID ' + session.gameId }
    let sentStart: string | undefined
    for (const event of events) {
      const p = event.session
      const kind = event.kind === 'started' ? 'start' : event.kind === 'closed' ? 'end' : 'fluctuation'
      const title = kind === 'end' ? old.title : s.playing[sid].title
      const key = JSON.stringify([sid, p.gameId, p.startedAt])
      if (kind === 'end') this.achievements.finish(s, key, now, silent)
      const duration = minutes(p)
      if (kind === 'end' && duration > 0 && !s.history[key]) {
        const date = this.local(now).dayKey()
        s.history[key] = { sid, gameId: p.gameId, title, group: watch.primary, date,
          start: p.startedAt, end: p.exitedAt!, minutes: Number(duration.toFixed(2)) }
        const dedup = JSON.stringify([sid, p.gameId])
        if (now - (s.checkpoint[dedup] ?? -Infinity) >= 300_000) {
          const daily = JSON.stringify([date, sid, p.gameId])
          s.checkpoint[dedup] = now
          s.daily[daily] = { date, sid, gameId: p.gameId, title,
            minutes: (s.daily[daily]?.minutes || 0) + Math.floor(duration) }
        }
      }
      if (silent) continue
      const name = displayName(s, sid)
      const message = gameText(kind, name, title, duration)
      const queued = enqueue(s, kind + key + (kind === 'fluctuation' ? now : ''),
        { sid, kind, gameId: p.gameId, message, created: now,
          card: kind === 'fluctuation' ? undefined : {
            kind, title: name + (kind === 'start' ? ' 开始游玩' : ' 结束游玩'),
            games: [{ appid: p.gameId, name: title }],
            ...(kind === 'end' && { minutes: duration, clock: this.local(p.exitedAt ?? now).clock }),
            lines: kind === 'end' ? ['本次游玩 ' + Math.floor(duration) + ' 分钟'] : [],
          } }, c, c.timeZone)
      if (kind === 'start' && queued) sentStart = kind + key
    }
    this.achievements.track(s, sid, now)
    return sentStart
  }

  async settleDue() {
    await this.deps.repo.write(s => {
      if (this.signal.aborted) return
      const now = this.deps.now()
      for (const [sid, p] of Object.entries(s.playing)) {
        const w = s.watch[sid]
        if (!w || (p.exitDeadline ?? Infinity) > now) continue
        this.settle(s, sid, w, undefined, now, this.known.get(sid)?.version !== w.version || !monitored(s, sid))
      }
      trimQueue(s, now)
    })
  }

  async poll() {
    const { repo, steam, now, warn } = this.deps
    const signal = this.serviceSignal
    const current = now()
    if (signal.aborted || !this.deps.config.steam_api_key || current < this.deferPoll) return
    const state = repo.read()
    const selected = Object.entries(state.watch).filter(([sid, w]) =>
      monitored(state, sid) &&
      (this.known.get(sid)?.version !== w.version || state.presence[sid]?.pending || w.next <= current ||
        this.deps.confirmBySnapshot && (state.playing[sid]?.exitDeadline ?? Infinity) <= current))
    for (let index = 0; index < selected.length; index += 100) {
      signal.throwIfAborted()
      const batch = selected.slice(index, index + 100)
      const started = now()
      let snapshots: Snapshot[] = []
      try {
        snapshots = await steam.summaries(batch.map(([sid]) => sid), signal)
      } catch (err) {
        if (signal.aborted) return
        const code = err instanceof SteamError ? err.code : 'unavailable'
        warn('Steam 状态获取失败 ' + code)
        if (code === 'limited' || code === 'auth') this.deferPoll = now() + 300_000
      }
      if (signal.aborted) return
      const byId = new Map(snapshots.map(p => [p.steamid, p]))
      const observed = now()
      if (this.settings().detailed_poll_log) this.deps.log?.('Steam 轮询返回 ' + snapshots.length + '/' + batch.length + ' 个状态，耗时 ' + (observed - started) + ' ms')
      const updated = await repo.write(s => {
        const changes = new Map<string, { version: string, online?: boolean }>()
        if (signal.aborted) return changes
        const c = this.settings(s)
        const levels = c.smart_poll_intervals.split(',').map(Number)
        for (const [sid, before] of batch) {
          const watch = s.watch[sid]
          if (watch?.version !== before.version || !monitored(s, sid)) continue
          const presence = s.presence[sid] ??= {}
          expirePresence(presence, observed)
          const snapshot = byId.get(sid)
          if (!snapshot) continue
          const previous = this.known.get(sid)
          const initial = previous?.version !== watch.version
          const status = online(snapshot)
          if (status === null) continue
          const event = updatePresence(presence, initial ? undefined : previous.online, status,
            started, observed, c.enable_user_offline_notify)
          changes.set(sid, { version: watch.version, online: status })
          watch.snapshot = snapshot
          watch.next = nextPoll(observed, schedule(observed, snapshot, c.fixed_poll_interval, levels)[0], levels)
          const startedGame = this.settle(s, sid, watch, snapshot, observed, initial)
          if (event) {
            const minutes = event.since == null ? undefined : (event.at - event.since) / 60000
            const message = presenceText(event.kind, displayName(s, sid), minutes)
            enqueue(s, JSON.stringify([event.kind, sid, event.at]), { sid, kind: event.kind, message, created: observed,
              card: { kind: event.kind, title: message, games: [], clock: this.local(event.at).clock, minutes } },
            c, c.timeZone, undefined, event.kind === 'online' ? startedGame : undefined)
          }
        }
        trimQueue(s, observed)
        return changes
      })
      if (signal.aborted) return
      for (const [sid, value] of updated) this.known.set(sid, value)
      if (this.deferPoll > observed) break
    }
  }

  async daily() {
    const now = this.deps.now()
    const local = this.local(now)
    const c = this.settings()
    const due = local.hour === c.rank_push_hour && local.minute === c.rank_push_minute
    const cleanup = this.cleanupDate !== local.date()
    const cleanupLedger = this.ledgerDay !== local.dayKey()
    if (!due && !cleanup && !cleanupLedger) return
    await this.deps.repo.write(s => {
      if (this.signal.aborted) return
      if (cleanupLedger) {
        // Keep the yearly calendar even after the detailed 90-day sessions expire.
        const oldestDay=local.dayKey(-365)
        for (const [key, row] of Object.entries(s.daily)) if (row.date < oldestDay) delete s.daily[key]
        const oldestDetail = local.dayKey(-89)
        for (const [key, row] of Object.entries(s.history)) if (row.date < oldestDetail) delete s.history[key]
      }
      if (cleanup) {
        for (const [key, time] of Object.entries(s.achievement_seen)) if (now - time > 86400000) delete s.achievement_seen[key]
        for (const [key, row] of Object.entries(s.achievement_fail)) if (row.date !== local.date()) delete s.achievement_fail[key]
        for (const [key, time] of Object.entries(s.checkpoint)) if (now - time > 600_000) delete s.checkpoint[key]
      }
      if (due) {
        const day = local.dayKey(-1)
        for (const key of Object.keys(s.rank_target)) {
          if (s.rank_run[key] === day) continue
          s.rank_run[key] = day
          const rank = dailyRank(s, key, day)
          if (rank) enqueue(s, 'daily:' + day, { kind: 'rank', created: now, ...rank }, c, c.timeZone, key)
        }
      }
      trimQueue(s, now)
    })
    this.cleanupDate = local.date()
    this.ledgerDay = local.dayKey()
  }
  private cleanupDate?: string
  private ledgerDay?: string
}
