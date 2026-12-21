import { resolveId } from './steam'
import { setRankScope, setRankSubscription } from './ranking'
import { gameId, online } from '../../core/src/game'
import { resolvePlayers, addPlayers } from './import-players'
import { scope } from './rollout'
import { randomUUID, createHash } from 'node:crypto'
import { defaults, UserError } from '../../core/src/config'
import { members, targets, targetKey, userKey, rankCard, rankPlayers, type State } from '../../core/src/state'
import { allCommands, commandKey, adminCommands, memberCommands, remove, updateSetting } from './commands'
import { groupOf, integer, report, playerStats, playerStatus, type Params } from './statistics'
import type { Monitor } from './monitor'
import type { Cards } from './cards'
import type { QQMenu } from './qq'
import { changeSource } from './achievements'

const reports = ['dashboard_stats', 'dashboard_rank_image', 'gantt_data', 'heatmap_data', 'heatmap_player', 'heatmap_activity']
const reads = [...reports, 'groups_list', 'groups_names', 'group_players', 'bindings_list', 'push_settings',
  'settings_get', 'qq_official_settings_get', 'permissions_list', 'players_search', 'player_avatar', 'player_info', 'game_cover',
  'test_steam', 'test_cover', 'test_steamid']
const writes = ['groups_add', 'groups_delete', 'groups_add_group', 'groups_delete_group', 'groups_import_batch',
  'bindings_add', 'bindings_delete', 'bindings_update', 'push_update', 'push_group_add', 'push_group_remove',
  'push_rank_scope', 'settings_update', 'qq_official_settings_update', 'qq_official_settings_reset', 'permissions_update']
export const operations = [...reads, ...writes].map(key => 'ssm.' + key)
export interface Principal { user: string, authority: number, instance: string }

function record(value: unknown): Params {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new UserError('请求格式无效。')
  return value as Params
}
function text(value: unknown, limit = 128) {
  if (typeof value !== 'string' || value.length > limit || !value.trim() || /[\u0000-\u001f]/.test(value)) throw new UserError('请填写有效的文本字段。')
  return value.trim()
}
function sidOf(value: unknown) {
  if (typeof value !== 'string' || !/^\d{17}$/.test(value)) throw new UserError('请输入 17 位 SteamID64。')
  return value
}
function watched(s: State, p: Params) {
  const sid = sidOf(p.sid)
  if (!s.watch[sid] || p.group && !targets(s, sid).includes(groupOf(s, p))) throw new UserError('玩家不在名单中。')
  return sid
}
function bool(value: unknown) {
  if (typeof value !== 'boolean') throw new UserError('开关参数无效。')
  return value
}
function page<T>(rows: T[], p: Params) {
  const size = integer(p.limit, 1, 100, 30), index = integer(p.page, 1, 100000, 1)
  return { total: rows.length, page: index, rows: rows.slice((index - 1) * size, index * size) }
}
function player(s: State, sid: string, group?: string) {
  const w = s.watch[sid]
  const target=group && s.target[group]
  const bindings=Object.entries(s.binding).flatMap(([key,b])=>{
    if(b.sid!==sid)return []
    const [platform,selfId,user]=JSON.parse(key)
    return target && (target.platform!==platform||target.selfId!==selfId)?[]:[{platform,selfId,user,nickname:b.nickname,verified:b.verified!==false}]
  })
  return { ...playerStatus(s,sid), primary: w.primary, links: s.link[sid] || [], remark: s.remark[sid] || '',
    bindings, synced: s.library[sid]?.lastOk, next: w.next }
}
export function revision(s: State) {
  return createHash('sha256').update(JSON.stringify([s.target, s.settings, s.link, s.remark, s.binding, s.rank_target,
    Object.entries(s.watch).map(([k, w]) => [k, w.primary, w.version])])).digest('hex').slice(0, 24)
}
export class Admin {
  private rate = new Map<string, number>()
  private confirms = new Map<string, { until: number, code: string }>()
  private cache = new Map<string, { state: State, result: unknown, until: number }>()
  constructor(private m: Monitor, private qq: QQMenu, private media: Cards) {}
  async handle(actor: Principal, action: string, payload: unknown = {}) {
    const { config, repo } = this.m.deps
    if (typeof actor?.user !== 'string' || !actor.user.trim() || !Number.isFinite(actor.authority) || actor.authority < 3 || actor.instance !== config.instanceId)
      throw new UserError('需要当前实例的后台管理员权限。')
    if (this.m.paused || this.m.signal.aborted) throw new UserError('当前实例已暂停。')
    const p = record(payload)
    if (JSON.stringify(p).length > 64000 || p.instance !== undefined && p.instance !== actor.instance) throw new UserError('请求范围无效。')
    if (typeof action !== 'string') throw new UserError('没有此操作。')
    const op = action.slice(4)
    if (!operations.includes(action) && action !== 'ssm.qq_menu') throw new UserError('没有此操作。')
    const state = repo.read()
    const check = (s: State) => {
      if (this.m.signal.aborted) throw new UserError('实例已停止。')
      if (p.version !== revision(s)) throw new UserError('数据已变化，请刷新后重新预览。')
    }
    let result: unknown
    try {
      const directory=this.m.deps.groupDirectory
      if(directory && op==='groups_add_group'){
        check(state)
        const channelId=text(p.channelId)
        if(!/^[1-9]\d{4,11}$/.test(channelId)||Object.keys(p).some(k=>!['channelId','version'].includes(k)))
          throw new UserError('请输入当前机器人所在的 QQ 群号。')
        const route={...directory.bot,channelId,guildId:channelId}
        const id=targetKey(route)
        if(state.target[id])throw new UserError('该群已在列表中。')
        const member=await directory.verify(route,AbortSignal.any([this.m.signal,AbortSignal.timeout(12000)]))
        if(!member)throw new UserError('无法核验该群，请确认群号正确且机器人已加入。')
        result=await repo.write(s=>{
          check(s)
          s.target[id]={...route,groupName:member.groupName,verified:true,monitor:false,achievement:false,createdAt:this.m.deps.now()}
          s.settings.approvedGroups=Object.keys(s.target)
          return {group:id,message:'已添加群聊。请添加玩家后，在「推送」中开启本群监控。'}
        })
      } else if(directory && op==='groups_names' && p.refresh===true){
        check(state)
        const pending=Object.entries(state.target)
        const signal=AbortSignal.any([this.m.signal,AbortSignal.timeout(12000)])
        const names=new Map<string,string>()
        const worker=async()=>{
          while(pending.length && !signal.aborted){
            const [id,target]=pending.pop()!
            const info=await directory.verify(target,signal)
            if(info?.groupName)names.set(id,info.groupName)
          }
        }
        await Promise.all([worker(),worker(),worker()])
        result=await repo.write(s=>{
          check(s)
          for(const [id,name] of names)s.target[id].groupName=name
          return '已刷新 '+names.size+' 个群名，未获取到的群名保持不变。'
        })
        return {result,version:revision(repo.read())}
      } else if (op === 'qq_menu') {
        check(state)
        result = await this.qq.command('web:' + actor.user, text(p.action), p.confirm ? text(p.confirm) : '')
      } else if (writes.includes(op)) {
        if(directory && op==='push_update' && p.monitor===true){
          check(state)
          const target=state.target[groupOf(state,p)]
          if(!await directory.verify(target,AbortSignal.any([this.m.signal,AbortSignal.timeout(12000)])))
            throw new UserError('未能核验机器人在群内的身份，未开启监控。')
        }
        const adding=op==='groups_add'||op==='groups_import_batch'||(op==='push_group_add' && p.sid!==undefined)
        if(adding){check(state);groupOf(state,p)}
        const service = this.m.serviceSignal
        const rows=adding?await resolvePlayers(this.m,op,p):undefined
        result = await repo.write(s => {
          check(s)
          if(rows && service.aborted) throw new UserError('服务已切换，请重新导入。')
          if(rows)return addPlayers(s,groupOf(s,p),rows,this.m.settings(s).max_group_size,op==='push_group_add')
          return this.write(s, op, p, actor)
        })
      } else {
        const service = this.m.serviceSignal
        result = await this.read(state, op, p, actor)
        if (service.aborted) throw new UserError('服务已切换，请重试。')
      }
    } catch (err) {
      if (!(err instanceof UserError)) throw new UserError('请求未完成，请检查宿主、连接或数据库。')
      return { error: err.message, version: revision(repo.read()) }
    }
    return { result, version: revision(reads.includes(op) ? state : repo.read()) }
  }

  private async read(s: State, op: string, p: Params, actor: Principal) {
    const c = this.m.settings(s), now = this.m.deps.now()
    const signal = AbortSignal.any([this.m.serviceSignal, AbortSignal.timeout(9000)])
    if (reports.includes(op)) {
      const key = JSON.stringify([actor.instance, actor.user, c.timeZone, op, p])
      const previous = this.cache.get(key)
      if (previous?.state === s && previous.until > now) return previous.result
      const summary = report(s, op === 'dashboard_rank_image' ? 'dashboard_stats' : op, p, c.timeZone, now)
      if (op === 'dashboard_rank_image' && summary.dates && summary.ranking) {
        const players = rankPlayers(s, summary.dates, p.group ? groupOf(s, p) : undefined)
          .filter(row => !p.sid || row.sid === p.sid).slice(0, 25)
        const days=summary.dates.length
        const title=days>1?'最近'+days+'天':p.offset===-1?'昨天':p.offset?summary.dates[0]:'今天'
        const card = rankCard(players, title, summary.dates.at(-1))
        let image = ''
        try {
          image = await this.media.draw(card, 4, signal)
        } catch (error) {
          if (error instanceof UserError) throw error
          // The client already has the text ranking for this revision.
        }
        if (this.m.paused || this.m.signal.aborted) throw new UserError('当前实例已暂停。')
        if (revision(this.m.deps.repo.read()) !== revision(s)) throw new UserError('数据已变化，请刷新后重新查看。')
        return image ? { image } : { image: '', renderFailed: true }
      }
      if (this.cache.size >= 12 || previous && previous.state !== s) this.cache.clear()
      this.cache.set(key, { result: summary, state: s, until: now + 15000 })
      return summary
    }
    if (['groups_list', 'groups_names', 'push_settings'].includes(op)) {
      const rows = Object.entries(s.target).map(([id, t]) => ({ id, ...t, name: t.groupName || t.platform + ' / ' + t.channelId,
        count: members(s, id).length, rank: !!s.rank_target[id] }))
      return { ...page(rows, p), globalRank: s.settings.globalRank || false, hour:c.rank_push_hour, minute:c.rank_push_minute }
    }
    if (op === 'group_players' || op === 'players_search') {
      const group = op === 'group_players' || p.group ? groupOf(s, p) : undefined
      const query = p.query ? text(p.query, 64).toLowerCase() : ''
      return page(members(s, group).map(id => player(s, id, group)).filter(x => !query || x.sid.includes(query) || x.name.toLowerCase().includes(query) ||
        x.remark.toLowerCase().includes(query) || x.bindings.some(b=>b.user.includes(query)||b.nickname.toLowerCase().includes(query))), p)
    }
    if (op === 'bindings_list') {
      const list = Object.entries(s.binding).map(([key, b]) => {
        const [platform, selfId, user] = JSON.parse(key)
        return { key, ...b, platform, selfId, user, type: 'binding', missing: !s.watch[b.sid] }
      })
      return page([...list, ...Object.entries(s.remark).map(([sid, nickname]) =>
        ({ type: 'remark', sid, nickname, missing: !s.watch[sid] }))], p)
    }
    if (op === 'settings_get') {
      return { delivery: scope(s,c).status, rendererInstalled: this.media.available, fields: Object.keys(defaults).map(k => ({ key: k, value: c[k as keyof typeof defaults],
        override: Object.hasOwn(s.settings.overrides || {}, k) })), steam: !!c.steam_api_key, itad: !!c.itad_api_key,
        sgdb: !!c.sgdb_api_key, font: await this.media.fonts?.command('', signal), theme: c.image_render_style }
    }
    if (op === 'qq_official_settings_get') return this.qq.view(s)
    if (op === 'permissions_list') return { member: memberCommands, admin: adminCommands, level: 3, writable: true, rules:s.settings.commandRules||{},
      source: '宿主用户权限' + (c.admins.length ? '与聊天管理员白名单' : ''), reason: '这里可以收紧或停用插件指令。恢复默认后仍遵守宿主权限，管理员指令不能降为成员权限。' }
    if (op === 'player_info') {
      const sid=watched(s,p)
      return {...player(s,sid,p.group?groupOf(s,p):undefined),...playerStats(s,sid,c.timeZone,now)}
    }
    if (op.startsWith('test_') || op === 'player_avatar' || op === 'game_cover') {
      const key = JSON.stringify([actor.user, op])
      if ((this.rate.get(key) ?? -Infinity) > now) throw new UserError('请求过于频繁，请稍后再试。')
      this.rate.set(key, now + (op.startsWith('test_') ? 5000 : 300))
      if (op === 'player_avatar') return { image: await this.media.avatar(s.watch[watched(s, p)].snapshot?.avatar, signal) }
      if (op === 'game_cover' || op === 'test_cover') {
        const app = text(p.appid || (op === 'test_cover' ? '570' : ''))
        if (!/^[1-9]\d{0,9}$/.test(app)) throw new UserError('请输入 AppID。')
        const image = await this.media.cover(app, signal, p.vertical === true)
        return op === 'test_cover' ? { ok: !!image, size:image?Buffer.byteLength(image.split(',')[1]||'','base64'):0 } : { image }
      }
      const steam=this.m.deps.steam
      const configured=!!c.steam_api_key
      const missing='Steam API Key 未配置。'
      if(op==='test_steamid' && !configured)return {ok:false,message:missing}
      const sid=op==='test_steam'?Object.keys(s.watch)[0]:await resolveId(text(p.sid,512),steam,signal)
      if(!sid && op==='test_steam') return {ok:false,checks:[],message:configured?'请先添加获授权的测试玩家。':missing}
      if(!/^\d{17}$/.test(sid))throw new UserError('请输入有效的玩家标识。')
      const inspect=steam.inspect||steam.summaries.bind(steam)
      const [info,checks]=await Promise.all([
        configured ? inspect([sid],signal).then(rows=>rows.find(row=>row.steamid===sid)).catch(()=>undefined) : undefined,
        op==='test_steam'&&p.extended===true?this.media.diagnostics(signal):[],
      ])
      if(op==='test_steam'){
        const result=!configured?'未配置':info?'正常':'请求失败或玩家不可见'
        const all=[{label:'Steam 玩家接口',result},...checks]
        const enabled=all.filter(x=>x.result!=='未配置')
        const failed=enabled.filter(x=>x.result!=='正常').length
        const message=failed===0?'':failed===enabled.length?'已启用的检测项均失败。':'部分检测失败，请查看明细。'
        return {ok:configured && !failed,checks:all,message:(configured?'':missing)+message || '连接正常。'}
      }
      if(!info)return {ok:false}
      return {ok:true,sid,name:info.name||sid,status:gameId(info.gameid)?'游戏中':online(info)===null?'未知':online(info)?'在线':'离线',
        game:info.gameextrainfo||'',watched:!!s.watch[sid],image:info.avatar?await this.media.avatar(info.avatar,signal).catch(()=>''):''}
    }
    throw new UserError('未支持此操作。')
  }

  private write(s: State, op: string, p: Params, actor: Principal) {
    const now = this.m.deps.now()
    if (op === 'permissions_update') {
      const command=commandKey(text(p.command)), permission=text(p.permission)
      if(!allCommands.includes(command) || !['default','admin','disabled'].includes(permission))throw new UserError('指令或权限无效。')
      const rules=s.settings.commandRules??={}
      if(permission==='default')delete rules[command]
      else if(permission==='admin'||permission==='disabled')rules[command]=permission
      return '已更新指令权限。'
    }
    if (op === 'settings_update') {
      for (const [key, value] of Object.entries(record(p.patch))) {
        if (value !== null && !['string', 'boolean', 'number'].includes(typeof value)) throw new UserError('设置值无效。')
        updateSetting(this.m, s, key, value)
      }
      return '设置已保存。'
    }
    if (op === 'qq_official_settings_update') return this.qq.save(s, record(p.patch))
    if (op === 'qq_official_settings_reset') return this.qq.save(s)
    if (op === 'groups_add_group') {
      const route = { platform: text(p.platform), selfId: text(p.selfId), channelId: text(p.channelId), guildId: p.guildId ? text(p.guildId) : undefined }
      const key = targetKey(route)
      if (s.target[key]) throw new UserError('该路由已存在。')
      s.target[key] = { ...route, verified: false, monitor: false, achievement: true, createdAt: now }
      return '已添加待核验路由。添加玩家后请在目标群执行 steam on。'
    }
    if (op.startsWith('bindings_')) {
      const sid = sidOf(p.sid)
      if (op !== 'bindings_delete') watched(s, p)
      const del = op === 'bindings_delete', create = op === 'bindings_add'
      if (p.type === 'remark') {
        if (!!s.remark[sid] === create) throw new UserError('备注不存在或已重复。')
        if (del) delete s.remark[sid]
        else s.remark[sid] = text(p.nickname, 64)
      } else {
        const platform = text(p.platform), selfId = text(p.selfId)
        const key = userKey({ platform, selfId, channelId: '' }, text(p.user))
        const old = s.binding[key]
        if (!!old === create || old && old.sid !== sid) throw new UserError('身份绑定冲突，请先核对已有绑定。')
        if (del) delete s.binding[key]
        else {
          if (!targets(s, sid).some(k => s.target[k]?.verified && s.target[k].platform === platform && s.target[k].selfId === selfId))
            throw new UserError('缺少已核验的机器人路由。')
          // A form cannot prove that a platform user owns this Steam account.
          s.binding[key] = { sid, nickname: p.nickname ? text(p.nickname, 64) : '*', verified: old ? old.verified !== false : false }
        }
      }
      return '已更新。新绑定需由管理员在群内使用 steam addid 并 @ 用户核验。'
    }
    if (op === 'push_rank_scope') {
      if(this.m.deps.groupDirectory && p.globalRank===true && p.acknowledge!==true)throw new UserError('请先确认跨群共享排行。')
      setRankScope(s, bool(p.globalRank))
      return '排行范围已更新。'
    }
    const key = groupOf(s, p), target = s.target[key]
    if (op === 'groups_delete_group') {
      const identity = JSON.stringify([actor.user, key, p.version])
      const saved = this.confirms.get(identity)
      const ids = members(s, key)
      if (!saved || saved.until <= now || saved.code !== p.confirm) {
        const code = randomUUID().slice(0, 8)
        this.confirms.set(identity, { until: now + 60000, code })
        return { confirm: code, message: '将删除 ' + target.channelId + '，影响 ' + ids.length + ' 位玩家。联动群可接管主监控，最后一条订阅移除时清理相关绑定与库，保留历史。' }
      }
      this.confirms.delete(identity)
      for (const id of ids) remove(s, id, key, now)
      for (const [id, d] of Object.entries(s.delivery)) if (d.target === key) delete s.delivery[id]
      delete s.rank_target[key]
      delete s.rank_run[key]
      delete s.target[key]
      if(this.m.deps.groupDirectory)s.settings.approvedGroups=Object.keys(s.target)
      return '已移除目标群。'
    }
    if ((op==='push_group_add'||op==='push_group_remove') && p.sid===undefined){
      p={group:key,rank:op==='push_group_add'}
      op='push_update'
    }
    if (op === 'push_update') {
      if (!target.verified) throw new UserError('请先在目标群完成核验。')
      if (p.rank !== undefined) setRankSubscription(s, key, bool(p.rank))
      if (p.achievement !== undefined) target.achievement = bool(p.achievement)
      if (p.monitor !== undefined && bool(p.monitor) !== target.monitor) {
        target.monitor = !!p.monitor
        for (const [sid, w] of Object.entries(s.watch)) if (w.primary === key) {
          w.version = randomUUID()
          w.next = 0
          changeSource(s, sid)
          delete s.presence[sid]
          delete s.playing[sid]
        }
      }
      for (const [id, d] of Object.entries(s.delivery)) {
        if (d.kind === 'rank') continue
        if (d.target === key && (!target.monitor || d.kind === 'achievement' && !target.achievement) ||
          !target.monitor && d.sid && s.watch[d.sid]?.primary === key) delete s.delivery[id]
      }
      for (const sid of members(s, key)) {
        if (targets(s, sid).some(k => s.target[k]?.monitor && s.target[k].achievement)) this.m.achievements.track(s, sid, now)
        else changeSource(s, sid)
      }
      return '已更新 ' + target.channelId + ' 的推送设置。'
    }
    if (op === 'groups_delete' || op === 'push_group_remove') {
      const id = watched(s, p)
      if (op === 'push_group_remove' && s.watch[id].primary === key) throw new UserError('不能将主监控作为联动删除。')
      return remove(s, id, key, now)
    }
    throw new UserError('未知写入。')
  }
}
