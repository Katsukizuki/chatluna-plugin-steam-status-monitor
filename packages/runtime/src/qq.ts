import { randomUUID } from 'node:crypto'
import { UserError } from '../../core/src/config'
import type { Actor, State, QQSettings } from '../../core/src/state'
import { bytes } from './network'
import type { Monitor } from './monitor'

export function qqDefaults(app: string): QQSettings {
  return {
    qq_official_enabled: false, qq_official_appid: app, qq_official_callback_url: '', qq_official_message_format: 'plain',
    qq_menu_enabled: false, qq_menu_scope: 'group', qq_menu_group_openids: [],
    qq_menu_commands: [
      ['help', '查看 Steam 插件指令帮助'], ['list', '查看本群玩家当前状态'], ['rank', '查看本群今日时长排行'],
      ['rank 7', '查看本群最近七天排行'], ['rank 30', '查看本群最近三十天排行'],
    ].map(([command, description]) => ({ command: '/steam ' + command, description })),
  }
}
export function validateQQ(raw: Record<string, unknown>, current: QQSettings): QQSettings {
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'qq_official_secret' && value === '********') continue
    if (!Object.hasOwn(qqDefaults(''), key)) throw new UserError('不可写入面板 ID、凭据或未知设置。')
  }
  const q = { ...current, ...raw }
  if (q.qq_official_callback_url === '********') q.qq_official_callback_url = current.qq_official_callback_url
  const app = q.qq_official_appid
  if (typeof app !== 'string' || ((app || q.qq_official_enabled) && !/^\d{5,20}$/.test(app))) throw new UserError('QQ 应用 ID 需为 5–20 位数字字符串。')
  if (typeof q.qq_official_enabled !== 'boolean' || typeof q.qq_menu_enabled !== 'boolean' ||
      !['plain', 'markdown'].includes(q.qq_official_message_format) || !['group', 'c2c'].includes(q.qq_menu_scope))
    throw new UserError('QQ 开关、场景或格式无效。')
  if (typeof q.qq_official_callback_url !== 'string') throw new UserError('回调地址无效。')
  if (q.qq_official_callback_url) {
    try {
      const url = new URL(q.qq_official_callback_url)
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.href.length > 1024) throw Error()
    } catch { throw new UserError('仅接受不带凭据、参数或片段的 HTTPS 回调地址。') }
  }
  const ids = q.qq_menu_group_openids
  if (!Array.isArray(ids) || ids.length > 100 ||
    ids.some(v => typeof v !== 'string' || !/^[\w-]{8,128}$/.test(v) || /^\d+$/.test(v)))
    throw new UserError('请提供 8–128 位真实 OpenID，不能使用群号。')
  if (!Array.isArray(q.qq_menu_commands) || q.qq_menu_commands.length > 20) throw new UserError('最多配置 20 条指令。')
  const commands = new Map<string, string>()
  for (const item of q.qq_menu_commands) {
    if (typeof item?.command !== 'string' || typeof item.description !== 'string' ||
      !/^\/[^\r\n]{1,99}$/.test(item.command.trim()) || !item.description.trim() || item.description.length > 100)
      throw new UserError('指令需以 / 开头，指令和说明应在 100 字以内。')
    if (!commands.has(item.command.trim())) commands.set(item.command.trim(), item.description.trim())
  }
  if (q.qq_menu_enabled && (!commands.size || (q.qq_menu_scope === 'group' && !ids.length))) throw new UserError('启用菜单需填写指令，群场景还需要 OpenID。')
  return { qq_official_enabled: q.qq_official_enabled, qq_official_appid: app, qq_official_callback_url: q.qq_official_callback_url,
    qq_official_message_format: q.qq_official_message_format, qq_menu_enabled: q.qq_menu_enabled, qq_menu_scope: q.qq_menu_scope,
    qq_menu_group_openids: [...new Set(ids)], qq_menu_commands: [...commands].map(([command, description]) => ({ command, description })) }
}

type Bot = { platform?: string, selfId?: string, config?: unknown }
const busy = new Set<string>()
export class QQMenu {
  private deleting = new Map<string, { token: string, expires: number, target: string }>()
  constructor(private monitor: Monitor, private bots: () => Bot[], private request: typeof fetch) {}
  settings(s: State) {
    return s.settings.qq || qqDefaults(this.monitor.deps.config.qq_official_appid)
  }
  private reason(s: State, actor?: Actor, manage = false) {
    const c = this.monitor.deps.config, q = this.settings(s)
    if (s.settings.qqPending) return '上次创建结果未确认，请先人工核对官方面板。'
    if (!manage && (!q.qq_official_enabled || !q.qq_menu_enabled)) return '未启用 QQ 官方机器人或菜单。'
    if (!q.qq_official_appid || q.qq_official_appid !== c.qq_official_appid || !c.qq_official_secret)
      return '宿主缺少匹配的 QQ 应用凭据。'
    const matching = this.bots().filter(b => {
      const cfg = b.config as { id?: string, appId?: string } | undefined
      return b.platform === 'qq' && b.selfId && String(cfg?.id ?? cfg?.appId) === c.qq_official_appid &&
        (!actor || actor.platform === 'qq' && actor.selfId === b.selfId)
    })
    if (matching.length !== 1) return '当前宿主没有唯一、匹配的官方 QQ 机器人，不支持面板操作。'
    return ''
  }
  view(s: State) {
    const q = this.settings(s)
    return { ...q, qq_official_callback_url: q.qq_official_callback_url ? '********' : '', secretConfigured: !!this.monitor.deps.config.qq_official_secret,
      reason: this.reason(s), manageReason:this.reason(s,undefined,true), managed: !!s.settings.panel, pending: !!s.settings.qqPending }
  }
  save(s: State, patch?: Record<string, unknown>) {
    const q = patch ? validateQQ(patch, this.settings(s)) : qqDefaults(this.monitor.deps.config.qq_official_appid)
    const p = s.settings.panel
    if (busy.has(this.monitor.deps.config.qq_official_appid) || s.settings.qqPending) throw new UserError('有面板操作待确认。')
    if (p && (!patch || p.app !== q.qq_official_appid || p.scope !== q.qq_menu_scope ||
      p.targets.some(id => !q.qq_menu_group_openids.includes(id)))) throw new UserError('请先确认并删除旧面板，再重置、换应用、切换场景或移除目标。')
    s.settings.qq = q
    return this.view(s)
  }
  async command(actor: Actor | string, action: string, confirmation = '') {
    const { repo, now, config } = this.monitor.deps
    const app = config.qq_official_appid
    if (!['同步', '状态', '删除'].includes(action)) throw new UserError('面板操作无效。')
    const s = repo.read(), panel = s.settings.panel
    const q = this.settings(s)
    const reason = this.reason(s, typeof actor === 'string' ? undefined : actor, !!panel && action !== '同步')
    if (reason) throw new UserError(reason)
    if (panel && (panel.app !== app || panel.scope !== q.qq_menu_scope || !/^[\w-]{1,128}$/.test(panel.qq_menu_panel_id)))
      throw new UserError('面板归属不匹配。')
    if (!panel && action !== '同步') return '暂无受管 QQ 面板。'
    if (busy.has(app)) throw new UserError('该应用已有操作进行中。')
    busy.add(app)
    const signal = AbortSignal.any([this.monitor.signal, AbortSignal.timeout(18000)])
    try {
      let accessToken = ''
      const authorize = async () => {
        const token = await this.request('https://bots.qq.com/app/getAppAccessToken', {
          signal, redirect: 'error', method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ appId: app, clientSecret: config.qq_official_secret }),
        })
        const value = JSON.parse((await bytes(token, 64000)).toString()).access_token
        if (typeof value !== 'string' || !value) throw Error()
        return value as string
      }
      const api = async (method: string, path: string, body?: unknown) => {
        accessToken ||= await authorize()
        const res = await this.request('https://api.sgroup.qq.com/v2/panels' + path, {
          signal, redirect: 'error', method, headers: { Authorization: 'QQBot ' + accessToken, 'Content-Type': 'application/json', 'X-Union-Appid': app },
          body: body === undefined ? undefined : JSON.stringify(body),
        })
        if (method === 'POST' && [400, 401, 403, 404, 422, 429].includes(res.status)) {
          await res.body?.cancel()
          await repo.write(d => { delete d.settings.qqPending })
          throw new UserError('QQ 官方接口已拒绝创建面板，请检查授权与菜单配置。')
        }
        if (res.status === 204) return {}
        const data = JSON.parse((await bytes(res, 256000)).toString())
        if (!data || typeof data !== 'object' || data.code) throw Error()
        return data
      }
      const path = panel ? '/' + panel.qq_menu_panel_id : ''
      const current = panel && await api('GET', path)
      if (panel && (!current.panel || (current.scope && current.scope !== panel.scope) ||
        (current.panel_id && String(current.panel_id) !== panel.qq_menu_panel_id) ||
        (current.appid && String(current.appid) !== app))) throw new UserError('官方面板归属或状态异常，已停止。')
      const version = current?.panel?.version
      if (action === '状态') return 'QQ 受管面板正常 · ' + q.qq_menu_scope + ' · ' + (current.panel.items?.length || 0) + ' 项指令'
      const identity = typeof actor === 'string' ? actor : JSON.stringify([actor.platform, actor.selfId, actor.channelId, actor.userId])
      const target = JSON.stringify([panel, version, q])
      if (action === '删除') {
        const saved = this.deleting.get(identity)
        if (!saved || saved.token !== confirmation || saved.target !== target || saved.expires <= now()) {
          const token = randomUUID().slice(0, 8)
          this.deleting.set(identity, { token, target, expires: now() + 60000 })
          return '将删除 ' + q.qq_menu_scope + ' 场景的受管面板，60 秒内确认 steam qq菜单删除 ' + token
        }
        this.deleting.delete(identity)
        await api('DELETE', path)
        await repo.write(d => { delete d.settings.panel })
        return '已删除 QQ 面板。'
      }
      const items = q.qq_menu_commands.map(item => ({ name: item.command, desc: item.description, type: 'command', only_admin: false }))
      const body = { remark: 'Steam 状态监控', items, version }
      const scope = q.qq_menu_scope, targets = scope === 'group' ? q.qq_menu_group_openids : []
      let id = panel?.qq_menu_panel_id
      if (panel) {
        await api('PUT', path, { panel: body })
        const added = targets.filter(x => !panel.targets.includes(x))
        if (added.length) await api('PUT', path + '/target', { op: 'add', group_openids: added })
      } else {
        accessToken = await authorize()
        // A lost response must not turn the next sync into another POST.
        await repo.write(d => {
          if (JSON.stringify(this.settings(d)) !== JSON.stringify(q) || d.settings.panel || d.settings.qqPending) throw new UserError('配置已变化。')
          d.settings.qqPending = true
        })
        const created = await api('POST', '', { scope, target_type: scope === 'group' ? 'specific' : 'all', panel: body,
          ...(scope === 'group' && { group_openids: targets }) })
        id = String(created.panel_id || '')
        if (!/^[\w-]{1,128}$/.test(id)) throw Error()
      }
      await repo.write(d => {
        d.settings.panel = { app, scope, targets, qq_menu_panel_id: id! }
        delete d.settings.qqPending
      })
      return 'QQ 指令面板已' + (panel ? '更新' : '创建') + ' · ' + items.length + ' 项指令'
    } catch (err) {
      if (err instanceof UserError) throw err
      throw new UserError('QQ 官方面板请求未确认，请核查官方记录后再操作。')
    } finally { busy.delete(app) }
  }
}
