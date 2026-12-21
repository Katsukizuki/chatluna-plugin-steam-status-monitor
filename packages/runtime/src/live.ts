import { randomUUID } from 'node:crypto'
import { targetKey, type Route, type State } from '../../core/src/state'
import { mount, notificationBody, type ChatSession } from './host'
import { allCommands } from './commands'
import { staleRankReply } from './ranking'
import { matchesGroup, type PilotContext } from './pilot'
import { playerId, sanitize } from './trial'
import { SteamError } from './steam'

export interface LiveBot {
  groupName?: string
  platform: string
  selfId: string
  sendMessage(channel: string, body: string, guild?: string): Promise<string[]>
}
export interface LiveOptions {
  instanceId: string
  route: Route
  player: string
  apiKey: string
  // Resolve and verify the actual adapter account and group again before sending.
  manageGroups?: boolean
  translate?:Parameters<typeof mount>[5]
  verify: (signal: AbortSignal, target: Route) => Promise<LiveBot | undefined>
}
const disabled = ['push_group','delpush_group','rs','clear_allids','clear_groupids','qq菜单同步','qq菜单删除','qq菜单状态']
const unavailable=(name:string,managed:boolean)=>managed?name.startsWith('qq菜单'):disabled.includes(name)
const forbidden = new Set(['groups_add_group','groups_delete_group','push_group_add','push_group_remove',
  'push_rank_scope','qq_menu','qq_official_settings_reset','qq_official_settings_update'])
const aliases = ['achievement_bl','achbl','abl']
export function liveInput(session: ChatSession, route: Route, managed=false) {
  if (!matchesGroup(session,route)) return
  let text = session.content || ''
  if (session.elements?.length) {
    const elements = session.elements
    const addressed = elements[0].type==='at'
    if (addressed && String(elements[0].attrs.id)!==route.selfId) return
    const body = elements.slice(addressed?1:0)
    if (body.some(e=>e.type!=='text' && (e.type!=='at'||!e.attrs.id||e.attrs.id===route.selfId))) return
    text = body.map(e=>e.type==='text'?e.attrs.content:' ').join('')
    if (body.some(e=>e.type==='at') && !/^\/?(?:steam\s+addid|steamwho|在干嘛)(?:\s|$)/i.test(text.trim()))return
  }
  text=text.trim()
  if (text.length>1500 || /[\r\n]/.test(text))return
  if (/^[1-6]$/.test(text))return {name:'selection',input:''}
  const hit=/^\/?(?:steam(?:[. \t]+([^ \t]+))?|((?:steamwho|在干嘛|steam清除缓存)))(?:[ \t]+(.*))?$/i.exec(text)
  if (!hit)return
  const raw=(hit[1]||hit[2]||'help').toLowerCase(),input=hit[3]?.trim()||''
  const name=aliases.includes(raw)?'achievement_blacklist':raw
  if(!allCommands.includes(name)||unavailable(name,managed)||!managed&&name==='rank_on'&&/^all\b/i.test(input))return
  return {name,input}
}
export function checkLiveScope(s:State, route:Route, managed=false) {
  const key=targetKey(route)
  const approved=new Set(managed && s.settings.approvedGroups || [key])
  if(Object.keys(s.target).length!==approved.size || Object.entries(s.target).some(([id,t])=>
      !approved.has(id)||!t.verified||targetKey(t)!==id||t.platform!==route.platform||t.selfId!==route.selfId||
      (managed && (t.channelId!==t.guildId||!/^[1-9]\d{4,11}$/.test(t.channelId)))) ||
    Object.values(s.watch).some(w=>!approved.has(w.primary)) || Object.entries(s.link).some(([sid,x])=>
      x.length && (!managed || !s.watch[sid] || x.some(k=>!approved.has(k)||k===s.watch[sid].primary))) ||
    Object.values(s.delivery).some(d=>!approved.has(d.target)) || Object.keys(s.rank_target).some(k=>!approved.has(k)) ||
    (!managed && s.settings.globalRank))throw Error('Inconsistent group scope')
}

export function createLive(ctx:PilotContext, options:LiveOptions, bots:Parameters<typeof mount>[3],
  warn:(msg:string)=>void, dir:string, koishi:boolean) {
  const route=Object.freeze({...options.route}), key=targetKey(route)
  if (!options.instanceId || !route.platform || !route.selfId || !route.channelId || !route.guildId ||
      !/^[A-Fa-f0-9]{32}$/.test(options.apiKey) || typeof options.verify!=='function') throw Error('Invalid live configuration')
  const sid=playerId(options.player)
  const managed=options.manageGroups===true
  const check=(s:State)=>checkLiveScope(s,route,managed)
  const runtime=mount({instanceId:options.instanceId,steam_api_key:options.apiKey,
    deliveryMode:'pilot',pilotTargets:[key],fixed_poll_interval:60,retry_times:1,
    notify_send_text:true,notify_send_image:true,enable_network_fluctuation_notify:false,
    enable_user_online_notify:false,enable_user_offline_notify:false,enable_achievement_poll:true,
    enable_owned_games_notify:true,owned_games_notify_style:'compact',font_download_enabled:false,
    rank_push_hour:8,rank_push_minute:30,timeZone:'Asia/Shanghai'},ctx.model,ctx.database,bots,warn,
    options.translate,dir,undefined,'managed')
  const {monitor}=runtime, {signal}=monitor, {repo,steam,messenger}=monitor.deps
  monitor.deps.confirmBySnapshot=true
  const original=steam.summaries
  steam.inspect=original
  let lastPoll=0, lastError='', checks=0, replies=0, active=false
  steam.summaries=async (ids,cancel)=>{
    try {
      const result=await original(ids,cancel)
      cancel.throwIfAborted()
      const counts=new Map<string,number>()
      for (const p of result) counts.set(p.steamid,(counts.get(p.steamid)||0)+1)
      const valid=result.filter(p=>{
        try {sanitize(p);return counts.get(p.steamid)===1} catch {return false}
      })
      if(managed || ids.includes(sid)){
        checks++
        if(valid.some(v=>managed?ids.includes(v.steamid):v.steamid===sid)){lastPoll=Date.now();lastError=''}
        else lastError='missing-or-private'
      }
      return valid
    }catch(e){
      if(!cancel.aborted && (managed||ids.includes(sid)))lastError=e instanceof SteamError?e.code:'unavailable'
      throw e
    }
  }
  async function verified(cancel:AbortSignal, target:Route) {
    const bot=await options.verify(cancel,target).catch(()=>undefined)
    if(cancel.aborted || signal.aborted || bot?.selfId!==route.selfId || bot.platform!==route.platform)return
    return bot
  }
  if(managed)monitor.deps.groupDirectory={
    bot:{platform:route.platform,selfId:route.selfId},
    verify:(target,cancel)=>verified(cancel,target),
  }
  messenger.send=async (target,text,cancel,image,finalize)=>{
    const id=targetKey(target)
    if(!active || !repo.read().target[id]?.monitor || cancel.aborted || signal.aborted)return 'retry'
    check(repo.read())
    const bot=await verified(cancel,target)
    const allowed = finalize ? finalize() : { text, image }
    if (!allowed || cancel.aborted || signal.aborted) return 'skipped'
    if(!bot || !active || !repo.read().target[id]?.monitor)return 'retry'
    check(repo.read())
    const ids=await bot.sendMessage(target.channelId,notificationBody(allowed.text,allowed.image),target.guildId)
    return Array.isArray(ids)&&ids.length===1&&!!ids[0]?'sent':'uncertain'
  }
  let starting:Promise<boolean>|undefined
  async function boot(){
    if(!await runtime.ready || monitor.paused || signal.aborted)throw Error('Storage unavailable')
    const stored=repo.read()
    const first=managed && stored.settings.approvedGroups ? Object.values(stored.target)[0] : route
    if (managed && stored.settings.approvedGroups) check(stored)
    const initial=first && await verified(signal,first)
    // Keep the admin page usable if a previously approved group is no longer reachable.
    if(!initial && (!managed || !stored.settings.approvedGroups))return false
    await repo.write(s=>{
      if(signal.aborted)return
      // Seed only an empty scope. Do not restore a player removed by an administrator.
      if (!s.settings.approvedGroups && !Object.keys(s.target).length && !Object.keys(s.watch).length) {
        s.target[key]={...route,verified:true,monitor:true,achievement:true,createdAt:Date.now()}
        s.rank_target[key]=true
        s.watch[sid]={primary:key,next:0,version:randomUUID()}
      }
      if (managed) {
        s.settings.approvedGroups ??= [key]
        if(first && initial?.groupName) s.target[targetKey(first)].groupName=initial.groupName
      }
      check(s)
    })
    if(signal.aborted)return false
    await monitor.poll()
    if(signal.aborted)return false
    const current=repo.read()
    const sync=Object.keys(current.watch).some(id=>monitor.observed(id)&&!current.library[id])
    if(sync)await monitor.library.sync(true,managed?undefined:key)
    if(signal.aborted)return false
    active=true
    monitor.start(sync)
    return true
  }
  function start(){
    if(active)return Promise.resolve(true)
    return starting??=boot().finally(()=>{starting=undefined})
  }
  const seen=new Map<string,number>()
  ctx.middleware(async(session,next)=>{
    if(!active || signal.aborted)return next()
    const s=repo.read()
    const target=managed?s.target[targetKey({...route,channelId:session.channelId||'',guildId:session.guildId})]:route
    if(!target || managed && !s.settings.approvedGroups?.includes(targetKey(target)))return next()
    const command=liveInput(session,target,managed)
    if(!command)return next()
    if(managed && (!available(command.name) ||
      ['delid','delpush_group'].includes(command.name) && /\s/.test(command.input) ||
      command.name==='rank_on' && /^del\s/i.test(command.input)))return next()
    const now=Date.now()
    for(const [id,until] of seen)if(until<=now)seen.delete(id)
    const event=JSON.stringify([target.channelId,session.userId,session.messageId])
    if(seen.has(event)||seen.size>=512)return
    seen.set(event,now+120000)
    const {name,input}=command
    let answer=name==='selection'?await runtime.selection(session,koishi):await runtime.invoke(session,name,input,koishi)
    if(!answer)return name==='selection'?next():undefined
    if(!active||signal.aborted||!matchesGroup(session,target)||(!repo.read().target[targetKey(target)]&&!['clear_groupids','clear_allids'].includes(name)))return
    if ((managed && !available(name)) || staleRankReply(s, repo.read(), target, name, input)) return
    if(name==='help')answer=answer.split('\n').map(line=>
      line.split(' / ').filter(part=>available(part.replace(/^steam /,''))).join(' / ')).join('\n')
    replies++
    return answer
  },true)
  function available(cmd:string){
    return !unavailable(cmd,managed) && !(managed && Object.keys(repo.read().target).length>1 &&
      (cmd==='alllist'||cmd==='allrank'&&!repo.read().settings.globalRank))
  }
  async function admin(user:string,op:string,data:unknown){
    if (!active || signal.aborted)return {error:'正在等待机器人、群身份及监控服务就绪。'}
    if (typeof op!=='string'||!managed && forbidden.has(op.slice(4)))
      return {error:'当前部署不支持此操作。'}
    check(repo.read())
    const response=await runtime.admin(user,3,op,data)
    if(op==='ssm.permissions_list' && 'result' in response){
      const perms=response.result as {admin:string[]}
      perms.admin=perms.admin.filter(available)
    }
    return response
  }
  const status=()=>{
    const s=repo.read(), groups=Object.values(s.target), c=monitor.settings()
    return {active:active&&!signal.aborted,monitor:groups.some(g=>g.monitor),verified:!!groups.length&&groups.every(g=>g.verified),
      manageGroups:managed,
      targets:Object.keys(s.target).length,players:Object.keys(s.watch).length,observed:Object.keys(s.watch).filter(id=>monitor.observed(id)).length,
      library:Object.keys(s.library).length,playing:Object.values(s.playing).filter(p=>p.state==='playing').length,
      exiting:Object.values(s.playing).filter(p=>p.state==='confirming_exit').length,sessions:Object.keys(s.history).length,
      achievement:groups.some(g=>g.achievement)&&c.enable_achievement_poll,owned:c.enable_owned_games_notify,rank:Object.keys(s.rank_target).length>0,
      image:c.notify_send_image,text:c.notify_send_text,checks,lastPoll,lastError,replies,
      pending:Object.values(s.delivery).filter(d=>d.status==='queued').length,
      uncertain:Object.values(s.delivery).filter(d=>d.status==='uncertain').length,
      confirmed:s.metrics.confirmed||0,failedRender:s.metrics.renderFailed||0}
  }
  return {runtime,start,status,admin,dispose(){active=false;return runtime.dispose()}}
}
