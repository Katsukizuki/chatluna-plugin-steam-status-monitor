import { avatar, btn, chip, empty, esc, status } from './ui'

function row(player,i,group) {
  const bindings=player.bindings.map((b,j)=>`<div class="account"><button data-action="edit-user" data-i="${i}" data-binding="${j}" class="subtle" title="${b.verified?'修改账号昵称':'直接绑定'}">${esc(b.user)}${b.nickname && b.nickname!=='*'?' · '+esc(b.nickname):''}${b.verified?'':' · 点击绑定'}</button>
    <button data-action="unbind" data-i="${i}" data-binding="${j}" class="danger" title="解除绑定" aria-label="解除 ${esc(b.user)} 的绑定">×</button></div>`).join('')
  return `<div class="player-row">
    <div class="player-name">${avatar(player)}<div><b>${esc(player.name)}</b>
      <small>${esc(player.sid)}</small>${group && player.primary!==group.id?chip('联动'):''}</div></div>
    <div>${bindings||(group?.verified?btn('bind-user','添加绑定','subtle',i):'—')}</div>
    <div>${btn('remark',player.remark||'添加备注','subtle',i)}</div>
    <div>${status(player)}${player.title?'<small>'+esc(player.title)+'</small>':''}</div>
    <div class="row">${btn('detail','详情','',i)}${group?btn('remove','移除','danger',i):''}</div></div>`
}

export function rosterView({groups,selected,query,managed,single,result,pager,field,selector}) {
  const group=groups.find(g=>g.id===selected)
  const canManage=!single||managed
  return `<div class="line gap"><h2>群聊管理</h2><div class="row">${chip(groups.length+' 个群')}
    ${managed?btn('names','刷新群名'):''}${canManage?btn('toggle-group','添加群聊','primary'):''}</div></div>
    ${canManage?`<section id="group-form" hidden class="gap">
      ${managed?`<div class="line"><label>QQ 群号　<input name="channelId" inputmode="numeric" maxlength="12" placeholder="输入机器人已加入的群号"></label>
        ${btn('newgroup','核验并添加','primary')}</div><p>使用当前 OneBot 账号核验。添加后监控和每日排行默认关闭。</p>`:
      `<div class="fields">${field('platform','','平台')+field('selfId','','机器人 ID')+field('channelId','','频道 ID')+field('guildId','','群 / 服务器 ID')}</div>
       <div class="line"><p>新路由初始停用，需在目标群内核验。</p>${btn('newgroup','确认添加','primary')}</div>`}</section>`:''}
    <div class="group-grid"><section class="group-rail">
      <button class="group-pick ${!selected?'picked':''}" data-action="choose-group" data-i="-1">全部玩家</button>
      ${groups.map((g,i)=>`<button class="group-pick ${g.id===selected?'picked':''}" data-action="choose-group" data-i="${i}"><b>${esc(g.name)}</b>
        <small>${esc(g.channelId)} · ${g.count} 人</small><small>${g.verified?g.monitor?'监控开启':'监控关闭':'待核验'}</small></button>`).join('')}</section>
    <section class="players"><div class="line gap"><div><h3>${group?esc(group.name):'全部玩家'}</h3>
      ${group?`<small>${esc(group.channelId)} · ${group.count} 人 · ${group.verified?'已核验':'待核验'}</small>`:''}</div>
      <div class="row">${group?btn('toggle-add','添加玩家','primary')+btn('toggle-batch','批量导入')+
        (managed?btn('group-monitor',group.monitor?'暂停监控':'开启监控'):'')+
        (canManage?btn('delgroup','删除群聊','danger'):''):''}</div></div>
      ${group && !single?`<p class="gap">群路由键 <code>${esc(group.id)}</code></p>`:''}
      ${group?`<div id="player-form" class="gap" hidden>
      <label>SteamID64、好友码或 Steam 社区资料链接<textarea name="ids" placeholder="输入玩家标识"></textarea></label>
      <div id="single-options" class="fields">${field('account','','绑定账号（选填）')+field('alias','','昵称或备注（选填）')}</div>
      <label id="batch-options" hidden>导入格式 <select name="format"><option value="ids">仅玩家标识，空格、逗号或换行分隔</option><option value="rows">每行一位玩家，格式为 玩家标识 [账号] [昵称]</option></select></label>
      <p>填写平台账号后立即绑定，昵称可选。仅写备注时账号填 - 。按行导入时可用 # 开头写注释。</p>
      <div class="line"><p>每次最多 100 项，其他群已有的玩家会联动。</p>${btn('add','确认导入','primary')}</div></div>`:''}
      <div class="row search gap">${single?'':selector}<input name="query" placeholder="查找玩家、账号或 SteamID64" value="${esc(query)}">${btn('search','查找')}</div>
      <div class="player-row headings"><span>玩家</span><span>绑定账号</span><span>备注</span><span>状态</span><span>操作</span></div>
      ${result.rows.map((p,i)=>row(p,i,group)).join('')||empty(group?'暂无匹配的玩家，可添加或批量导入。':'请选择或添加群聊。')}
      ${pager(result)}</section></div>`
}
