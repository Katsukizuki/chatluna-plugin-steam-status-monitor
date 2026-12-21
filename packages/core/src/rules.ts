import { gameId, online, type Snapshot } from './game'

export const intervals = [1, 3, 5, 10, 20, 30]

export function schedule(now: number, snapshot: Partial<Snapshot>, fixed: number, configured?: number[] | null): [number, string] {
  if (fixed > 0) return [fixed, '固定' + (fixed >= 60 ? Math.floor(fixed / 60) + '分钟' : fixed + '秒') + '轮询']
  const levels = configured?.length === 6 ? configured : intervals
  const age = snapshot.lastlogoff ? (now / 1000 - snapshot.lastlogoff) / 60 : Infinity
  const level = gameId(snapshot.gameid) ? 0 : online(snapshot) || age <= 12 ? 1
    : age <= 180 ? 2 : age <= 1440 ? 3 : age <= 2880 ? 4 : 5
  return [levels[level] * 60, levels[level] + '分钟轮询']
}

export function nextPoll(now: number, seconds: number, levels: number[]) {
  const floor = Math.floor(seconds / 60)
  if (floor >= 1 && levels.slice(1).includes(floor)) {
    return (Math.floor(now / 60_000 / floor) + 1) * floor * 60_000
  }
  return (Math.floor(now / 60_000) + Math.max(1, Math.ceil(seconds / 60))) * 60_000
}

export function parseQuiet(raw: string | number[]): [number, number] | null {
  const values = Array.isArray(raw) ? raw : String(raw).trim().split(/[\s,，、;；]+/)
  if (values.length !== 2 || values.some(x => !/^\d+$/.test(String(x)) || Number(x) > 23)) return null
  const [a, b] = values.map(Number)
  return a === b ? null : [a, b]
}

export function quiet(a: number, b: number, hour: number) {
  return a < b ? a <= hour && hour < b : a > b && (hour >= a || hour < b)
}

export function parseAppIds(raw: string) {
  const valid = new Set<string>(), invalid = new Set<string>()
  for (const token of raw.split(/[\s,，]+/).filter(Boolean)) {
    if (/^\d+$/.test(token) && +token > 0 && +token <= 4294967295) valid.add(String(+token))
    else invalid.add(token)
  }
  return [[...valid], [...invalid]]
}

export function skipGame(config: { game_filter_mode: string, game_filter_ids: string }, id: string) {
  if (!id || !config.game_filter_ids.trim()) return false
  const match = parseAppIds(config.game_filter_ids)[0].includes(id.replace(/^0+(?=\d)/, ''))
  return config.game_filter_mode === '白名单' ? !match : config.game_filter_mode === '黑名单' && match
}

export function presenceChannels(c: { notify_send_image: boolean, notify_send_text: boolean, image_render_style: string, enable_presence_image: boolean }) {
  return [c.notify_send_text, c.notify_send_image && c.image_render_style === 'glass' && c.enable_presence_image]
}

export function rankScopes(targets: (string | null)[], global: boolean) {
  return [...new Set(targets.map(x => x?.trim()).filter(Boolean))].map(id => [id, global ? null : id])
}

export function notifyStyle(style: string, count: number, threshold: number) {
  if (style === 'compact' || style === 'detailed') return style
  return count >= Math.max(1, threshold) ? 'compact' : 'detailed'
}

export function pages<T>(items: T[], size: number, max?: number | null) {
  const chunk = Math.min(20, Math.max(size, 1))
  const result: T[][] = []
  for (let n = 0; n < items.length && (max == null || result.length < Math.max(1, max)); n += chunk) {
    result.push(items.slice(n, n + chunk))
  }
  return result.length ? result : [[]]
}

export function calendar(zone: string) {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
  return (time: number) => {
    const parts = Object.fromEntries(format.formatToParts(time).map(x => [x.type, Number(x.value)]))
    const { year, month, day, hour, minute } = parts
    const date = (offset = 0) => new Date(Date.UTC(year, month - 1, day + offset)).toISOString().slice(0, 10)
    const clock = String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0')
    return { hour, minute, clock, date, dayKey: (offset = 0) => date(offset - (hour < 4 ? 1 : 0)) }
  }
}
