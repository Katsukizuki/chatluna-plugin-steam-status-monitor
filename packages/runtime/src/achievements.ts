import { setTimeout as pause } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { calendar, parseAppIds } from '../../core/src/rules'
import { displayName, targets, type State, type AchievementTask } from '../../core/src/state'
import { enqueue, trimQueue } from './delivery'
import { achievementText } from './format'
import type { Monitor } from './monitor'
import { SteamError, type Achievement } from './steam'

export function purgeGame(s: State, id: string) {
  delete s.achievement_fail[id]
  for (const [key, task] of Object.entries(s.achievement_task)) if (task.gameId === id) delete s.achievement_task[key]
  for (const [key, item] of Object.entries(s.delivery)) {
    if (item.kind === 'achievement' && item.gameId === id) delete s.delivery[key]
  }
  for (const key of Object.keys(s.achievement_seen)) if (key.startsWith(id + ':')) delete s.achievement_seen[key]
}

export function changeSource(s: State, sid: string, group?: string) {
  for (const [id, task] of Object.entries(s.achievement_task)) {
    if (sid !== task.sid) continue
    if (!group) delete s.achievement_task[id]
    else { task.group = group; task.version = randomUUID() }
  }
}

function interested(s: State, sid: string) {
  const source = s.target[s.watch[sid]?.primary]
  return source?.verified && source.monitor && targets(s, sid).some(id => {
    const dest = s.target[id]
    return dest?.verified && dest.monitor && dest.achievement
  })
}

export class Achievements {
  private cooldown = 0
  resetCooldown() { this.cooldown = 0 }
  private verifying?: Promise<number>
  private confirmations = new Map<string, { code: string, until: number, version: string }>()
  constructor(private monitor: Monitor) {}

  track(s: State, sid: string, now: number) {
    const game = s.playing[sid]
    if (!game || !this.monitor.settings(s).enable_achievement_poll || !interested(s, sid) ||
        s.achievement_block[game.gameId] || parseAppIds(game.gameId)[0][0] !== game.gameId) return
    const key = JSON.stringify([sid, game.gameId, game.startedAt])
    s.achievement_task[key] ??= { sid, gameId: game.gameId, title: game.title, group: game.groupId,
      started: game.startedAt, version: randomUUID(), next: now, final: false }
  }

  finish(s: State, key: string, now: number, silent: boolean) {
    const task = s.achievement_task[key]
    if (!task) return
    if (silent || !task.known || !interested(s, task.sid)) { delete s.achievement_task[key]; return }
    task.final = true
    task.version = randomUUID()
    task.next = now + 300000
  }

  private eligible(s: State, t: AchievementTask) {
    if (!this.monitor.settings(s).enable_achievement_poll || s.achievement_block[t.gameId] ||
        s.watch[t.sid]?.primary !== t.group || !interested(s, t.sid)) return false
    const live = s.playing[t.sid]
    return t.final || (live?.startedAt === t.started && live.gameId === t.gameId && this.monitor.observed(t.sid))
  }

  due(now: number) {
    const s = this.monitor.deps.repo.read()
    return now >= this.cooldown && !!this.monitor.deps.config.steam_api_key &&
      Object.values(s.achievement_task).some(t => t.next <= now && this.eligible(s, t))
  }

  async poll() {
    const { steam, repo, now } = this.monitor.deps
    const signal = this.monitor.serviceSignal
    if (!steam.achievements || !this.due(now())) return
    const jobs = Object.entries(repo.read().achievement_task).filter(([, t]) => t.next <= now())
    const worker = async () => {
      while (jobs.length && !signal.aborted && now() >= this.cooldown) {
        const [key, task] = jobs.shift()!
        const { sid, gameId } = task
        if (!this.eligible(repo.read(), task) || repo.read().achievement_task[key]?.version !== task.version) continue
        let result: Achievement[] | undefined
        let error: SteamError['code'] = 'unavailable'
        try { result = await steam.achievements!(sid, gameId, signal) }
        catch (e) { if (e instanceof SteamError) error = e.code }
        if (signal.aborted) return
        await repo.write(s => {
          const current = s.achievement_task[key]
          if (signal.aborted || current?.version !== task.version || !this.eligible(s, current)) return
          const time = now(), c = this.monitor.settings(s)
          if (current.final) delete s.achievement_task[key]
          else current.next = time + 1200000
          if (!result) {
            if (error === 'limited' || error === 'auth') {
              this.cooldown = time + 300000
              return
            }
            const date = calendar(c.timeZone)(time).date()
            const old = s.achievement_fail[gameId]
            const count = old?.date === date ? old.count + 1 : 1
            s.achievement_fail[gameId] = { count, date }
            if (error === 'no_stats' || count >= 10) {
              s.achievement_block[gameId] = { name: current.title, addedAt: time, source: 'auto',
                reason: error === 'no_stats' ? 'no_stats' : 'fetch_failed_10x', checked: true }
              purgeGame(s, gameId)
            }
            return
          }
          const previous = current.known
          current.known = [...new Set([...(previous || []), ...result.map(a => a.id)])]
          if (!previous) return
          const known = new Set(previous)
          const latest = s.playing[sid]
          const added: Achievement[] = []
          for (const achievement of result) {
            if (known.has(achievement.id)) continue
            known.add(achievement.id)
            if (current.final && latest?.gameId === gameId && latest.startedAt > current.started &&
              achievement.at && achievement.at >= latest.startedAt) continue
            const event = gameId + ':' + JSON.stringify([sid, achievement.id, achievement.at])
            if (s.achievement_seen[event] !== undefined) continue
            s.achievement_seen[event] = time
            added.push(achievement)
          }
          if (!added.length) return
          const lines = added.slice(0, c.max_achievement_notifications).map(x => '• ' + x.name)
          enqueue(s, JSON.stringify(['achievement', key, added.map(x => x.id)]), {
            sid, gameId, kind: 'achievement', created: time,
            card: { kind: 'achievement', title: current.title, games: [{ appid: gameId, name: current.title }], lines,
              achievements: added.slice(0, c.max_achievement_notifications), addedCount: added.length, unlocked: result.length },
            message: achievementText(displayName(s, sid), current.title, lines),
          }, c, c.timeZone)
          trimQueue(s, time)
        })
      }
    }
    await Promise.all([worker(), worker()])
  }

  verifyLegacy() {
    return this.verifying ??= this.verifyEntries().finally(() => { this.verifying = undefined })
  }

  private async verifyEntries() {
    const { repo, steam } = this.monitor.deps
    const signal = this.monitor.serviceSignal
    if (!steam.globalStats) return 0
    let removed = 0, attempts = 0
    for (const [id, entry] of Object.entries(repo.read().achievement_block)) {
      if (entry.source === 'manual' || entry.checked || signal.aborted) continue
      if (attempts++ > 0) await pause(300, undefined, { signal })
      let available: boolean
      try { available = await steam.globalStats(id, signal) }
      catch { continue }
      await repo.write(s => {
        const row = s.achievement_block[id]
        if (signal.aborted || !row || row.checked || row.source === 'manual' || row.addedAt !== entry.addedAt) return
        if (available) { delete s.achievement_block[id]; purgeGame(s, id); removed++ }
        else row.checked = true
      })
    }
    return removed
  }

  async manage(identity: string, input: string, nameOf: (app: string) => Promise<string>) {
    const { repo, now } = this.monitor.deps
    const [action = '', ...rest] = input.trim().split(/\s+/)
    const rows = Object.entries(repo.read().achievement_block)
    if (!action || action === 'list') {
      const page = Math.max(1, Number(rest.find(v => /^\d+$/.test(v))) || 1)
      const lines = rows.slice((page - 1) * 20, page * 20).map(([id, b]) =>
        id + ' · ' + (b.name || '未知游戏') + ' · ' + b.reason + ' / ' + b.source)
      return ['成就黑名单 ' + rows.length + ' 款 · 第 ' + page + ' 页', ...lines].join('\n')
    }
    if (action === 'verify') return '已移除 ' + await this.verifyLegacy() + ' 个已确认支持成就的历史条目。'
    if (action === 'names') {
      const signal = this.monitor.serviceSignal
      let count = 0
      for (const [id, row] of rows.filter(([, b]) => !b.name).slice(0, 20)) {
        if (signal.aborted) break
        const name = await nameOf(id).catch(() => '')
        if (name) await repo.write(s => {
          const old = s.achievement_block[id]
          if (!signal.aborted && old && !old.name && old.addedAt === row.addedAt) { old.name = name; count++ }
        })
      }
      return '已补全 ' + count + ' 个名称。'
    }
    const all = action === 'del' && rest[0] === 'all'
    const [ids, bad] = parseAppIds(rest.join(' '))
    if (!all && (!['del', 'add'].includes(action) || bad.length || !ids.length))
      return '用法：achievement_blacklist list text [页] / names / verify / add <ID> / del <ID或all>'
    return repo.write(s => {
      if (all) {
        const version = JSON.stringify(s.achievement_block)
        const pending = this.confirmations.get(identity)
        if (!pending || pending.version !== version || pending.code !== rest[1] || pending.until <= now()) {
          const code = randomUUID().slice(0, 8)
          this.confirmations.set(identity, { code, until: now() + 60000, version })
          return '将清除 ' + Object.keys(s.achievement_block).length + ' 项，60 秒内确认 steam achievement_blacklist del all ' + code
        }
        this.confirmations.delete(identity)
      }
      let changed = 0
      for (const id of all ? Object.keys(s.achievement_block) : ids) {
        if (action === 'add') {
          s.achievement_block[id] = { name: s.achievement_block[id]?.name || '', source: 'manual', reason: 'manual', addedAt: now() }
        } else {
          if (!s.achievement_block[id]) continue
          delete s.achievement_block[id]
        }
        purgeGame(s, id)
        changed++
      }
      return '成就黑名单已更新 ' + changed + ' 项。'
    })
  }
}
