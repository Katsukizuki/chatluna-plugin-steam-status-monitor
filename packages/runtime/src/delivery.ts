import { randomUUID } from 'node:crypto'
import { parseAppIds, parseQuiet, quiet, skipGame, calendar } from '../../core/src/rules'
import { displayName, targets, type Card, type State, type Delivery, type Route } from '../../core/src/state'
import { caption } from './format'
import { permits, count, type Policy as Settings } from './rollout'
import type { Repository } from './repository'
import { dailyRank, rankScope } from './ranking'

export interface Messenger {
  enrich?(card: Card, full: boolean): Promise<Card>
  render?(card: Card, limit: number, signal: AbortSignal): Promise<string>
  // Adapters that await verification must check again immediately before sending.
  send(target: Route, text: string, signal: AbortSignal, image?: string,
    finalize?: () => { text: string, image?: string } | undefined): Promise<'sent' | 'retry' | 'uncertain' | 'skipped'>
}

function imageEnabled(item: Delivery, c: Settings) {
  return c.notify_send_image && !!item.card && (!['online', 'offline'].includes(item.kind) ||
    (c.image_render_style === 'glass' && c.enable_presence_image))
}

function allowed(s: State, item: Delivery, c: Settings, now: number, zone: string) {
  const t = s.target[item.target]
  const window = parseQuiet(c.notify_quiet_hours)
  if (!t?.verified || (!c.notify_send_text && !imageEnabled(item, c)) || (window && quiet(...window, calendar(zone)(now).hour))) return false
  if (item.kind === 'rank') return (c.deliveryMode !== 'pilot' || t.monitor) && s.rank_target[item.target] === true &&
    !!item.globalRank === !!s.settings.globalRank
  if (!t.monitor || !item.sid || !targets(s, item.sid).includes(item.target)) return false
  const source = s.target[s.watch[item.sid]?.primary]
  if (!source?.verified || !source.monitor) return false
  if (item.kind === 'owned' && item.appIds?.length) {
    const ignored = new Set(parseAppIds(c.owned_games_ignore_appids)[0])
    if (item.appIds.some(id => ignored.has(id) || skipGame(c, id))) return false
  }
  if (item.gameId && skipGame(c, item.gameId)) return false
  return {
    start: c.enable_game_start_notify, end: c.enable_game_end_notify,
    online: c.enable_user_online_notify, offline: c.enable_user_offline_notify,
    achievement: c.enable_achievement_poll && t.achievement && !s.achievement_block[item.gameId || ''], fluctuation: c.enable_network_fluctuation_notify, owned: c.enable_owned_games_notify,
  }[item.kind]
}

export function enqueue(s: State, event: string, data: Omit<Delivery, 'target' | 'attempts' | 'status' | 'at'>,
  c: Settings, zone: string, destination?: string, pairWith?: string) {
  if (!data.card && data.kind !== 'fluctuation' && data.kind !== 'owned') {
    const [title, ...lines] = data.message.split('\n')
    data.card = { kind: data.kind, title, lines, games: [] }
  }
  if (data.card) {
    const snapshot = data.sid ? s.watch[data.sid]?.snapshot : undefined
    const local = calendar(zone)(data.created)
    data.card = { kind: data.kind === 'fluctuation' ? undefined : data.kind, ...data.card,
      sid: data.sid, player: data.sid ? displayName(s, data.sid) : undefined,
      avatar: snapshot?.avatar, day: data.card.day || local.date(), clock: data.card.clock || local.clock,
      page: data.page, pages: data.pages }
    if (data.kind === 'achievement' && data.gameId && data.sid) {
      if (!data.card.games.length) data.card.games = [{ appid: data.gameId, name: data.card.title.match(/《(.+)》/)?.[1] || data.gameId }]
      data.card.title = displayName(s, data.sid) + ' 解锁成就'
    }
  }
  let queued = false
  for (const target of destination ? [destination] : targets(s, data.sid!)) {
    const id = JSON.stringify([event, target])
    const item: Delivery = { ...data, target, attempts: 0, status: 'queued', at: data.created }
    if (item.kind === 'rank') item.globalRank = !!s.settings.globalRank
    if (s.delivery[id] || !allowed(s, item, c, item.created, zone)) continue
    if (!permits(s, c, target, item.kind === 'rank')) { count(s, 'suppressed'); continue }
    const pair = pairWith && s.delivery[JSON.stringify([pairWith, target])]
    if (pair && pair.kind === 'start' && pair.sid === data.sid && pair.created === data.created) {
      pair.alsoOnline = item.message
    } else s.delivery[id] = item
    queued = true
  }
  return queued
}

export function trimQueue(s: State, now: number) {
  const counts = new Map<string, number>()
  let total = 0
  const entries = Object.entries(s.delivery).reverse().sort((a, b) => b[1].created - a[1].created)
  for (const [id, item] of entries) {
    if (item.kind === 'owned' || item.status !== 'queued') continue
    const n = counts.get(item.target) || 0
    if (now - item.created >= 1_800_000 || n >= 100 || total >= 1000) {
      count(s, now - item.created >= 1_800_000 ? 'expired' : 'overflow')
      delete s.delivery[id]
    }
    else { counts.set(item.target, n + 1); total++ }
  }
}

function onlineFallback(item: Delivery): Delivery | undefined {
  if (item.kind !== 'start' || !item.alsoOnline) return
  return { ...item, kind: 'online', gameId: undefined, alsoOnline: undefined, message: item.alsoOnline,
    card: { kind: 'online', title: item.alsoOnline, games: [], sid: item.sid, player: item.card?.player,
      day: item.card?.day, clock: item.card?.clock, avatar: item.card?.avatar } }
}

export async function deliver(repo: Repository, messenger: Messenger, config: () => Settings, zone: string,
  clock: () => number, signal: AbortSignal) {
  const groups = new Map<string, string[]>()
  for (const [id, item] of Object.entries(repo.read().delivery).sort((a, b) => a[1].created - b[1].created || (a[1].page || 0) - (b[1].page || 0))) {
    if (item.status !== 'queued' || (item.kind === 'owned' && !config().enable_owned_games_notify)) continue
    if (!groups.has(item.target)) groups.set(item.target, [])
    groups.get(item.target)!.push(id)
  }
  const work = [...groups.values()]
  async function worker() {
    while (work.length) {
      for (const id of work.shift()!) {
        if (signal.aborted) return
        const item = repo.read().delivery[id]
        if (!item) continue
        if (item.at > clock()) break
        const claimId = randomUUID()
        const claim = await repo.write(s => {
          const current = s.delivery[id]
          if (current?.status !== 'queued') return
          if (current.kind === 'owned' && !config().enable_owned_games_notify) return
          if (!permits(s, config(), current.target, current.kind === 'rank')) {
            count(s, 'suppressed')
            if (current.kind === 'owned') current.status = 'frozen'
            else delete s.delivery[id]
            return
          }
          if (current.kind !== 'owned' && clock() - current.created >= 1_800_000) {
            count(s,'expired')
            delete s.delivery[id]
            return
          }
          const chosen = allowed(s,current,config(),clock(),zone) ? current : onlineFallback(current)
          if (!chosen || !allowed(s,chosen,config(),clock(),zone)) {
            delete s.delivery[id]
            return
          }
          let scope: string | undefined
          if (current.kind === 'rank') {
            // Pre-fix queues only stored the creation time and a rendered-day label.
            const day = current.rankDay ?? calendar(zone)(current.created).dayKey(-1)
            const rank = dailyRank(s, current.target, day)
            if (!rank) {
              delete s.delivery[id]
              return
            }
            rank.card.clock = current.card?.clock
            Object.assign(current, rank)
            scope = rankScope(s, current.target, !!current.globalRank)
          }
          current.status = 'sending'
          current.claimId = claimId
          return { chosen, scope }
        })
        if (!claim || signal.aborted) continue
        const { chosen: claimed, scope } = claim
        const ownsClaim = (d?: Delivery) => d?.status === 'sending' && d.claimId === claimId
        let failedRender = false
        async function prepare(item: Delivery) {
          const c = config()
          if (!allowed(repo.read(), item, c, clock(), zone)) return
          const withImage = imageEnabled(item, c)
          // Resolve the store title once for both the notification and the card.
          const card = item.card && messenger.enrich
            ? await messenger.enrich(item.card, withImage).catch(() => item.card) : item.card
          if (signal.aborted) return
          const render = withImage && card
          const image = render && messenger.render ?
            await messenger.render(render, c.owned_games_compact_cover_concurrency, signal).catch(() => undefined) : undefined
          if (render && !image) failedRender = true
          if (signal.aborted || !allowed(repo.read(),item,config(),clock(),zone)) return
          const sendImage = imageEnabled(item, config()) && config().image_render_style === c.image_render_style ? image : undefined
          const text = config().notify_send_text ? (card && caption(card, !!sendImage)) ?? item.message : ''
          if (text || sendImage) return { text, sendImage, item, card, style: c.image_render_style }
        }
        let payload = await prepare(claimed)
        const fallback = onlineFallback(claimed)
        if (!payload && fallback && !signal.aborted) payload = await prepare(fallback)
        if (signal.aborted) return
        let status: 'sent' | 'retry' | 'uncertain' | 'skipped' = 'skipped'
        const canSend = () => {
          const state = repo.read(), c = config()
          return !signal.aborted && ownsClaim(state.delivery[id]) && !!payload &&
            allowed(state, payload.item, c, clock(), zone) && permits(state, c, claimed.target, claimed.kind === 'rank') &&
            (scope === undefined || scope === rankScope(state, claimed.target, !!claimed.globalRank))
        }
        // Call again after any asynchronous adapter verification. Never
        // reuse a caption that assumes an image when only text is allowed.
        const finalize = () => {
          if (!payload || !canSend()) return
          const c = config()
          const image = imageEnabled(payload.item,c) && payload.style === c.image_render_style ? payload.sendImage : undefined
          const text = c.notify_send_text ? (payload.card && caption(payload.card, !!image)) ?? payload.item.message : ''
          if (text || image) return {text, image}
        }
        if (payload && canSend()) {
          const { text, sendImage } = payload
          const timeout = AbortSignal.any([signal, AbortSignal.timeout(20_000)])
          try {
            status = await Promise.race([
              messenger.send(repo.read().target[claimed.target], text, timeout, sendImage, finalize),
              new Promise<'uncertain'>(resolve => timeout.addEventListener('abort', () => resolve('uncertain'), { once: true })),
            ])
          } catch { status = 'uncertain' }
        }
        await repo.write(s => {
          const current = s.delivery[id]
          if (!ownsClaim(current)) return
          delete current.claimId
          if (failedRender) count(s, 'renderFailed')
          if (status === 'sent') count(s, 'confirmed')
          if (status === 'uncertain') count(s, 'uncertain')
          if (status === 'sent' || status === 'skipped') delete s.delivery[id]
          else if (status === 'uncertain') current.status = 'uncertain'
          else {
            current.status = 'queued'
            current.at = clock() + Math.min(300_000, 30_000 * 2 ** current.attempts++)
            if (current.kind === 'owned' && current.attempts > 5) {
              count(s, 'retryExhausted')
              delete s.delivery[id]
            }
          }
        })
        if (status === 'retry' || status === 'uncertain') break
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, work.length) }, worker))
}
