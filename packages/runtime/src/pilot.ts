import { configure } from '../../core/src/config'
import { targetKey, type Route } from '../../core/src/state'
import { mount, type ChatSession } from './host'
import type { Model, Db } from './repository'

export interface PilotOptions { instanceId: string, route: Route, onReply?: (count: number) => void }
type Next = () => Promise<unknown>
export interface PilotContext {
  model: Model
  database: Db
  middleware(fn: (session: ChatSession, next: Next) => Promise<unknown>, prepend: boolean): unknown
}

// Whitelist whole commands, not prefixes. This deliberately does not register
// global commands, price-selection middleware, UI actions or model tools.
export function matchesGroup(session: ChatSession, target: Route) {
  if (!session.messageId || !session.userId || session.isDirect !== false ||
      session.userId === target.selfId || session.platform !== target.platform ||
      session.selfId !== target.selfId || session.bot?.platform !== target.platform ||
      session.bot.selfId !== target.selfId || session.channelId !== target.channelId ||
      (session.guildId || '') !== (target.guildId || '')) return false
  return true
}

export function pilotCommand(session: ChatSession, target: Route) {
  if (!matchesGroup(session,target)) return
  const elements = session.elements
  let text = session.content || ''
  if (elements?.length) {
    const start = elements[0].type === 'at' && String(elements[0].attrs.id) === target.selfId ? 1 : 0
    if (elements.slice(start).some(e => e.type !== 'text')) return
    text = elements.slice(start).map(e => e.attrs.content).join('')
  }
  return /^\/?steam[ \t]+(help|config|list|rank)$/i.exec(text.trim())?.[1].toLowerCase()
}

export function createPilot(ctx: PilotContext, options: PilotOptions, bots: Parameters<typeof mount>[3],
  warn: (msg: string) => void, dir: string, koishi: boolean) {
  const route = Object.freeze({ ...options.route })
  const { instanceId } = options
  if (!instanceId || !route.guildId || !route.channelId || !route.selfId || !route.platform) throw Error('Incomplete pilot route')
  const config = configure({ instanceId, deliveryMode:'observe', pilotTargets:[targetKey(route)],
    font_download_enabled:false, enable_achievement_poll:false, notify_send_text:false, notify_send_image:false,
    enable_owned_games_notify:false, migrationMode:'none' })
  const runtime = mount(config, ctx.model, ctx.database, bots, warn, undefined, dir, undefined, 'readOnly')
  const usable = runtime.status().then(s => s.ready && !s.paused && !s.keyConfigured && !s.delivery.open &&
    s.delivery.mode==='observe' && !s.targets && !s.players && !s.pending && !s.uncertain).catch(() => false)
  const recent = new Map<string,number>()
  let accepted = 0
  ctx.middleware(async (session,next) => {
    const name = pilotCommand(session,route)
    if (!name || runtime.monitor.signal.aborted || !await usable) return next()
    const now = Date.now()
    for (const [key, deadline] of recent) if (deadline <= now) recent.delete(key)
    const key = JSON.stringify([session.userId,session.messageId])
    if (recent.has(key) || recent.size >= 256) return
    recent.set(key,now+120_000)
    const result = await runtime.invoke(session,name,'',koishi)
    if (!result || runtime.monitor.signal.aborted || pilotCommand(session,route)!==name) return
    accepted++
    options.onReply?.(accepted)
    if (name==='help' && result.startsWith('Steam 状态监控')) {
      return 'Steam 状态监控 · 单群试点\n可用指令 /steam help、/steam config、/steam list、/steam rank\n当前只读，自动推送已关闭。'
    }
    if (name === 'config') return result + '\n只读入口（observe），自动推送已关闭。'
    return result
  },true)
  return { runtime, received:()=>accepted }
}
