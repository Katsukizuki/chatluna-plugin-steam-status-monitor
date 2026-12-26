import type { Playing, Presence, Snapshot } from './game'
import type { Settings } from './config'

export interface Route {
  platform: string
  selfId: string
  channelId: string
  guildId?: string
}

export interface Actor extends Route {
  userId: string
  senderName?: string
  senderAvatar?: string
  direct: boolean
  admin: boolean
  mentions: string[]
}

export interface Target extends Route {
  groupName?: string
  monitor: boolean
  achievement: boolean
  verified: boolean
  createdAt: number
}

export interface Watch {
  primary: string
  version: string
  next: number
  snapshot?: Snapshot
}

export type CardGame = { appid: string, name: string, minutes?: number }
export interface PlayerRow {
  sid: string
  name: string
  avatar?: string
  status?: string
  lastSeen?: string
  meta?: string
  minutes?: number
  games: CardGame[]
}

export interface Card {
  player?: string
  senderAvatar?: string
  senderQQ?: string
  players?: PlayerRow[]
  clock?: string
  minutes?: number
  onlineCount?: number
  playtimeHours?: number
  ownedCount?: number
  addedCount?: number
  compact?: boolean
  pageSize?: number
  prices?: { region: string, current?: string, regular?: string, discount?: string,
    storeLow?: string, storeLowDiscount?: string, other?: string, otherDiscount?: string, shop?: string,
    low?: string, fallback?: boolean,
    cny?: { currentCents: number, regularCents?: number, converted: boolean } }[]
  page?: number
  pages?: number
  achievements?: { id: string, name: string, description?: string, icon?: string, percent?: number }[]
  unlocked?: number
  total?: number
  blocks?: (Block & { appid: string, date: string })[]
  details?: {
    description?: string, release?: string, developer?: string, publisher?: string,
    tags?: string[], englishName?: string, reviews?: string[], header?: string
  }
  kind?: Exclude<Delivery['kind'], 'fluctuation'> | 'list' | 'blacklist' | 'price' | 'store' | 'avatar'
  title: string
  games: CardGame[]
  sid?: string
  avatar?: string
  frame?: string
  theme?: string
  plain?: boolean
  lines?: string[]
  note?: string
  day?: string
}

export interface Delivery {
  target: string
  sid?: string
  kind: 'start' | 'end' | 'online' | 'offline' | 'fluctuation' | 'rank' | 'owned' | 'achievement'
  gameId?: string
  created: number
  at: number
  attempts: number
  message: string
  status: 'queued' | 'sending' | 'uncertain' | 'frozen'
  page?: number
  pages?: number
  appIds?: string[]
  card?: Card
  alsoOnline?: string
  globalRank?: boolean
  rankDay?: string
  claimId?: string
}

export interface Library {
  includeFree?: boolean
  baseline: number
  lastOk: number
  ids: string[]
  grace: Record<string, number>
  recent: { appid: string, name: string, added: number }[]
}

export interface Block {
  name: string
  addedAt: number
  reason: 'no_stats' | 'fetch_failed_10x' | 'legacy' | 'manual'
  source: 'auto' | 'manual' | 'legacy'
  checked?: boolean
}

export interface AchievementTask {
  sid: string
  gameId: string
  group: string
  title: string
  version: string
  started: number
  next: number
  final: boolean
  known?: string[]
}

export interface QQSettings {
  qq_official_enabled: boolean
  qq_official_appid: string
  qq_official_callback_url: string
  qq_official_message_format: 'plain' | 'markdown'
  qq_menu_enabled: boolean
  qq_menu_scope: 'group' | 'c2c'
  qq_menu_group_openids: string[]
  qq_menu_commands: { command: string, description: string }[]
}
export interface Panel {
  app: string, scope: 'group' | 'c2c', qq_menu_panel_id: string, targets: string[]
}

export interface State {
  metrics: Record<string, number>
  achievement_task: Record<string, AchievementTask>
  achievement_fail: Record<string, { date: string, count: number }>
  achievement_seen: Record<string, number>
  migration: { batch?: string, frozen?: boolean, capturedAt?: number }
  review: Record<string, Playing & { title: string }>
  achievement_block: Record<string, Block>
  legacy: Record<string, { recent?: unknown[], lastQuit?: unknown }>
  target: Record<string, Target>
  watch: Record<string, Watch>
  link: Record<string, string[]>
  binding: Record<string, { sid: string, nickname: string, verified?: boolean }>
  remark: Record<string, string>
  playing: Record<string, Playing & { title: string }>
  presence: Record<string, Presence>
  history: Record<string, { sid: string, gameId: string, title: string, group: string, legacyId?: string, date: string, start: number, end: number, minutes: number }>
  daily: Record<string, { date: string, sid: string, gameId: string, title: string, minutes: number }>
  rank_target: Record<string, boolean>
  rank_run: Record<string, string>
  delivery: Record<string, Delivery>
  library: Record<string, Library>
  import: Record<string, boolean>
  budget: Record<string, number>
  checkpoint: Record<string, number>
  settings: { commandRules?: Record<string, "admin" | "disabled">, overrides?: Partial<Settings>, native?: Settings, approvedGroups?: string[], globalRank?: boolean, qq?: QQSettings, panel?: Panel, qqPending?: boolean }
}

export function emptyState(): State {
  return {
    metrics: {}, achievement_task: {}, achievement_fail: {}, achievement_seen: {},
    migration: {}, review: {}, achievement_block: {}, legacy: {}, target: {}, watch: {}, link: {}, binding: {}, remark: {}, playing: {}, presence: {}, history: {},
    daily: {}, rank_target: {}, rank_run: {}, delivery: {}, library: {}, import: {}, budget: {}, checkpoint: {}, settings: {},
  }
}

export function route({ platform, selfId, channelId, guildId }: Route): Route {
  return { platform, selfId, channelId, guildId }
}

export function targetKey(r: Route) {
  return JSON.stringify([r.platform, r.selfId, r.guildId || '', r.channelId])
}

export function isPlatformAccount(value: string) {
  return value !== '-' && /^[\w.-]{1,128}$/.test(value)
}

export function userKey(r: Route, user: string) {
  return JSON.stringify([r.platform, r.selfId, user])
}

export function targets(s: State, sid: string) {
  const primary = s.watch[sid]?.primary
  return primary ? [primary, ...(s.link[sid] || [])] : []
}

// A shared player is polled once while any verified destination is enabled.
export function monitored(s: State, sid: string) {
  return !!s.target[s.watch[sid]?.primary]?.verified && targets(s, sid).some(key =>
    s.target[key]?.verified && s.target[key].monitor)
}

export function members(s: State, group?: string) {
  return Object.keys(s.watch).filter(id => !group || targets(s, id).includes(group))
}

export function displayName(s: State, sid: string) {
  const bind = Object.values(s.binding).find(b => b.sid === sid && b.verified !== false && b.nickname && b.nickname !== '*')
  return s.remark[sid] || bind?.nickname || s.watch[sid]?.snapshot?.name || sid
}

export function rankPlayers(s: State, dates: string[], group?: string) {
  const allowed = new Set(members(s, group)), period = new Set(dates)
  const totals = new Map<string, { minutes: number, games: Map<string, CardGame> }>()
  for (const row of Object.values(s.daily)) {
    if (!allowed.has(row.sid) || !period.has(row.date) || !(row.minutes > 0)) continue
    const total = totals.get(row.sid) || { minutes: 0, games: new Map<string, CardGame>() }
    total.minutes += row.minutes
    const previous = total.games.get(row.gameId)
    total.games.set(row.gameId, { appid: row.gameId, name: row.title, minutes: (previous?.minutes || 0) + row.minutes })
    totals.set(row.sid, total)
  }
  return [...totals].sort((a, b) => b[1].minutes - a[1].minutes).map(([sid, total]) => ({
    sid, name: displayName(s, sid), avatar: s.watch[sid]?.snapshot?.avatar, minutes: total.minutes,
    games: [...total.games.values()].sort((a, b) => b.minutes! - a.minutes!),
  }))
}

export function rankLines(players: PlayerRow[]) {
  return players.map((p, i) => (i + 1) + '. ' + p.name + ' · ' + p.minutes + ' 分钟')
}

export function ranking(s: State, dates: string[], group?: string) {
  return rankLines(rankPlayers(s, dates, group))
}

export function rankCard(players: PlayerRow[], title: string, day?: string): Card {
  return { kind: 'rank', title, day, games: [], total: players.length,
    players: players.slice(0, 25).map(p => ({ ...p, games: p.games.length > 15
      ? [...p.games.slice(0, 15), { appid: '', name: '其他（' + (p.games.length - 15) + ' 款）', minutes: p.games.slice(15).reduce((sum, g) => sum + (g.minutes || 0), 0) }]
      : p.games })) }
}
