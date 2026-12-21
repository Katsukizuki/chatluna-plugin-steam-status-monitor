export const esc = x => String(x ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
export const btn = (action, title, cls = '', i = '') => `<button type="button" data-action="${action}" data-i="${i}" class="${cls}">${esc(title)}</button>`
export const empty = title => `<p class="empty">${esc(title)}</p>`
export const chip = (title, warn = false) => `<span class="chip ${warn ? 'amber' : ''}">${esc(title)}</span>`
export const option = (value, title, selected) => `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(title)}</option>`

export const duration = minutes => minutes >= 60 ? (minutes/60).toFixed(1)+' 小时' : +minutes.toFixed(1)+' 分钟'
export const avatar = p => `<span class="portrait" ${p.hasAvatar?'data-avatar="'+esc(p.sid)+'"':''}>${esc([...p.name][0]||'·')}</span>`
export const status = p => `<span class="state ${p.status==='游戏中'?'playing':p.status==='在线'?'online':''}">${esc(p.status)}</span>`
