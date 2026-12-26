import { helpText } from './help'
import { previewCommands, preview } from './previews'
import type { Card } from '../../core/src/state'
import { Prices, type Translate } from './prices'
import type { CnyRates } from './exchange-rates'
import { setRankScope, setRankSubscription } from './ranking'
import { changeSource } from './achievements'
import { randomUUID } from 'node:crypto'
import { setting, UserError } from '../../core/src/config'
import { displayName, isPlatformAccount, members, monitored, rankPlayers, rankCard, rankLines, route, targetKey, targets, userKey, type Actor, type State } from '../../core/src/state'
import { calendar, parseAppIds } from '../../core/src/rules'
import { gameId, online } from '../../core/src/game'
import { resolveId, SteamError } from './steam'
import type { Monitor } from './monitor'

// Exclude volatile polling fields. A different binding, approval, name or
// membership invalidates the text and the image together.
export function queryChanged(before: State, after: State, actor: Actor, name: string) {
  if (before === after) return false
  const cmd = commandKey(name)
  if (before.settings.commandRules?.[cmd] !== after.settings.commandRules?.[cmd]) return true
  if (!['list','alllist','steamwho','mygames'].includes(cmd)) return false
  const key = targetKey(actor)
  function scope(s: State) {
    const ids = new Set(members(s, cmd==='alllist'||cmd==='mygames' ? undefined : key))
    const t = s.target[key]
    return JSON.stringify([t?.createdAt,t?.verified,s.settings.approvedGroups?.includes(key),
      s.binding[userKey(actor, actor.userId)], viewerSid(s, actor),
      Array.from(ids, id=>[id,s.watch[id].version,targets(s,id),s.remark[id]]),
      Object.entries(s.binding).filter(([,b])=>ids.has(b.sid))])
  }
  return scope(before) !== scope(after)
}

export const memberCommands = ['help', 'config', 'game', 'price', 'px', 'openbox', 'mygames', 'list', 'rank', 'steamwho', '在干嘛']
export const adminCommands = ['qq菜单同步', 'qq菜单状态', 'qq菜单删除', 'style', 'fonts', 'steam清除缓存', ...previewCommands, 'addid', 'delid', 'syncgames', 'on', 'off', 'push_group', 'delpush_group', 'alllist',
  'achievement_on', 'achievement_off', 'achievement_blacklist', 'allrank', 'rank_on', 'set', 'bl', 'rs', 'clear_allids', 'clear_groupids']
export const allCommands = [...memberCommands, ...adminCommands]
export const commandKey=(name:string)=>name==='在干嘛'?'steamwho':name
export function access(s:State,name:string,admin:boolean) {
  const rule=s.settings.commandRules?.[commandKey(name)]
  if(rule==='disabled')return '此指令已由插件管理员停用。'
  if(!admin && (rule==='admin'||adminCommands.includes(name)))return '需要管理员权限。'
}
const needsGroup = new Set(['steamwho', '在干嘛', 'achievement_on', 'achievement_off', 'syncgames', 'on', 'off', 'list', 'rank', 'rank_on', 'addid', 'delid', 'push_group', 'delpush_group', 'clear_groupids'])

function ensureGroup(s: State, actor: Actor, now: number) {
  const key = targetKey(actor)
  if (s.settings.approvedGroups && (!s.settings.approvedGroups.includes(key) || !s.target[key]?.verified)) throw new UserError('该群未获授权。')
  return s.target[key] ??= { ...route(actor), monitor: false, achievement: true, verified: true, createdAt: now }
}

function lookup(s: State, target: string, current: string) {
  if (!target) return current
  const matches = Object.keys(s.target).filter(key => s.target[key].channelId === target)
  if (matches.length !== 1) throw new UserError('目标群不存在或不唯一，请在目标群操作。')
  return matches[0]
}

// Both the confirmation and execution use the same succession rule.
function successor(s: State, sid: string) {
  const links = s.link[sid] || []
  return links.find(k => s.target[k]?.monitor && s.target[k]?.verified) || links[0]
}

function clearPlan(s: State, group: string | undefined, reset: boolean) {
  const ids = members(s, group)
  const groups = group ? [group] : Object.keys(s.target)
  const ranks = groups.filter(k => s.rank_target[k])
  const whole = !s.settings.approvedGroups
  const changes = ids.map(id => {
    const routes = targets(s,id)
    const primary = s.watch[id].primary
    const promote = group && primary === group && !whole ? successor(s,id) : undefined
    const deleting = !reset && (!group || (primary === group && !promote))
    const forget = deleting && !!group && !whole
    return { id, version:s.watch[id].version, routes, promote, deleting, forget,
      removed: reset ? 0 : deleting ? routes.length : 1,
      remark: forget ? s.remark[id] : undefined }
  })
  const forgotten = new Set(changes.filter(c=>c.forget).map(c=>c.id))
  const bindings = Object.entries(s.binding).filter(([,b])=>forgotten.has(b.sid))
  const impact = JSON.stringify([whole, groups.map(k=>[k,s.target[k]?.createdAt]),ranks,changes,bindings])
  const details = reset ? '停用监控，清除活动局、通知和库快照，保留名单与历史。' :
    '将移除 ' + groups.length + ' 个群、' + ranks.length + ' 个排行订阅。' +
    '联动接管 ' + changes.filter(c=>c.promote).length + ' 人，清除监控及活动局、库快照 ' +
    changes.filter(c=>c.deleting).length + ' 人，删除 ' + bindings.length + ' 条绑定、' +
    changes.filter(c=>c.remark!==undefined).length + ' 条备注。清除相关通知，保留历史。'
  const routes = changes.reduce((n,c)=>n+(reset ? c.routes.length : c.removed),0)
  return { ids, whole, impact, details, routes }
}

function resetWatch(s: State, sid: string) {
  s.watch[sid].version = randomUUID()
  s.watch[sid].next = 0
  changeSource(s, sid)
  delete s.presence[sid]
  delete s.playing[sid]
}

export function setGroupMonitor(s: State, key: string, enabled: boolean) {
  const target = s.target[key]
  if (target.monitor === enabled) return
  const ids = members(s, key)
  const active = new Set(ids.filter(sid => monitored(s, sid)))
  target.monitor = enabled
  for (const sid of ids) {
    // Switching one destination must not interrupt a session in another group.
    if (active.has(sid) !== monitored(s, sid)) resetWatch(s, sid)
    else if (!targets(s, sid).some(k => s.target[k]?.monitor && s.target[k].achievement)) changeSource(s, sid)
  }
  if (!enabled) for (const [id, d] of Object.entries(s.delivery)) {
    if (d.target === key && d.status === 'queued') delete s.delivery[id]
  }
}

export function remove(s: State, sid: string, key: string, now: number, whole = false) {
  const w = s.watch[sid]
  if (!w || !targets(s, sid).includes(key)) throw new UserError('本群未订阅此玩家。')
  for (const [id, msg] of Object.entries(s.delivery)) {
    if (msg.sid === sid && (msg.target === key || (whole && w.primary === key))) delete s.delivery[id]
  }
  const links = s.link[sid] || []
  if (w.primary !== key) {
    const active = monitored(s, sid)
    s.link[sid] = links.filter(x => x !== key)
    if (active && !monitored(s, sid)) resetWatch(s, sid)
    return '已移除联动。'
  }
  if (!whole && links.length) {
    const primary = successor(s,sid)
    s.link[sid] = links.filter(x => x !== primary)
    s.watch[sid] = { ...w, primary, next: now, version: randomUUID() }
    changeSource(s, sid, primary)
    if (s.playing[sid]) s.playing[sid].groupId = primary
    return '已移除主监控，原联动群已接管。'
  }
  changeSource(s, sid)
  delete s.link[sid]
  delete s.watch[sid]
  delete s.presence[sid]
  delete s.playing[sid]
  delete s.library[sid]
  if (!whole) {
    delete s.remark[sid]
    for (const [id, bound] of Object.entries(s.binding)) if (bound.sid === sid) delete s.binding[id]
  }
  return '已移除监控。'
}

function viewerSid(s: State, actor: Actor) {
  const viewer = s.binding[userKey(actor, actor.userId)]
  if (!viewer || viewer.verified === false) return
  return targets(s, viewer.sid).some(key => {
    const t = s.target[key]
    return t?.verified && t.platform === actor.platform && t.selfId === actor.selfId &&
      (!s.settings.approvedGroups || s.settings.approvedGroups.includes(key))
  }) ? viewer.sid : undefined
}

function listCard(s: State, ids: string[], actor: Actor, now: number, global = false): Card {
  const sid = viewerSid(s, actor)
  const players = ids.map(id => {
    const w = s.watch[id], p = w?.snapshot, game = gameId(p?.gameid)
    const session = s.playing[id]
    const status = game ? 'playing' : ['offline', 'online', 'busy', 'away', 'snooze', 'online', 'online'][Number(p?.personastate)] || 'error'
    const minutes = game && session?.gameId === game ? Math.max(0, (now - session.startedAt) / 60000) : undefined
    const lastSeen = status === 'offline' && p?.lastlogoff ? '上次在线 ' + Math.max(0, (now/1000-p.lastlogoff)/3600).toFixed(1)+' 小时前' : undefined
    const meta = global ? '群 ' + (s.target[w.primary]?.channelId || '未知') + ' · 下次轮询 ' +
      Math.max(0, Math.ceil((w.next - now) / 60000)) + ' 分钟后' : undefined
    return { sid: id, name: displayName(s, id), avatar: p?.avatar, status, minutes, meta, lastSeen,
      games: game ? [{ appid: game, name: p?.gameextrainfo || game }] : [] }
  })
  const order = ['playing', 'online', 'busy', 'snooze', 'away', 'offline', 'error']
  players.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status))
  return { kind: 'list', title: actor.senderName || (sid && ids.includes(sid) ? displayName(s, sid) : 'Steam 状态监控'),
    games: [], players: players.slice(0, 60), total: players.length, senderAvatar: actor.senderAvatar,
    senderQQ: ['onebot', 'qq'].includes(actor.platform) && /^[1-9]\d{4,11}$/.test(actor.userId) ? actor.userId : undefined,
    avatar: sid ? s.watch[sid]?.snapshot?.avatar : undefined }
}

function line(s: State, sid: string) {
  const p = s.watch[sid]?.snapshot
  const status = online(p)
  return displayName(s, sid) + ' · ' + (gameId(p?.gameid) ? '正在玩 ' + (p?.gameextrainfo || p?.gameid) :
    status == null ? '尚未获取状态' : status ? '在线' : '离线')
}

export function updateSetting(m: Monitor, draft: State, key: string, value: unknown) {
  const patch = value === null ? {} : setting(key, value)
  const overrides = draft.settings.overrides ??= {}
  if (value === null) {
    setting(key, m.deps.config[key as keyof typeof m.deps.config])
    delete overrides[key as keyof typeof overrides]
  } else Object.assign(overrides, patch)
  const current = m.settings(draft)
  if (key === 'enable_achievement_poll') {
    if (current.enable_achievement_poll) {
      for (const sid of Object.keys(draft.playing)) m.achievements.track(draft, sid, m.deps.now())
    } else {
      draft.achievement_task = {}
      for (const [id, item] of Object.entries(draft.delivery)) if (item.kind === 'achievement') delete draft.delivery[id]
    }
  }
  if (key === 'enable_user_offline_notify' && !current.enable_user_offline_notify)
    for (const p of Object.values(draft.presence)) delete p.pending
  if (key.includes('poll_interval')) for (const watch of Object.values(draft.watch)) watch.next = 0
}

export class Commands {
  private confirmations = new Map<string, { code: string, expires: number, impact: string }>()
  readonly prices: Prices
  constructor(readonly monitor: Monitor, translate?: Translate, request?: typeof fetch, rates?: () => Promise<CnyRates>) {
    this.prices = new Prices(() => monitor.settings(), monitor.deps.now, monitor.signal, translate, request, rates)
  }

  async execute(actor: Actor, name: string, raw = '', render?: (card: Card) => Promise<void>) {
    try {
      if (this.monitor.signal.aborted) return '插件正在停止。'
      if (!allCommands.includes(name)) return '指令不存在。'
      if (!actor.userId || !actor.selfId || !actor.platform) throw new UserError('无法核实身份。')
      const state = this.monitor.deps.repo.read()
      const denied=access(state,name,actor.admin)
      if(denied)throw new UserError(denied)
      if (needsGroup.has(name) && (actor.direct || !actor.channelId || actor.channelId === 'default')) {
        throw new UserError('请在有效群聊中使用此指令。')
      }
      if ((name === 'list' || name === 'rank') && state.target[targetKey(actor)]?.verified === false)
        throw new UserError('请管理员先在本群核验路由。')
      if (previewCommands.includes(name)) {
        const card = await preview(this.monitor, name, raw.trim())
        if (render) await render(card)
        return [card.title, ...card.games.map(g => g.name), ...(card.lines || [])].join('\n')
      }
      const list = name === 'list' || name === 'alllist'
      const textOnly = /\btext\b/i.test(raw) && (list || ['rank', 'allrank', 'achievement_blacklist'].includes(name))
      const allowImage = !textOnly && (list || this.monitor.settings().notify_send_image)
      const output = await this.handle(actor, name, raw.trim(), allowImage ? render : undefined)
      return queryChanged(state, this.monitor.deps.repo.read(), actor, name) ? '' : output
    } catch (err) {
      if (err instanceof UserError) return err.message
      if (err instanceof SteamError) return 'Steam 暂不可用，请稍后再试。'
      this.monitor.deps.warn('Steam 命令执行失败 ' + name)
      return '操作未完成，请检查连接或数据库状态。'
    }
  }

  private async handle(actor: Actor, name: string, input: string, render?: (card: Card) => Promise<void>) {
    const { repo, steam, now } = this.monitor.deps
    const s = repo.read()
    const c = this.monitor.settings()
    const key = targetKey(actor)
    const [first, second, ...rest] = input.split(/\s+/)
    const local = calendar(c.timeZone)(now())
    const signal = this.monitor.serviceSignal

    if (name.startsWith('qq菜单')) {
      if (!this.monitor.deps.qq) throw new UserError('当前宿主不支持 QQ 面板。')
      return this.monitor.deps.qq.command(actor, name.slice(4), input)
    }
    if (name === 'style') {
      if (!input) return '当前全局主题 ' + c.image_render_style + ' · 可选 glass / classic'
      const patch = setting('image_render_style', input)
      return repo.write(draft => {
        draft.settings.overrides = { ...draft.settings.overrides, ...patch }
        return '全局主题已更新为 ' + patch.image_render_style
      })
    }
    if (name === 'fonts') return this.monitor.deps.media?.fonts?.command(input, signal) ?? '当前环境无字体清单，使用系统字体。'
    if (name === 'steam清除缓存') return '已清除 ' + (this.monitor.deps.media?.clear() || 0) + ' 项图片缓存。'
    if (name === 'help') return helpText(key => !access(s, key, actor.admin), input)
    if (name === 'config') {
      return ['Steam 状态监控', '轮询模式 ' + (c.fixed_poll_interval ? '固定' : '智能'),
        '文字通知 ' + (c.notify_send_text ? '开启' : '关闭'), '静默时段 ' + c.notify_quiet_hours,
        '图片通知 ' + (c.notify_send_image ? '开启' : '关闭'), '图片主题 ' + c.image_render_style, '本群成就 ' + (c.enable_achievement_poll && s.target[key]?.achievement ? '已启用' : '未启用'),
        '游戏库通知 ' + (c.enable_owned_games_notify ? '开启' : '关闭'),
        '价格地区 ' + (c.price_region || '按货币选择') + ' · ' + (c.itad_api_key ? 'ITAD + Steam' : 'Steam'),
        '本群监控 ' + (s.target[key]?.monitor ? '已启用' : '未启用'),
        'Steam API ' + (c.steam_api_key ? '已配置' : '未配置')].join('\n')
    }
    if (name === 'game') return this.prices.details(input, render)
    if (name === 'price' || name === 'px') return this.prices.query(actor, input, name === 'px', render)
    if (name === 'openbox') {
      const id = await resolveId(input, steam, signal)
      const info=await steam.publicDetails?.(id,signal)
      const player=steam.publicDetails?info?.player:(await steam.summaries([id],signal))[0]
      if (!player || player.visibility !== 3) return '资料未公开或暂不可用。'
      if (player.avatar) await render?.({ kind: 'avatar', title: player.name || id, avatar: player.avatar, games: [] })
      const status=['离线','在线','忙碌','离开','打盹','想交易','想玩游戏'][Number(player.personastate)]||'状态未知'
      const date=(t:number)=>new Date(t*1000).toLocaleString('zh-CN',{timeZone:c.timeZone})
      return [player.name||id,'SteamID64 '+id,'资料公开 · '+status,
        ...(info?.created?['账号创建时间 '+date(info.created)]:[]),
        ...(info?.clan?['主群组 ID '+info.clan]:[]),
        ...(info?.comments!==undefined?['留言权限 '+info.comments]:[]),
        ...(player.lastlogoff?['上次离线 '+date(player.lastlogoff)]:[]),
        ...(gameId(player.gameid)?['正在玩 '+(player.gameextrainfo||player.gameid)+' · AppID '+player.gameid]:[]),
        'https://steamcommunity.com/profiles/' + id].join('\n')
    }
    if (name === 'achievement_on' || name === 'achievement_off') {
      return repo.write(draft => {
        const enabled = name === 'achievement_on'
        ensureGroup(draft, actor, now()).achievement = enabled
        if (!enabled) for (const [id, item] of Object.entries(draft.delivery)) {
          if (item.kind === 'achievement' && item.target === key) delete draft.delivery[id]
        }
        for (const sid of members(draft, key)) {
          if (!targets(draft, sid).some(dest => draft.target[dest]?.monitor && draft.target[dest]?.achievement)) changeSource(draft, sid)
          if (enabled) this.monitor.achievements.track(draft, sid, now())
        }
        return '本群成就播报已' + (enabled ? '开启' : '关闭') + '，全局成就轮询' + (c.enable_achievement_poll ? '已开启。' : '已关闭。')
      })
    }
    if (name === 'achievement_blacklist') {
      if (render && (!first || first === 'list')) {
        const page = Math.max(1, Number(input.split(/\s+/).find(v => /^\d+$/.test(v))) || 1)
        const entries = Object.entries(s.achievement_block)
        const blocks = entries.slice((page - 1) * 20, page * 20).map(([appid, b]) => {
          const time = calendar(c.timeZone)(b.addedAt || 0)
          return { ...b, appid, date: b.addedAt ? time.date() + ' ' + time.clock : '时间未知' }
        })
        await render({ kind: 'blacklist', title: '成就黑名单', games: [], blocks, page, total: entries.length })
      }
      return this.monitor.achievements.manage(JSON.stringify([key, actor.userId]), input, async id =>
        Object.values(s.history).find(row => row.gameId === id)?.title || this.prices.nameOf(id))
    }
    if (name === 'mygames') {
      const result = await this.monitor.library.query(actor, { query: input, limit: 10 })
      if (result.total_owned === undefined) return result.error || '暂不可用。'
      const rows = ['游戏库共 ' + result.total_owned + ' 款']
      if (result.synced_at) rows.push('缓存时间 ' + new Date(result.synced_at * 1000).toISOString())
      if (result.error) rows.push(result.error)
      if (result.recent?.length) rows.push('最近入库', ...result.recent.slice(0, 5).map(x => x.name))
      if (result.matched !== undefined && input) rows.push('匹配 ' + result.matched + ' 款', ...result.games!.map(x => x.name))
      return rows.join('\n')
    }
    if (name === 'syncgames') {
      if (input === 'retry') return this.monitor.library.resume(key)
      if (!c.steam_api_key) return '尚未配置 Steam API Key。'
      if (input && input !== 'now') return '使用 steam syncgames 静默同步，或追加 now 按配置播报。'
      const { ok, failed } = await this.monitor.library.sync(input === 'now', key)
      return '游戏库同步成功 ' + ok + '，失败或暂缓 ' + failed + '。'
    }
    if (name === 'list' || name === 'alllist') {
      const ids = members(s, name === 'list' ? key : undefined)
      const current = { ...s, watch: { ...s.watch } }
      if (c.steam_api_key) {
        const viewer = render && ids.length ? viewerSid(s, actor) : undefined
        const query = viewer && !ids.includes(viewer) && !s.watch[viewer]?.snapshot?.avatar ? [...ids, viewer] : ids
        for (let i = 0; i < query.length; i += 100) {
          const batch = query.slice(i, i + 100)
          const fresh = await steam.summaries(batch, signal).catch(() => [])
          for (const p of fresh) {
            const previous = s.watch[p.steamid]
            if (previous) current.watch[p.steamid] = { ...previous, snapshot: { ...p, avatar: p.avatar || previous.snapshot?.avatar } }
          }
        }
      }
      if (signal.aborted || queryChanged(s,repo.read(),actor,name)) return ''
      if (ids.length) await render?.(listCard(current, ids, actor, now(), name === 'alllist'))
      return ids.length ? ids.map(sid => line(current, sid)).join('\n') : '暂无监控玩家。'
    }
    if (name === 'steamwho' || name === '在干嘛') {
      if(actor.mentions.length>1)return '请只指定一名玩家。'
      const user=actor.mentions[0]||(isPlatformAccount(input)?input:'')
      const binding = user && s.binding[userKey(actor, user)]
      if(!binding||binding.verified===false||!s.watch[binding.sid])return '请 @已绑定 Steam 的用户或填写已绑定的平台账号。'
      if (!s.target[key]?.verified || !targets(s, binding.sid).includes(key) || (s.settings.approvedGroups && !s.settings.approvedGroups.includes(key))) return '本群未订阅此玩家。'
      const p = (await steam.summaries([binding.sid], signal)).find(row=>row.steamid===binding.sid)
      if (signal.aborted || queryChanged(s,repo.read(),actor,name)) return ''
      if (!p) return '暂时无法获取状态。'
      const current = { ...s, watch: { ...s.watch, [binding.sid]: { ...s.watch[binding.sid], snapshot: p } } }
      await render?.(listCard(current, [binding.sid], actor, now()))
      return line(current, binding.sid)
    }
    if (name === 'rank' || name === 'allrank') {
      const yesterday=['yesterday','昨天','昨日'].includes(first)
      const days = ['week','一周'].includes(first) ? 7 : ['month','一个月'].includes(first) ? 30 : /^\d+$/.test(first) ? Math.min(+first || 1, 365) : 1
      const dates = Array.from({ length: days }, (_, i) => local.dayKey(yesterday ? -1 : i + 1 - days))
      const players = rankPlayers(s, dates, name === 'rank' ? key : undefined)
      if (players.length) await render?.(rankCard(players, yesterday?'昨日':days === 1 ? '今日' : '最近' + days + '天', dates.at(-1)))
      const rows = rankLines(players)
      return rows.length ? [yesterday?'Steam 昨日排行 ' + dates[0]:'Steam 近 ' + days + ' 天排行', ...rows].join('\n') : '暂无游玩记录。'
    }
    if (name === 'set') {
      if (!second) throw new UserError('用法 steam set 参数 值')
      return repo.write(draft => {
        updateSetting(this.monitor, draft, first, [second, ...rest].join(' '))
        return '已更新 ' + first
      })
    }
    if (name === 'bl') {
      if (!input || first === 'list') return c.game_filter_mode + ' · ' + (c.game_filter_ids || '空')
      const del = ['del', 'delete', 'rm', 'remove'].includes(first)
      const [ids, bad] = parseAppIds(del ? input.slice(first.length) : input)
      if (bad.length || !ids.length) return '请填写有效的游戏 AppID。'
      return repo.write(draft => {
        const current = new Set(parseAppIds(this.monitor.settings(draft).game_filter_ids)[0])
        for (const id of ids) del ? current.delete(id) : current.add(id)
        draft.settings.overrides = { ...draft.settings.overrides, game_filter_ids: [...current].join(','),
          ...(!del && { game_filter_mode: '黑名单' }) }
        return '过滤列表已更新。'
      })
    }
    if (name === 'rank_on') {
      if (first === 'list') return (s.settings.globalRank ? '全局' : '分群') + ' · 已订阅 ' + Object.keys(s.rank_target).length + ' 群'
      if (first === 'test') {
        const day = local.dayKey(-1)
        const players = rankPlayers(s, [day], s.settings.globalRank ? undefined : key)
        await render?.(rankCard(players, '昨日', day))
        const lines = rankLines(players)
        return ['昨日榜预览（仅本会话） ' + day, ...lines].join('\n')
      }
      if (!['', 'all', 'del'].includes(first)) return '请使用 all、list、test 或 del。'
      return repo.write(draft => {
        if (first === 'del') {
          setRankSubscription(draft, lookup(draft, second, key), false)
          return '已取消每日排行。'
        }
        ensureGroup(draft, actor, now()).verified = true
        if(draft.settings.approvedGroups){
          if(first==='all' && !draft.settings.globalRank)throw new UserError('请先在后台「推送」中确认跨群共享排行。')
        } else setRankScope(draft, first === 'all')
        setRankSubscription(draft, key, true)
        return '已开启每日排行，模式为' + (draft.settings.globalRank ? '全局' : '分群') + '。' +
          (draft.target[key].monitor ? '' : '本群推送已暂停，使用 /steam on 恢复。')
      })
    }
    if (name === 'on' || name === 'off') {
      const directory = this.monitor.deps.groupDirectory
      const selected = s.target[key]
      if (name === 'on' && directory) {
        if (!selected || !s.settings.approvedGroups?.includes(key) ||
            !await directory.verify(selected, AbortSignal.any([signal, AbortSignal.timeout(12000)])))
          return '未能核验机器人在群内的身份，未开启监控。'
      }
      return repo.write(draft => {
        if (name === 'on' && directory && (signal.aborted || draft.target[key]?.createdAt !== selected.createdAt ||
            !draft.settings.approvedGroups?.includes(key) || access(draft, name, actor.admin))) return '群授权已变化，请重试。'
        const enabled = name === 'on'
        if (enabled && !c.steam_api_key) return '尚未配置 Steam API Key。'
        if (enabled && directory && !members(draft, key).length) return '本群尚无监控玩家。'
        const t = ensureGroup(draft, actor, now())
        t.verified = true
        setGroupMonitor(draft, key, enabled)
        if (enabled && !members(draft, key).length) return '本群监控已开启。请使用 /steam addid 添加玩家。'
        return enabled ? '本群监控已开启。' : '本群监控已关闭。'
      })
    }
    if (['clear_allids', 'clear_groupids', 'rs'].includes(name)) {
      if (name === 'clear_groupids' && !first) return '请指定要清理的目标群。'
      const group = name === 'clear_groupids' ? lookup(s, first, key) : undefined
      if(s.settings.approvedGroups && group && group!==key)throw new UserError('请在目标群操作。')
      const code = name === 'clear_groupids' ? second : first
      const identity = JSON.stringify([key, actor.userId, name, group])
      return repo.write(draft => {
        if (group && !draft.target[group]) throw new UserError('目标群已变化，请重新确认。')
        const { ids, whole, impact, details, routes } = clearPlan(draft, group, name === 'rs')
        const pending = this.confirmations.get(identity)
        if (!pending || pending.code !== code || pending.expires <= now() || pending.impact !== impact) {
          const code = randomUUID().slice(0, 8)
          this.confirmations.set(identity, { code, expires: now() + 60_000, impact })
          return '影响 ' + ids.length + ' 位玩家，涉及 ' + routes + ' 条订阅。' + details + '60 秒内确认 steam ' + name +
            (group ? ' ' + draft.target[group].channelId : '') + ' ' + code
        }
        this.confirmations.delete(identity)
        if (group) {
          for (const id of ids) remove(draft, id, group, now(), whole)
          delete draft.target[group]
          delete draft.rank_target[group]
          delete draft.rank_run[group]
          for (const [id, item] of Object.entries(draft.delivery)) if (item.target === group) delete draft.delivery[id]
        } else {
          draft.achievement_task = {}; draft.playing = {}; draft.presence = {}; draft.delivery = {}; draft.library = {}
          if (name === 'rs') {
            for (const t of Object.values(draft.target)) t.monitor = false
            for (const w of Object.values(draft.watch)) { delete w.snapshot; w.version = randomUUID() }
          } else {
            draft.target = {}; draft.watch = {}; draft.link = {}; draft.rank_target = {}; draft.rank_run={}
          }
        }
        if(draft.settings.approvedGroups)draft.settings.approvedGroups=Object.keys(draft.target)
        return '操作已完成，历史记录保留。'
      })
    }

    const tokens = first.split(/[,，]/).filter(Boolean)
    if (!tokens.length || (name !== 'addid' && tokens.length !== 1)) return '请填写 Steam ID。'
    if (tokens.length > 100) return '单次最多输入 100 项。'
    if (actor.mentions.length > 1 || (actor.mentions.length && tokens.length > 1)) return '绑定用户时请只指定一个 Steam ID 和一名用户。'
    const ids = new Set<string>()
    for (const token of tokens) ids.add(await resolveId(token, steam, signal))
    signal.throwIfAborted()
    return repo.write(draft => {
      signal.throwIfAborted()
      const identity = name === 'addid' && actor.mentions[0] ? userKey(actor, actor.mentions[0]) : undefined
      const existing = identity ? draft.binding[identity] : undefined
      if (existing && !ids.has(existing.sid)) throw new UserError('该用户已绑定其他玩家，请先在后台核对并解除旧绑定。')
      const messages: string[] = []
      for (const sid of ids) {
        const watch = draft.watch[sid]
        if (name === 'delid' || name === 'delpush_group') {
          const group = lookup(draft, second, key)
          if(draft.settings.approvedGroups && group!==key)throw new UserError('请在目标群操作。')
          if (name === 'delpush_group' && watch?.primary === group) return '此群是主监控，不能作为联动移除。'
          return remove(draft, sid, group, now())
        }
        if (name === 'push_group' && !watch) return '请先添加主监控。'
        if (!watch) {
          if (Object.values(draft.watch).filter(x => x.primary === key).length >= c.max_group_size) {
            messages.push('本群已达监控上限。')
            continue
          }
          draft.watch[sid] = { primary: key, version: randomUUID(), next: 0 }
          const target = ensureGroup(draft, actor, now())
          messages.push('已添加主监控 ' + sid + (target.monitor ? '' : '，监控仍关闭，请核验后使用 steam on。'))
        } else if (targets(draft, sid).includes(key)) messages.push('已订阅 ' + sid)
        else {
          ;(draft.link[sid] ??= []).push(key)
          messages.push('已添加联动 ' + sid + (draft.target[key]?.monitor ? '' : '，请使用 /steam on 开启本群推送。'))
        }
        ensureGroup(draft, actor, now()).verified = true
        if (name === 'addid') {
          const nickname = input.slice(first.length).replace(/<at\b[^>]*\/?>/g, '').trim()
          if (identity) draft.binding[identity] = { sid, nickname: nickname || existing?.nickname || '*', verified: true }
          else if (nickname) draft.remark[sid] = nickname
        }
      }
      if (!c.steam_api_key) messages.push('尚未配置 Steam API Key，暂不轮询。')
      return messages.join('\n')
    })
  }
}
