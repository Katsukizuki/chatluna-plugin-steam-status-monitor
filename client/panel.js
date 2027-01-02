import { commandRows,commandEditor,permissions,testReport } from './controls'
import css from './panel.css'
import labels from './labels.json'
import notes from './setting-help.json'
import { esc, btn, empty, chip, option, duration, avatar, status } from './ui'
import { dashboard, gameKey, gantt, heatmap, periods } from './analytics'
import { rosterView } from './groups'
import { instancePicker, connectionError } from './instances'
const choices = { image_render_style:['glass','classic'], game_filter_mode:['全部游戏','白名单','黑名单'],
  owned_games_notify_style:['auto','detailed','compact'], qq_menu_scope:['group','c2c'], qq_official_message_format:['plain','markdown'],
  price_region:['CN','US','JP','KR','RU','UA','TR','HK','TW',''], price_currency:['CNY','JPY','USD','EUR','GBP','KRW','RUB','UAH','TRY','PLN','BRL','INR','HKD','TWD'] }
choices.price_compare_regions = ['NONE', ...choices.price_region.filter(Boolean)]
function field(key, value = '', title = labels[key]) {
  const control = choices[key] ? `<select name="${key}">${choices[key].map(v => option(v, v || '根据货币', value)).join('')}</select>` :
    typeof value === 'boolean' ? `<input name="${key}" type="checkbox" ${value ? 'checked' : ''}>` :
      `<input name="${key}" value="${esc(value)}" type="${typeof value === 'number' ? 'number' : 'text'}">`
  return `<label>${esc(title)}${control}</label>`
}
const tabs = ['概览','群与玩家','身份绑定','推送','设置','QQ 面板','权限与诊断','甘特图','热力图']
const services = ['steam','itad','sgdb']
export function mount(parent, send, single = false, discover) {
  const root = parent.shadowRoot || parent.attachShadow({mode:'open'})
  root.innerHTML = `<style>${css}</style><header><div class="inner">
    <div class="line"><div class="row"><div class="mark"><svg width="32" height="32" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"><path d="M2 17H9L13 6L19 26L23 14H30"/></svg></div>
    <div><small>STEAM MONITOR</small><h1>Steam 状态监控</h1></div></div>
    <div class="row"><label>实例 ${discover?'<select id="instance" disabled></select>':'<input id="instance" value="default" maxlength="48">'}</label>${btn('refresh','刷新')}</div></div>
    ${discover?'<small id="instance-info" aria-live="polite"></small>':''}
    <nav>${[0,7,8,1,2,3,4,5,6].map(i=>btn('tab',tabs[i],'',i)).join('')}</nav></div></header>
    <main><div id="health"></div><div id="notice" role="status"></div><div id="content">正在连接管理服务…</div><div id="preview"></div></main>`
  const $ = selector => root.querySelector(selector)
  const picker = discover && instancePicker($('#instance'), $('#instance-info'), discover)
  const value = key => {
    const el = $('[name="'+key+'"]')
    if(el.type==='number' && (!el.value.trim() || !Number.isInteger(el.valueAsNumber))){el.focus();throw Error((labels[key]||key)+'需要填写整数。')}
    return el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value.trim()
  }
  let globalRank = false, tab = 0, id = single?'managed_demo':picker?'':'default', version, list = [], groups = [], fields = [], selected = '', query = '', page = 1, period = 2, stopped = false, busy = false
  let managed=false, heatDays=30, person, chosen, heatData, activityData, timeline, game=[],zoom=1,rankTask
  const rangeArgs=()=>({group:selected,days:periods[period].days,offset:periods[period].offset})
  const notice = (s = '', error = false) => {
    if (stopped) return
    $('#notice').className = error ? 'error' : ''
    $('#notice').textContent = s
  }
  let generation = 0
  const api = async (op, data = {}, save = false) => {
    const requestGeneration = generation
    const target = id
    if (!target || stopped) throw Error('请先选择实例。')
    let res
    try { res = await send(target, 'ssm.' + op, { ...data, ...(save ? {version} : {}) }) }
    catch (error) { throw picker ? Error(connectionError(error)) : error }
    if (stopped || target !== id || generation !== requestGeneration) throw Error()
    if (res.error) throw Error(res.error)
    if (!save && version && res.version !== version) throw Error('数据已变化，请刷新后重新查看。')
    version = res.version
    return res.result
  }
  const groupSelect = all => `<select aria-label="目标群" name="group">${all ? option('','全部群',selected) : ''}${groups.map(g=>option(g.id,g.name+' · '+(g.groupName?g.channelId:g.selfId),selected)).join('')}</select>`
  const pager = result => `<div class="line item"><p>共 ${result.total} 条 · 第 ${page} 页</p><div class="row">${page > 1 ? btn('prev','上一页') : ''}${page * 30 < result.total ? btn('next','下一页') : ''}</div></div>`
  async function loadGroups() {
    groups = []
    for (let page = 1; page <= 100; page++) {
      const r = await api('groups_list', {page,limit:100})
      groups.push(...r.rows)
      if (groups.length >= r.total) break
    }
    if (!groups.some(g=>g.id === selected)) selected = single&&tab===1&&groups.length===1&&selected!==''?groups[0].id:''
  }
  async function overview() {
    await loadGroups()
    const [stats,heat]=await Promise.all(['dashboard_stats','heatmap_data'].map(op=>api(op,rangeArgs())))
    list=stats.roster
    return dashboard(stats,groupSelect(true),period,heat.daily)
  }
  async function sessions() {
    await loadGroups()
    timeline=await api('gantt_data',rangeArgs())
    game=game.filter(g=>timeline.rows.some(r=>gameKey(r)===g))
    return gantt(timeline,groupSelect(true),period,game,zoom)
  }
  const renderHeat=()=>heatmap(heatData,activityData,groupSelect(true),person,chosen)
  async function calendar() {
    await loadGroups()
    const args={group:selected,days:heatDays,...(person?{sid:person.sid}:{})}
    ;[heatData,activityData]=await Promise.all([api(person?'heatmap_player':'heatmap_data',args),api('heatmap_activity',args)])
    list=heatData.players
    return renderHeat()
  }
  async function roster() {
    await loadGroups()
    const result=await api('players_search',{group:selected,query,page})
    list=result.rows
    return rosterView({groups,selected,query,single,managed,result,pager,field,selector:groupSelect(true)})
  }
  async function bindings() {
    const r = await api('bindings_list',{page})
    list = r.rows
    return `<section class="gap"><h3>添加平台身份绑定</h3><div class="fields">${[['platform','平台'],['selfId','机器人 ID'],['user','平台用户 ID'],['sid','SteamID64'],['nickname','昵称']].map(([k,t])=>field(k,'',t)).join('')}</div>
    <div class="line"><p>保存后立即生效，该平台账号即可查询绑定玩家的游戏库。请核对机器人、账号和 SteamID64。</p>${btn('bind','添加绑定','primary')}</div></section>
    <section><h3>平台身份与备注</h3>${list.map((b,i)=>`<div class="line item"><div><b>${esc(b.nickname)}</b> ${b.type==='remark'?chip('备注'):chip(b.verified===false?'未启用':'已绑定',b.verified===false)}
    <small>${esc(b.sid)} ${b.missing?'· 缺少订阅':''} ${b.user ? esc([b.platform,b.selfId,b.user].join(' / ')):''}</small></div><div class="row">${btn('editbind',b.verified===false?'直接绑定':'修改','',i)+btn('delbind','删除','danger',i)}</div></div>`).join('')||empty('暂无绑定或备注')}${pager(r)}</section>`
  }
  async function push() {
    const r = await api('push_settings',{page})
    globalRank = r.globalRank
    list = r.rows
    return `<section class="gap"><div class="line"><div><h3>每日排行时间</h3><p>按照实例时区推送昨日榜，04:00 换日。</p></div><div class="row">${field('rank_push_hour',r.hour,'时')+field('rank_push_minute',r.minute,'分')+btn('push-time','保存时间','primary')}</div></div></section>
    <section class="gap"><div class="line"><div><h3>每日排行范围</h3><p>全局模式会将所有受监控玩家的排行发往订阅群。</p></div>
      ${btn('scope',r.globalRank?'切换为分群排行':'切换为全局排行')}</div></section>
      <section><h3>按群管理推送</h3>${list.map((g,i)=>`<div class="line item"><div><b>${esc(g.name)}</b><small>${esc(g.channelId)} · 机器人 ${esc(g.selfId)} · ${g.count} 人</small></div>
      <div class="row">${g.verified ? [['monitor','监控'],['achievement','成就'],['rank','每日排行']].map(([k,l])=>btn(k,l+(g[k]?'已开':'已关'),g[k]?'active':'',i)).join(''):chip('待核验',true)}
      ${btn('preview-push','预览昨日榜','',i)+btn('link','管理玩家','',i)}</div></div>`).join('') || empty('请先添加群路由')}${pager(r)}</section>`
  }

  let keyEditor
  function keyFields(r) {
    if (!keyEditor) return `<div class="row gap">${services.map(k=>chip(k.toUpperCase()+(r[k]?' 已配置':' 未配置'),!r[k])).join('')}</div>`
    return `<div class="key-grid">${services.map((service,i)=>{
      const key=service+'_api_key', saved=keyEditor.saved.includes(key)
      const fallback=single && service==='steam'
      const state=r[service] ? fallback&&!saved?'使用服务器密钥':'已配置' : '未配置'
      return `<div class="key-field">
        <div class="line"><label for="${key}">${esc(labels[key])}</label>${chip(state,!r[service])}</div>
        <input id="${key}" name="${key}" type="password" autocomplete="new-password" spellcheck="false" autocapitalize="none"
          placeholder="${r[service]?'输入新密钥以替换':'输入 API Key'}" maxlength="512">
        ${saved ? btn('clear-key',fallback?'恢复服务器密钥':'移除密钥','key-reset',i) : ''}
      </div>`
    }).join('')}</div>
    <p>密钥由 ChatLuna 保存，留空保留原值。Steam 密钥为 32 位十六进制字符。</p>
    ${window.isSecureContext?'':'<p class="key-warning">当前连接使用 HTTP。建议通过 HTTPS 或本机隧道填写密钥。</p>'}`
  }
  function presence(){
    if(!$('#presence'))return
    const active=['enable_user_online_notify','enable_user_offline_notify'].filter(value).map(k=>k.includes('_online_')?'上线':'下线')
    const modes=[]
    if(value('notify_send_text'))modes.push('文字')
    if(value('notify_send_image')&&value('enable_presence_image')&&value('image_render_style')==='glass')modes.push('图片')
    $('#presence').textContent=active.length?active.join('、')+'通知 · '+(modes.join(' + ')||'没有可用的发送方式'):'上下线通知均已关闭'
  }
  async function settings() {
    const r = await api('settings_get')
    fields = r.fields
    keyEditor = r.keyEditor
    const d = r.delivery, stats = d.counters
    return `<section class="gap"><div class="line gap"><h2>运行设置</h2>${btn('settings','保存修改','primary')}</div>
      <p class="settings-hint"><strong>图片字体 HarmonyOS Sans SC</strong> · Copyright 2021 Huawei Device Co., Ltd.<br>
      默认首次出图从华为下载约 52.2 MB。下载、复制或使用即表示接受华为字体许可。请在启用前阅读<a href="https://developer.huawei.com/consumer/cn/design/resource-V1/" target="_blank" rel="noopener noreferrer">官方字体包</a>中的 LICENSE.txt。不同意请在宿主中提前关闭字体下载并避免使用该字体。</p>
      ${keyFields(r)}
      <p id="presence"></p><p class="settings-hint">${esc(r.font)}。${keyEditor?'':'密钥请在宿主的插件设置中配置。'}接口地址、代理、字体下载、查价翻译模型和 QQ 应用凭据请在宿主的「插件设置」中配置。普通设置可恢复为宿主值。</p></section>
      <section class="gap"><div class="line gap"><h3>部署与投递</h3>${chip(({live:'按群推送',observe:'仅观察',pilot:managed?'授权群自动播报':single?'单群自动播报':'试点'})[d.mode] + (d.open?'':' · 自动投递关闭'),!d.open)}</div>
      <div class="row gap">${chip(r.rendererInstalled?'已安装渲染器':'无渲染器，按文字偏好降级',!r.rendererInstalled)}
      ${chip('待核验路由 '+d.unverified,d.unverified>0)}${d.unverifiedBindings?chip('未启用绑定 '+d.unverifiedBindings,true):''}</div>
      ${d.mode==='pilot'?`<p>选择 ${d.selected} 个目标，其中 ${d.missing} 个缺失或待核验，${d.split} 个玩家的主群和联动未完整纳入。${d.globalRankBlocked?'试点期间暂停全局榜。':''}</p>`:''}
      <p>累计确认 ${stats.confirmed||0} · 范围拦截 ${stats.suppressed||0} · 渲染失败 ${stats.renderFailed||0} · 结果待核 ${stats.uncertain||0} · 过期 ${stats.expired||0} · 队列溢出 ${stats.overflow||0} · 重试耗尽 ${stats.retryExhausted||0}</p>
      <p>${managed?'在「群与玩家」添加并核验群聊，在「推送」中按群启用监控和每日排行。':'在目标群添加玩家后发送 /steam on 开启推送，/steam off 暂停本群推送。'}</p></section>
      <section>${fields.map((f,i)=>`<div class="line item setting"><div><b>${esc(labels[f.key]||f.key)}</b> ${f.override?chip('已覆盖'):''}<small>${esc(notes[f.key] || f.key)}</small><small>${esc(f.key)}</small></div>
        <div class="row">${field(f.key,f.value,'')}${f.override?btn('reset','恢复','',i):''}</div></div>`).join('')}</section>`
  }
  async function qq() {
    const r = await api('qq_official_settings_get')
    fields = ['qq_official_enabled','qq_official_appid','qq_official_message_format','qq_official_callback_url','qq_menu_enabled','qq_menu_scope']
    return `<section class="gap"><div class="line gap"><h2>QQ 官方指令面板</h2>${chip(r.managed?'已关联面板':'尚未关联',!r.managed)}</div>
    <p>${esc(r.reason || '宿主应用与官方机器人匹配。请核对场景与目标，再手动同步。')} 宿主密钥${r.secretConfigured?'已配置':'未配置'}。回调与消息格式仅记录偏好。</p></section>
    <section class="gap"><div class="fields">${fields.map(k=>field(k,r[k])).join('')}</div>
    <p>已保存的回调地址以星号隐藏。原样提交保留，留空则清除。</p>
    <label>群 OpenID，每行一个，不能填写群号<textarea name="openids">${esc(r.qq_menu_group_openids.join('\n'))}</textarea></label>
    <div class="line"><h3>指令和说明</h3>${btn('cmd-add','添加指令')}</div><div id="cmd-list">${commandEditor(r.qq_menu_commands)}</div>
    <div class="line">${btn('resetqq','重置配置','danger')+btn('saveqq','保存配置','primary')}</div></section>
    <section><div class="line"><div><h3>面板操作</h3><p>${esc(r.manageReason||'操作使用已保存配置。未确认的外部请求请先人工核对。')}</p></div>
    <div class="row">${(r.reason?'':btn('同步','同步'))+(r.manageReason?'':btn('状态','查询状态')+(r.managed?btn('删除','删除面板','danger'):''))}</div></div></section>`
  }
  async function policy() {
    const r = await api('permissions_list')
    list=[]
    return permissions(r,list)
  }
  const safeImage=src=>/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(src)
  async function renderRank(frame) {
    const args=rangeArgs()
    const currentVersion=version
    try {
      const res=await send(id,'ssm.dashboard_rank_image',args)
      if (stopped || !frame.isConnected || res.version!==currentVersion || !safeImage(res.result?.image)) return
      const img=document.createElement('img')
      img.src=res.result.image
      img.alt=periods[period].label+'游戏时长排行榜'
      frame.replaceChildren(img)
      return img.src
    } catch { /* The text ranking remains usable without the optional renderer. */ }
  }
  let avatarClock=0
  async function loadAvatars() {
    for (const span of root.querySelectorAll('[data-avatar]')) {
      if(stopped||!span.isConnected)return
      if(span.firstElementChild)continue
      const delay=avatarClock-Date.now()
      if(delay>0) await new Promise(resolve=>setTimeout(resolve,delay))
      if(stopped||!span.isConnected)return
      avatarClock=Date.now()+350
      try {
        const res=await send(id,'ssm.player_avatar',{sid:span.dataset.avatar,group:selected})
        if(stopped||!span.isConnected)return
        if(safeImage(res.result?.image)){
          const img=document.createElement('img')
          img.src=res.result.image
          img.alt=''
          span.replaceChildren(img)
        }
      } catch { /* Retain the initial if the avatar is unavailable. */ }
    }
  }
  async function show() {
    generation++
    version = undefined
    $('#preview').replaceChildren()
    root.querySelectorAll('nav button').forEach(b=>b.classList.toggle('on',Number(b.dataset.i)===tab))
    $('#content').innerHTML = '<p>正在载入…</p>'
    if(single){
      $('#instance').value=id
      $('#instance').readOnly=true
      const { result:s }=await send(id,'health',{})
      managed=!!s.manageGroups
      $('nav [data-i="5"]').hidden=!managed
      const time=s.lastPoll?new Date(s.lastPoll).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai'}):'等待首次有效采样'
      $('#health').innerHTML=`<section class="line"><div><h3>常驻监控 · ${managed?s.targets+" 个授权群":"仅限指定群"}</h3><p>最近有效采样 ${esc(time)} · 已确认 ${s.confirmed} 条 · 待发 ${s.pending} 条 · 待核对 ${s.uncertain} 条</p></div>
        <div class="row">${chip(s.online?'机器人在线':'机器人离线',!s.online)}${chip(s.active&&s.monitor?'监控开启':'监控未开启',!s.active||!s.monitor)}${s.lastError?chip('玩家接口异常',true):''}</div></section>`
    }
    const html = await [overview,roster,bindings,push,settings,qq,policy,sessions,calendar][tab]()
    if(stopped)return
    $('#content').innerHTML = html
    if(single&&!managed)$('#content [data-action="scope"]')?.closest('section')?.remove()
    if(tab===4)presence()
    const frame=$('#rank-image')
    rankTask=frame?.querySelector('.item')?renderRank(frame):undefined
    void loadAvatars()
  }
  function picture(src) {
    if (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(src)) {
      $('#preview').replaceChildren()
      return notice(($('#notice').textContent + '  没有可用图片。').trim())
    }
    const img = document.createElement('img')
    img.src = src
    img.alt = 'Steam 图片预览'
    $('#preview').replaceChildren(img)
    img.scrollIntoView({block:'nearest'})
  }
  const collect = names => Object.fromEntries(names.map(k=>[k,value(k)]))
  async function save(op, data, question) {
    if (question && !confirm(question)) return
    let result = await api(op, data, true)
    if (result?.confirm) {
      if (!confirm(result.message)) return
      result = await api(op,{...data,confirm:result.confirm},true)
    }
    if (op==='qq_menu' && /qq菜单删除 [a-f0-9]{8}$/.test(result)) {
      if (!confirm(result.split('，')[0]+'，确认继续？')) return
      result = await api(op,{...data,confirm:result.slice(-8)},true)
    }
    if(result?.group) { selected=result.group;page=1;query='' }
    if(op==='groups_delete_group'){selected='';page=1;query=''}
    if(op==='groups_add'||op==='groups_import_batch'){page=1;query=''}
    await show()
    notice(Array.isArray(result) ? result.map(r=>'第 '+(r.index+1)+' 项 · '+(r.error || r.type)).join('\n') : typeof result==='string'?result:result?.message||'已保存。')
  }
  async function connect(choice) {
    generation++
    const previous = id
    id = ''
    version = keyEditor = person = chosen = timeline = heatData = activityData = rankTask = undefined
    list = []; groups = []; fields = []; game = []
    selected = query = ''
    globalRank = false
    page = zoom = 1
    period = 2
    heatDays = 30
    avatarClock = 0
    $('#preview').replaceChildren()
    $('#content').replaceChildren()
    $('nav').hidden = true
    let message = ''
    if (choice) {
      picker.select(choice)
      id = choice
    } else {
      const result = await picker.refresh(previous)
      if (stopped) return
      id = result.id
      message = result.message
    }
    if (!id) return notice(message)
    if (id !== previous) tab = 0
    await show()
    if (stopped) return
    $('nav').hidden = false
    picker.remember(id)
    if (message) notice(message)
  }
  async function act(action,i,bindingIndex) {
    const item = list[i]
    if (action === 'refresh') {
      if (picker) return connect()
      const next = $('#instance').value.trim()
      if (!/^[a-zA-Z0-9_-]{1,48}$/.test(next)) throw Error('实例标识无效。')
      id = next
      selected = query = ''
      page = 1
      return show()
    }
    if ($('#instance').value.trim() !== id) throw Error('实例已更改，请先刷新。')
    if (action==='tab') {
      tab=i;page=1;query='';person=chosen=undefined
      if (tab===1 && single && !selected && groups.length===1) selected=groups[0].id
      return show()
    }
    if (action==='filter') {
      selected=value('group')
      person=chosen=undefined
      query='';game=[]
      page=1
      return show()
    }
    if (action==='period') { period=i; game=[]; return show() }
    if(action==='game-filter'||action==='game-reset'){
      const g=[...new Set(timeline.rows.map(gameKey))][i]
      game=action==='game-reset'?[]:game.includes(g)?game.filter(x=>x!==g):[...game,g]
      $('#content').innerHTML=gantt(timeline,groupSelect(true),period,game,zoom)
      return
    }
    if (action==='player-heat') {
      person={sid:item.sid,name:item.name}
      if(tab!==8) heatDays=90
      tab=8;chosen=undefined
      return show()
    }
    if(action==='heat-date'){
      const scroll=$('.calendar').scrollTop,open=$('#content section:last-child details').open
      chosen=heatData.daily[i].date
      $('#content').innerHTML=renderHeat()
      $('.calendar').scrollTop=scroll
      $('#content section:last-child details').open=open
      void loadAvatars()
      return
    }
    if(action==='all-heat'){ person=chosen=undefined;return show() }
    if (action==='prev'||action==='next') { page+=action==='prev'?-1:1; return show() }
    if (action==='rank' && tab===0) return picture(await rankTask || (await api('dashboard_rank_image',rangeArgs())).image)
    if (action==='toggle-group') {
      const form=$('#group-form')
      form.hidden=!form.hidden
      if(!form.hidden)form.querySelector('input').focus()
      return
    }
    if (action==='toggle-add'||action==='toggle-batch') {
      const form=$('#player-form'), batch=action==='toggle-batch'
      form.hidden=!form.hidden && form.dataset.mode===action
      form.dataset.mode=action
      $('#single-options').hidden=batch
      $('#batch-options').hidden=!batch
      form.querySelector('textarea').rows=batch?5:1
      form.querySelector('button').textContent=batch?'确认导入':'确认添加'
      if(!form.hidden)form.querySelector('textarea').focus()
      return
    }
    if (action==='choose-group') {
      selected=groups[i]?.id||''
      page=1;query=''
      return show()
    }
    if (action==='bind-user') {
      const group=groups.find(g=>g.id===selected)
      const user=prompt('为 '+item.name+' 添加平台账号，保存后立即生效。')
      if(user){
        const nickname=prompt('填写绑定昵称（选填）','')
        if(nickname!==null)return save('bindings_add',{platform:group.platform,selfId:group.selfId,user,nickname,sid:item.sid,group:selected})
      }
      return
    }
    if(action==='edit-user'){
      const b=item.bindings[bindingIndex]
      if(b.verified===false)return save('bindings_update',{...b,sid:item.sid,group:selected})
      const nickname=prompt('修改绑定昵称',b.nickname||'')
      if(nickname!==null)return save('bindings_update',{...b,nickname,sid:item.sid,group:selected})
      return
    }
    if(action==='unbind'){
      const b=item.bindings[bindingIndex]
      return save('bindings_delete',{...b,sid:item.sid},'解除 '+item.name+' 与账号 '+b.user+' 的绑定？此操作对该机器人的所有群生效。')
    }
    if (action==='names')return save('groups_names',{refresh:true})
    if (action==='newgroup') return save('groups_add_group',collect(managed?['channelId']:['platform','selfId','channelId','guildId']))
    if (action==='delgroup') return save('groups_delete_group',{group:selected})
    if (action==='group-monitor') {
      const group=groups.find(g=>g.id===selected)
      return save('push_update',{group:selected,monitor:!group.monitor},
        (group.monitor?'暂停监控并结束本群进行中的跟踪':'开启监控并允许自动通知')+' · '+group.name+'（'+group.channelId+'）？')
    }
    if (action==='search') { query=value('query');page=1;return show() }
    if (action==='add') {
      const batch=$('#player-form').dataset.mode==='toggle-batch',input=value('ids')
      const account=user=>user==='-'?'':user
      const ids=!batch?[{sid:input,user:account(value('account')),nickname:value('alias')}]:value('format')==='rows'?
        input.split(/\r?\n/).map(x=>x.trim()).filter(x=>x&&!x.startsWith('#')).map(x=>{
          const [sid,user,...rest]=x.split(/\s+/)
          return {sid,user:account(user),nickname:rest.join(' ')}
        }):input.split(/[\s,，]+/).filter(Boolean)
      if(!input||!ids.length||ids.length>100)throw Error('请填写 1–100 个玩家标识。')
      const group=groups.find(g=>g.id===selected)
      return save(batch?'groups_import_batch':'groups_add',{...(batch?{ids}:ids[0]),group:selected},'向 '+group.name+' 添加 '+ids.length+' 位玩家？已在其他群监控的玩家将添加为联动。')
    }
    if (action==='remove') return save('groups_delete',{group:selected,sid:item.sid},'移除 '+item.name+'？最后一条订阅将清除绑定和游戏库，历史保留。')
    if (action==='detail') {
      const r=await api('player_info',{sid:item.sid,group:selected})
      const stamp=t=>t?new Date(t).toLocaleString('zh-CN',{timeZone:r.zone}):'暂无记录'
      $('#preview').innerHTML=`<section class="gap"><div class="line"><div class="row">${avatar(r)}<b>${esc(r.name)}</b>${status(r)} ${esc(r.title)}</div>
        <a href="https://steamcommunity.com/profiles/${esc(r.sid)}" target="_blank" rel="noopener noreferrer">Steam 资料 ↗</a></div>
        <p>今日 ${duration(r.today)} · 累计 ${duration(r.total)} · ${r.games.length} 款游戏 · ${r.sessions} 段会话</p>
        <p>首次游玩 ${stamp(r.first)} · 最近游玩 ${stamp(r.last)} · 游戏库同步 ${stamp(r.synced)}</p>
        <div class="scroll">${r.games.map(g=>`<div class="line item">${esc(g.title)}<b>${duration(g.minutes)}</b></div>`).join('')}</div>
        ${btn('player-heat','查看贡献日历','',i)}</section>`
      $('#preview').scrollIntoView({block:'nearest'})
      void loadAvatars()
      return
    }
    if (action==='remark' || action==='editbind') {
      if (action==='editbind' && item.verified===false) return save('bindings_update',item)
      const remark=action==='remark'
      const nickname=prompt('填写备注或绑定昵称',remark?item.remark:item.nickname)
      if (remark && item.remark && nickname==='') return save('bindings_delete',{sid:item.sid,type:'remark'},'清除该玩家的备注？')
      if (nickname) return save(remark&&!item.remark?'bindings_add':'bindings_update',remark?{sid:item.sid,type:'remark',nickname}:{...item,nickname})
    }
    if (action==='bind') return save('bindings_add',collect(['platform','selfId','user','sid','nickname']))
    if (action==='delbind') return save('bindings_delete',item,'确认删除 '+item.nickname+' 的记录？')
    if (action==='link') { tab=1;page=1;query='';selected=item.id;return show() }
    if (['rank','monitor','achievement'].includes(action)) return save('push_update',{group:item.id,[action]:!item[action]},'确认更改 '+item.name+' 的推送设置？')
    if(action==='preview-push'){
      $('#preview').replaceChildren()
      const args={group:globalRank?'':item.id,days:1,offset:-1}
      const r=await api('dashboard_stats',args)
      if(!r.ranked)return notice('昨日暂无游玩记录。')
      const {image,renderFailed}=await api('dashboard_rank_image',args)
      if(safeImage(image))return picture(image)
      return notice((renderFailed?'图片生成失败，以下为文字排名。\n':'')+r.ranking.join('\n'))
    }
    if(action==='push-time')return save('settings_update',{patch:collect(['rank_push_hour','rank_push_minute'])})
    if (action==='scope') return save('push_rank_scope',{globalRank:!globalRank,acknowledge:true},globalRank?'恢复各群独立排行？':'确认将全部监控玩家的游戏时长跨群共享到每一个订阅群？')
    if (action==='clear-key' && keyEditor) {
      const key=services[i]+'_api_key', el=$('#'+key)
      const reset=single&&i===0
      el.disabled=!el.disabled
      el.value=''
      el.placeholder=el.disabled?(reset?'保存后恢复服务器密钥':'保存后移除密钥'):'输入新密钥以替换'
      $('[data-action="clear-key"][data-i="'+i+'"]').textContent=el.disabled?'撤销':reset?'恢复服务器密钥':'移除密钥'
      return
    }
    if (action==='settings') {
      const patch={}
      for (const f of fields) if (value(f.key)!==f.value) patch[f.key]=value(f.key)
      const keys={}
      if (keyEditor) for (const service of services) {
        const key=service+'_api_key'
        if ($('#'+key).disabled) keys[key]=null
        else if (value(key)) keys[key]=value(key)
      }
      const ordinary=Object.keys(patch).length>0
      if (!Object.keys(keys).length) return ordinary?save('settings_update',{patch}):notice('设置没有变化。')
      if (keys.steam_api_key && !/^[a-f0-9]{32}$/i.test(keys.steam_api_key)) {
        $('#steam_api_key').focus()
        return notice('Steam Web API Key 应为 32 位十六进制字符。',true)
      }
      const removed=Object.keys(keys).filter(k=>keys[k]===null).map(k=>labels[k])
      if (removed.length && !confirm('确认移除已保存的 '+removed.join('、')+'？')) return
      if (ordinary) await api('settings_update',{patch},true)
      try {
        await api('credentials_update',{patch:keys,revision:keyEditor.revision},true)
      } catch (e) {
        return notice((ordinary?'普通设置已保存。':'')+(e.message || '密钥保存失败，请刷新后重试。'),true)
      }
      root.querySelectorAll('.key-field input').forEach(el=>el.value='')
      await show()
      return notice(ordinary?'设置和服务密钥已保存。':'服务密钥已保存。')
    }
    if (action==='reset') return save('settings_update',{patch:{[fields[i].key]:null}})
    if(action==='permission')return save('permissions_update',{command:item,permission:value('permission-'+i)})
    if(action.startsWith('cmd-')){
      const rows=commandRows(root)
      if(action==='cmd-add'){
        if(rows.length>=20)throw Error('最多配置 20 条指令。')
        rows.push({command:'',description:''})
      }else if(action==='cmd-remove')rows.splice(i,1)
      else rows.splice(i+(action==='cmd-up'?-1:1),0,rows.splice(i,1)[0])
      $('#cmd-list').innerHTML=commandEditor(rows)
      if(action==='cmd-add')$('.menu-row:last-child input').focus()
      return
    }
    if (action==='resetqq') return save('qq_official_settings_reset',{},'重置插件内的 QQ 设置？')
    if (action==='saveqq') {
      const patch=collect(fields)
      patch.qq_menu_group_openids=value('openids').split(/[\n,，]/).map(x=>x.trim()).filter(Boolean)
      patch.qq_menu_commands=commandRows(root)
      return save('qq_official_settings_update',{patch})
    }
    if (['同步','状态','删除'].includes(action)) return save('qq_menu',{action},action==='同步'?'确认同步已保存配置到 QQ 官方面板？':'')
    if (action==='cover') return picture((await api('game_cover',{appid:value('appid'),vertical:value('orientation')==='vertical'})).image)
    if (action.startsWith('test_')) {
      notice('正在测试…')
      const r=await api(action,{...collect(['sid','appid']),extended:true,vertical:value('orientation')==='vertical'})
      $('#preview').innerHTML=testReport(r)
      if(safeImage(r.image)){
        const img=document.createElement('img')
        img.alt=''
        img.src=r.image
        $('#preview .portrait').replaceChildren(img)
      }
      notice(r.message || (r.ok?'连接正常。':'未获取到有效数据。'),!r.ok)
    }
  }
  async function run(fn) {
    if (busy || stopped) return
    busy = true
    picker?.lock(true)
    notice()
    try { await fn() } catch (e) {
      notice(e.message || '无法完成请求，请检查登录、实例与权限。', true)
      if (!stopped && $('#content').textContent==='正在载入…') $('#content').textContent='请刷新重试。'
    } finally { busy = false; picker?.lock(false) }
  }
  const ctl = new AbortController()
  root.addEventListener('toggle',async e=>{
    const slot=e.target.open&&e.target.querySelector('[data-cover]')
    if(!slot||slot.childNodes.length)return
    slot.textContent='正在加载封面…'
    try{
      const r=await send(id,'ssm.game_cover',{appid:slot.dataset.cover})
      if(!safeImage(r.result?.image))throw Error()
      const img=document.createElement('img')
      img.alt='游戏封面'
      img.src=r.result.image
      slot.replaceChildren(img)
    }catch{slot.replaceChildren()}
  },{capture:true,signal:ctl.signal})
  root.addEventListener('click', e=>{
    const b=e.target.closest('[data-action]')
    if (b) run(()=>act(b.dataset.action, Number(b.dataset.i),Number(b.dataset.binding)))
  },{signal:ctl.signal})
  root.addEventListener('change', e=>{
    if (picker && e.target === $('#instance')) return run(()=>connect(e.target.value))
    if(tab===4)presence()
    if (e.target.name==='group') run(()=>act('filter'))
    if (e.target.name==='heatdays') run(()=>{heatDays=Number(e.target.value);chosen=undefined;return show()})
    if (['game','zoom'].includes(e.target.name)) run(()=>{
      if(e.target.name==='zoom')zoom=Number(e.target.value)
      else game=e.target.value?[e.target.value]:[]
      $('#content').innerHTML=gantt(timeline,groupSelect(true),period,game,zoom)})
  },{signal:ctl.signal})
  run(picker ? () => connect() : show)
  return () => { stopped = true; ctl.abort(); root.replaceChildren() }
}
