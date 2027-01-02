import { advancedDefaults } from '../../core/src/config'
import { steamStoreLink, type Translate } from './prices'
import { resolve } from 'node:path'
import { ExchangeRates } from './exchange-rates'
import { scope } from './rollout'
import { staleRankReply } from './ranking'
import { Admin } from './admin'
import { QQMenu } from './qq'
import { transport } from './network'
import { previewCommands, replyCard } from './previews'
import type { Card } from '../../core/src/state'
import { Cards } from './cards'
import { configure, UserError, type Config } from '../../core/src/config'
import { access, Commands, adminCommands, allCommands, queryChanged } from './commands'
import { Monitor } from './monitor'
import { registerTables, Repository, type Db, type Model } from './repository'
import { steamClient } from './steam'
import type { Actor } from '../../core/src/state'

interface Bot {
  platform?: string
  selfId?: string
  sendMessage(channel: string, message: string, guild?: string): Promise<string[]>
}

export interface ChatSession {
  platform?: string
  selfId?: string
  content?: string
  stripped?: { content?: string, hasAt?: boolean, appel?: boolean }
  messageId?: string
  bot?: Pick<Bot, 'selfId' | 'platform'>
  userId?: string
  username?: string
  event?: { user?: { name?: string, avatar?: string }, member?: { nick?: string, avatar?: string, user?: { avatar?: string } } }
  guildId?: string
  channelId?: string
  isDirect?: boolean
  elements?: { type: string, attrs: Record<string, unknown> }[]
  user?: { authority?: number }
  observeUser?(fields: ['authority']): Promise<{ authority?: number }>
}

// Some command/middleware paths attach identity before loading the user's
// level. Ask the host for it when necessary. Never promote an unknown user.
async function readAuthority(session: ChatSession) {
  try {
    const level = session.user?.authority ?? (await session.observeUser?.(['authority']))?.authority
    return typeof level === 'number' && Number.isFinite(level) ? level : 0
  } catch {
    return 0
  }
}

export function actorFrom(session: ChatSession, config: Config, koishi = false, authority = session.user?.authority ?? 0): Actor {
  const platform = session.bot?.platform ?? session.platform ?? ''
  const selfId = session.bot?.selfId ?? session.selfId ?? ''
  const userId = session.userId ?? ''
  const mentions = (session.elements || []).filter(x => x.type === 'at' && x.attrs.id != null)
    .map(x => String(x.attrs.id)).filter(x => x !== selfId)
  const identity = [platform, selfId, userId]
  const admin = koishi ? authority >= 3 :
    !!session.messageId && authority >= 3 &&
      (!config.admins.length || (identity.every(x => x && !x.includes(':')) && config.admins.includes(identity.join(':'))))
  const senderName = session.event?.member?.nick || session.event?.user?.name || session.username
  const avatar = session.event?.user?.avatar || session.event?.member?.user?.avatar || session.event?.member?.avatar
  return {
    platform, selfId, userId, admin, mentions, guildId: session.guildId,
    senderName: typeof senderName === 'string' && senderName !== userId ? senderName.slice(0, 128) : undefined,
    senderAvatar: typeof avatar === 'string' ? avatar.slice(0, 512) : undefined,
    channelId: session.channelId || '', direct: session.isDirect ?? !session.guildId,
  }
}

// Satori strings are parsed as elements. Treat all user/Steam strings as plain text.
export function plain(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

export function notificationBody(text: string, image?: string) {
  const caption = plain(text)
  if (!image) return caption
  return (caption ? caption + '\n' : '') + '<img src="' + image + '"/>'
}

export const commandSpecs = [...allCommands, 'achievement_bl', 'achbl', 'abl'].map(name => ({
  name: ['achievement_bl', 'achbl', 'abl'].includes(name) ? 'achievement_blacklist' : name, path: ['steamwho', '在干嘛', 'steam清除缓存'].includes(name) ? name : 'steam.' + name,
  authority: adminCommands.includes(name) || !allCommands.includes(name) ? 3 : 1,
}))

const slot = Symbol.for('steam-status-monitor.running.v2')
type Active = { draining?: Promise<void> }
type Shared = typeof globalThis & { [slot]?: Map<string, Active> }

export function mount(raw: Partial<Config>, model: Model, database: Db, bots: () => Bot[], warn: (message: string) => void, translate?: Translate, dir?: string, log?: (message: string) => void,
  mode: 'normal' | 'readOnly' | 'managed' = 'normal') {
  // Regular adapters follow group switches, including when an old host still passes rollout fields.
  const config = configure(mode === 'normal' ? { ...raw, deliveryMode: 'live', pilotTargets: [] } : raw)
  const active = (globalThis as Shared)[slot] ??= new Map<string, Active>()
  const prior = active.get(config.instanceId)
  if (prior && !prior.draining) throw new Error('Steam 监控实例已加载，不能重复启动同一 instanceId。')
  const repo = new Repository(database, config.instanceId)
  let net = transport(config)
  const request:typeof fetch=(input,init)=>net.request(input,init)
  const steam = steamClient(() => config.steam_api_key, (): number => monitor.settings().retry_times, request, () => config.steam_api_base)
  if (dir && config.font_download_enabled) {
    warn('图片使用 HarmonyOS Sans SC。首次出图默认从华为下载约 52.2 MB，下载、复制或使用即表示接受字体许可。' +
      '请阅读 https://developer.huawei.com/consumer/cn/design/resource-V1/ 字体包内的 LICENSE.txt。可提前设 font_download_enabled=false 禁止下载。')
  }
  const cards = new Cards(request, () => ({ ...config, ...repo.read().settings.overrides }), steam, dir)
  const monitor: Monitor = new Monitor({
    config, repo, now: Date.now, warn,
    steam, media: cards, log,
    messenger: {
      enrich: enrichCard,
      render: (card, limit, signal) => cards.draw(card, limit, signal),
      async send(target, text, signal, image) {
        signal.throwIfAborted()
        const bot = bots().find(b => b.platform === target.platform && b.selfId === target.selfId)
        if (!bot) return 'retry'
        const ids = await bot.sendMessage(target.channelId, notificationBody(text, image), target.guildId)
        return Array.isArray(ids) && ids.length ? 'sent' : 'uncertain'
      },
    },
  })
  const qq = monitor.deps.qq = new QQMenu(monitor, bots, request)
  const admin = new Admin(monitor, qq, cards)
  const exchangeRates = new ExchangeRates(resolve('data', 'steam-status-monitor', config.instanceId, 'exchange-rates.json'),
    request, monitor.deps.now, monitor.signal)
  const commands = new Commands(monitor, translate, request, () => exchangeRates.get())
  function selectionText(session: ChatSession) {
    const stripped = session.stripped
    if (stripped?.hasAt && !stripped.appel) return ''
    return (stripped?.content ?? session.content ?? '').trim()
  }
  cards.gameName=id=>commands.prices.nameOf(id)
  async function enrichCard(card: Card, full = true) {
    if (!card.compact && !card.plain && card.games.length === 1) {
      const game = card.games[0]
      const detail = full && (!card.kind || ['owned', 'store', 'price'].includes(card.kind))
      const metadata = await commands.prices.metadata(game.appid, detail).catch(() => undefined)
      if (metadata) card = { ...card, games: [{ ...game, name: metadata.name }], details: { ...card.details, ...metadata.details },
        lines: card.kind && card.kind !== 'owned' ? card.lines : metadata.lines }
    }
    return card
  }
  async function render(card: Card, limit: number, signal: AbortSignal) {
    if (card.kind === 'avatar') return cards.avatar(card.avatar, AbortSignal.any([signal, AbortSignal.timeout(5000)]))
    return cards.draw(await enrichCard(card), limit, signal)
  }
  async function reply(name: string, input: string, text: string, preview?: Card) {
    const c = monitor.settings()
    const card = preview || (c.notify_send_image ? replyCard(name, input, text) : undefined)
    if (!card) return plain(text)
    const png = await render(card, c.owned_games_compact_cover_concurrency, monitor.signal).catch(() => {
      if (card.kind === 'list' && !monitor.signal.aborted) {
        warn(cards.available ? 'Steam 玩家列表出图失败，已返回文字。请检查 /steam fonts 和渲染资源。'
          : 'Steam 玩家列表缺少渲染资源，已返回文字。请重新安装完整插件包。')
      }
      return ''
    })
    if (monitor.signal.aborted) return
    if (!png) return plain(text)
    const image = '<img src="' + png + '"/>'
    if (['list', 'alllist', 'game', 'rank'].includes(name)) return image
    if (card.kind === 'price') {
      const link = steamStoreLink(card.games[0]?.appid)
      return link ? image + '\n' + link : image
    }
    return previewCommands.includes(name) ? image : image + plain(text)
  }
  registerTables(model)
  const entry: Active = {}
  active.set(config.instanceId, entry)
  // Koishi can apply the next generation before asynchronous disposal finishes.
  const ready = Promise.resolve(prior?.draining).then(async () => {
    if (monitor.signal.aborted) return
    if (mode === 'readOnly') await repo.load()
    else await monitor.init()
  }).then(() => {
    if (monitor.signal.aborted) return false
    if (mode === 'normal') {
      monitor.start()
      exchangeRates.start(() => monitor.settings().price_compare_regions !== 'NONE')
    }
    return true
  }, () => {
    warn('Steam 初始化失败，监控未启动。请检查数据库与迁移模式、路径、摘要及目标库。')
    return false
  })
  // Validate and prepare all fallible work before the native settings transaction.
  function prepareHost(raw: Partial<Config>) {
    const defaults = { ...advancedDefaults, steam_api_key:'', itad_api_key:'', sgdb_api_key:'' }
    const keys = (Object.keys(defaults) as (keyof typeof defaults)[]).filter(k => Object.hasOwn(raw,k))
    const fields=Object.fromEntries(keys.map(k=>[k,raw[k]??defaults[k]]))
    let next:Config
    try {next=configure({...config,...fields})}
    catch {throw new UserError('请检查宿主接口地址、代理、字体和 QQ 应用设置。')}
    const changed=keys.filter(k=>next[k]!==config[k])
    const replacement=changed.some(k=>['ssl_ca_file','proxy_url','enable_proxy'].includes(k))?transport(next):undefined
    const patch=Object.fromEntries(changed.map(k=>[k,next[k]]))
    return () => {
      if(!changed.length)return
      if(replacement){
        const old=net
        net=replacement
        void old.close().catch(()=>{})
      }
      Object.assign(config,patch)
      if (replacement || changed.includes('steam_api_key') || changed.includes('steam_api_base')) monitor.rotateSteam()
      cards.fonts?.configure(next)
      cards.clear()
      commands.prices.clearCache()
    }
  }
  return {
    monitor, commands, ready, prepareHost,
    async configureHost(raw:Partial<Config>,save?:()=>Promise<void>){
      const publish = prepareHost(raw)
      await save?.()
      await repo.write(() => {}, publish)
    },
    async admin(user: string, authority: number, op: string, data: unknown) {
      if (!await ready || monitor.paused || monitor.signal.aborted) throw new UserError('当前实例暂不可用。')
      return admin.handle({ user, authority, instance: config.instanceId }, op, data)
    },
    async status() {
      const loaded = await ready
      const state = repo.read()
      const records = Object.values(state.target)
      const deliveries = Object.values(state.delivery)
      return {
        ready: loaded && !monitor.signal.aborted, paused: monitor.paused, review: Object.keys(state.review).length, players: Object.keys(state.watch).length,
        delivery: scope(state, monitor.settings(state)).status, rendererInstalled: cards.available,
        keyConfigured: !!config.steam_api_key, targets: records.length,
        missingBots: records.filter(t => !bots().some(b => b.platform === t.platform && b.selfId === t.selfId)).length,
        pending: deliveries.filter(x => x.status === 'queued').length,
        uncertain: deliveries.filter(x => x.status === 'uncertain').length,
      }
    },
    pendingSelection(session: ChatSession) {
      const text = selectionText(session)
      if (/^[1-6]$/.test(text) && session.messageId && !monitor.signal.aborted && !monitor.paused &&
        commands.prices.hasSelection(actorFrom(session, config))) return text
    },
    async selection(session: ChatSession, koishi = false) {
      const text = selectionText(session)
      if (!/^[1-6]$/.test(text) || monitor.signal.aborted || !session.messageId || !await ready || monitor.paused) return
      const authority = await readAuthority(session)
      if (authority < 1 || monitor.signal.aborted) return
      const actor = actorFrom(session, config, koishi, authority)
      const state=repo.read(), service=monitor.serviceSignal
      if (access(state, 'price', actor.admin)) return
      if (!actor.userId || !actor.platform || !actor.selfId || !actor.channelId) return
      try {
        let card: Card | undefined
        const value = await commands.prices.select(actor, text, async selected => { card = selected })
        if (value && !service.aborted) {
          const result = await reply('price', text, value, monitor.settings().notify_send_image ? card : undefined)
          if (!service.aborted && !queryChanged(state,repo.read(),actor,'price')) return result
        }
      } catch (error) {
        if (!monitor.signal.aborted) return error instanceof UserError ? plain(error.message) : '价格查询暂不可用。'
      }
    },
    async invoke(session: ChatSession | undefined, name: string, input = '', koishi = false) {
      if (!session || monitor.signal.aborted) return
      // v2 Session.execute can call actions directly, outside the normal command guard.
      const authority = await readAuthority(session)
      if (authority < 1) return '权限不足。'
      if (!await ready) return 'Steam 数据库不可用。'
      if (monitor.signal.aborted) return
      if (monitor.paused) return '迁移或备份已暂停业务，请检查宿主配置。'
      let preview: Card | undefined
      const actor = actorFrom(session, config, koishi, authority)
      // Authority lookup can itself span a scope change. Capture the exact state used by the command.
      const state = repo.read()
      const service = monitor.serviceSignal
      const output = await commands.execute(actor, name, input, async card => { preview = card })
      if (service.aborted || queryChanged(state, repo.read(), actor, name)) return
      const answer = await reply(name, input, output, preview)
      if (!service.aborted && !queryChanged(state, repo.read(), actor, name) && !staleRankReply(state, repo.read(), actor, name, input)) return answer
    },
    dispose() {
      return entry.draining ??= (async () => {
        try {
          await monitor.stop()
          await Promise.all([cards.idle(), exchangeRates.idle(), net.close()])
          await ready
          await repo.idle()
        } finally {
          if (active.get(config.instanceId) === entry) active.delete(config.instanceId)
        }
      })()
    },
  }
}
