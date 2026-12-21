import { esc,btn,chip,option,avatar } from './ui'

export function commandEditor(rows){
  return rows.map((row,i)=>`<div class="menu-row">
    <input aria-label="指令 ${i+1}" maxlength="100" placeholder="/steam rank" value="${esc(row.command)}">
    <input aria-label="说明 ${i+1}" maxlength="100" placeholder="指令说明" value="${esc(row.description)}">
    <div class="row">${i?btn('cmd-up','上移','',i):''}${i+1<rows.length?btn('cmd-down','下移','',i):''}${btn('cmd-remove','移除','danger',i)}</div>
    </div>`).join('')
}
export function commandRows(root){
  return Array.from(root.querySelectorAll('.menu-row'),row=>{
    const [command,description]=Array.from(row.querySelectorAll('input'),el=>el.value.trim())
    return {command,description}
  })
}
export function permissions(r,keys){
  return `<section class="gap"><h3>权限来源 · ${esc(r.source)}</h3><p>${esc(r.reason)}</p>
    ${['member','admin'].map((type,k)=>`<details><summary>${k?'管理员 · 等级 '+r.level:'成员'}（${r[type].filter(x=>x!=='在干嘛').length}）</summary>
    ${r[type].filter(x=>x!=='在干嘛').map(cmd=>{
      const index=keys.push(cmd)-1,rule=r.rules?.[cmd]||'default'
      return `<div class="line item"><b>${esc(cmd==='steamwho'?'steamwho / 在干嘛':cmd)}</b><div class="row">
        <select name="permission-${index}" aria-label="${esc(cmd)} 权限">${option('default',k?'默认管理员':'默认成员',rule)}
        ${!k||rule==='admin'?option('admin','仅管理员',rule):''}${option('disabled','停用',rule)}</select>
        ${btn('permission','应用','',index)}</div></div>`
    }).join('')}</details>`).join('')}</section>
    <section><h3>连接诊断</h3><div class="row gap">${btn('test_steam','测试 Steam 连接')}<input name="sid" placeholder="SteamID64、好友码或资料链接">${btn('test_steamid','检查玩家')}</div>
    <div class="row"><input name="appid" placeholder="游戏 AppID"><select name="orientation" aria-label="封面方向"><option value="horizontal">横版</option><option value="vertical">竖版</option></select>${btn('test_cover','测试封面')+btn('cover','查看封面')}</div></section>`
}
export function testReport(r){
  if(r.checks)return `<section>${r.checks.map(check=>`<div class="line item"><b>${esc(check.label)}</b>${chip(check.result,check.result!=='正常')}</div>`).join('')}</section>`
  if(!r.ok)return ''
  if(r.sid)return `<section class="row">${avatar(r)}<b>${esc(r.name)}</b>${esc(r.sid)} ${chip(r.status)} ${esc(r.game)} ${chip(r.watched?'已监控':'未监控')}</section>`
  return `<section>封面数据 ${(r.size/1024).toFixed(1)} KB</section>`
}
