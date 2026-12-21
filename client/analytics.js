import { avatar, btn, chip, duration, empty, esc, option, status } from './ui'

export const periods = [
  { label:'今天',days:1,offset:0 }, { label:'昨天',days:1,offset:-1 },
  { label:'一周',days:7,offset:0 }, { label:'一个月',days:30,offset:0 },
]
const palette=['#177baf','#18a288','#e7a335','#a178cf','#da6070','#47becd','#eb8261','#688bd5','#cc70a8','#8899a8']
const clock = m => String(Math.floor(m/60)).padStart(2,'0') + ':' + String(m%60).padStart(2,'0')
const periodTabs = index => `<div class="segments" role="group" aria-label="统计区间">${periods.map((p,i)=>
  `<button data-action="period" data-i="${i}" aria-pressed="${index===i}">${p.label}</button>`).join('')}</div>`
const range = ({dates,zone}) => `${esc(dates[0])}${dates.length>1?' 至 '+esc(dates.at(-1)):''} · ${esc(zone)} · 04:00 换日`
const head = (title,data,selector,index) => `<div class="line gap"><div><h2>${title}</h2><p>${range(data)}</p></div>
  <div class="row">${selector}${periodTabs(index)}</div></div>`
function chart(rows,dense=false) {
  const max=Math.max(1,...rows.map(r=>r.value))
  return `<div class="chart ${dense?'dense':''}">${rows.map(r=>`<i title="${esc(r.label)}" style="height:${100*r.value/max}%"></i>`).join('')}</div>`
}

function popularity(stats) {
  if(!stats.topGames.length)return empty('所选时段暂无游戏记录')
  const sum=stats.topGames.reduce((n,g)=>n+g.minutes,0)
  let from=0
  const slices=stats.topGames.map((g,i)=>{
    const start=from
    from+=100*g.minutes/(sum||1)
    return `${palette[i]} ${start}% ${from}%`
  })
  return `<div class="donut" style="background:conic-gradient(${slices.join(',')})">
    <div><strong>${(sum/60).toFixed(1)}</strong><small>累计小时</small></div></div>
    <div class="game-legend">${stats.topGames.map((g,i)=>`<details><summary><i style="background:${palette[i]}"></i><span>${esc(g.title)}<small>${g.count?g.count+' 人 · ':''}${duration(g.minutes)}</small></span>
    <b>${+(100*g.minutes/(sum||1)).toFixed(2)}%</b></summary>${g.appid?`<div data-cover="${esc(g.appid)}" class="cover-slot"></div>`:''}${(g.players||[]).map(p=>`<div class="line muted"><span>${esc(p.name)}</span><span>${duration(p.minutes)}</span></div>`).join('')}</details>`).join('')}</div>`
}

export function dashboard(stats,selector,index,daily) {
  const metrics=[['监控群聊',stats.groups],['监控玩家',stats.players],['今日活跃',stats.todayActive],['账号绑定',stats.bindings]]
  return head('游玩概览',stats,selector,index)+`
    <div class="cards">${metrics.map(([k,n],i)=>`<section class="metric" style="--bar:${palette[i]}"><p>${k}</p><strong>${n}</strong></section>`).join('')}</div>
    <div class="cols insights"><section><div class="line gap"><h3>玩家排行</h3>${stats.ranked?btn('rank','生成榜单图片'):''}</div>
      <div class="rank-frame" id="rank-image">${stats.ranking.map(v=>`<div class="item">${esc(v)}</div>`).join('')||empty('所选时段暂无结算记录')}</div>
      ${stats.ranked>25?'<p>显示前 25 位，共 '+stats.ranked+' 位玩家。</p>':''}</section>
      <section><div class="line gap"><h3>热门游戏</h3>${chip('时长占比')}</div>${popularity(stats)}</section></div>
    <section class="gap"><div class="line gap"><h3>玩家状态</h3>${chip('在线 '+stats.online+' 人 · 游戏中 '+stats.playing+' 人')}</div>
      <div class="player-cards">${stats.roster.map((p,i)=>`<button data-action="player-heat" data-i="${i}">${avatar(p)}
        <span><b>${esc(p.name)}</b>${p.title?`<small class="game-now">🎮 ${esc(p.title)}</small>`:status(p)}</span></button>`).join('')||empty('请在「群与玩家」添加玩家')}</div></section>
    <section><div class="line"><h3>每日游玩时长</h3>${chip('峰值 '+duration(Math.max(...daily.map(d=>d.minutes))))}</div>
      ${chart(daily.map(d=>({value:d.minutes,label:d.date+' · '+duration(d.minutes)})))}
      <div class="line muted"><span>${daily[0].date}</span>${daily.length>1?'<span>'+daily.at(-1).date+'</span>':''}</div></section>`
}

export const gameKey = row => row.appid ? String(row.appid) : 'title:' + row.title

export function gantt(data,selector,index,filter,zoom=1) {
  const games=new Map(), titles=new Map()
  for (const r of data.rows) {
    const key=gameKey(r)
    if (!titles.has(r.title)) titles.set(r.title,new Set())
    titles.get(r.title).add(key)
    if (!games.has(key)) games.set(key,{key,appid:r.appid,color:palette[games.size%palette.length],minutes:0})
    const game=games.get(key)
    if (game.title && game.title!==r.title) game.renamed=true
    game.title=r.title
    game.minutes+=(r.end-r.start)/60000
  }
  const choices=[...games.values()]
  const name=g=>g.appid && (g.renamed || titles.get(g.title).size>1) ? g.title+' · AppID '+g.appid : g.title
  const color=r=>games.get(gameKey(r)).color
  const active=Array.isArray(filter)?filter:filter?[filter]:[]
  const rows=active.length?data.rows.filter(r=>active.includes(gameKey(r))):data.rows
  const players=new Map()
  for(const r of rows){
    if(!players.has(r.sid))players.set(r.sid,[])
    players.get(r.sid).push(r)
  }
  const stamp=time=>new Date(time).toLocaleString('zh-CN',{timeZone:data.zone,month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  const label=r=>`${r.name} · ${r.title}　${stamp(r.start)} — ${r.active?'进行中':stamp(r.end)}　${duration((r.end-r.start)/60000)}`
  const pct=t=>100*t/(data.end-data.start)
  return head('游玩甘特图',data,selector,index)+`<section class="gap"><div class="line gap"><h3>游玩时间线</h3>
    <div class="row"><select name="zoom" aria-label="时间轴缩放">${[1,2,4,8].map(n=>option(n,n+'×',zoom)).join('')}</select><select name="game" aria-label="筛选游戏">${option('','全部游戏',active.length===1?active[0]:'')}${choices.map(g=>option(g.key,name(g),active.length===1?active[0]:'')).join('')}</select></div></div>
    <div class="row gap">${choices.length?btn('game-reset','重置筛选'):''}${choices.map((g,i)=>`<button data-action="game-filter" data-i="${i}" class="${active.includes(g.key)?'active':''}" aria-pressed="${active.includes(g.key)}"><i class="dot" style="background:${g.color}"></i>${esc(name(g))} · ${duration(g.minutes)}</button>`).join('')}</div>
    <p>${players.size} 位玩家 · ${rows.length} 段会话 · 合计 ${duration(rows.reduce((n,r)=>n+(r.end-r.start)/60000,0))}${data.total>data.rows.length?' · 仅展示最近 500 段':''}</p>
    <div class="gantt-scroll"><div class="timeline" style="width:${zoom*100}%">
    <div class="lane"><b>玩家</b><div class="line muted">${[0,1,2,3,4].map(i=>`<span>${stamp(data.start+i*(data.end-data.start)/4)}</span>`).join('')}</div></div>
    ${[...players.values()].map(segments=>`<div class="lane"><b>${esc(segments[0].name)}</b><div class="intervals">${segments.map(r=>`<i title="${esc(label(r))}" style="background:${color(r)};left:${pct(r.start-data.start)}%;width:${pct(r.end-r.start)}%"></i>`).join('')}</div></div>`).join('')}
    </div></div>${rows.length?'':empty('所选时段暂无会话明细')}</section>
    <section><h3>会话明细</h3><div class="scroll">${rows.slice().reverse().map(r=>`<div class="line item"><b><i class="dot" style="background:${color(r)}"></i>${esc(r.name)} · ${esc(r.title)}</b>${r.appid?`<small>AppID ${esc(r.appid)}</small>`:''}<small>${stamp(r.start)} — ${r.active?'进行中':stamp(r.end)} · ${duration((r.end-r.start)/60000)}</small></div>`).join('')||empty('暂无明细')}</div></section>`
}

function contribution(players,rows) {
  return rows.map((r,i)=>{
    const p=players.get(r.sid)
    return `<button class="contributor" data-action="player-heat" data-i="${p.index}"><em>${i+1}</em><b class="row">${avatar(p)}${esc(p.name)}</b><span>${duration(r.minutes)}</span></button>`
  }).join('')||empty('暂无游玩记录')
}
export function heatmap(data,activity,selector,person,chosen) {
  const {daily,players}=data
  const games=data.games||[],topGames=games.slice(0,9)
  if(games.length>9)topGames.push({title:'其他',minutes:games.slice(9).reduce((n,g)=>n+g.minutes,0)})
  const names=new Map(players.map((p,index)=>[p.sid,{...p,index}]))
  const max=Math.max(1,...daily.map(r=>r.minutes))
  const focus=daily.find(r=>r.date===chosen)||daily.findLast(r=>r.minutes>0)||daily.at(-1)
  const total=daily.reduce((n,d)=>n+d.minutes,0)
  const gameStats=games=>games?.length?`<div class="scroll">${games.map(g=>`<div class="line item"><b>${esc(g.title)}</b><span>${duration(g.minutes)}</span></div>`).join('')}</div>`:''
  const first=(new Date(daily[0].date+'T00:00:00Z').getUTCDay()+6)%7
  return `<div class="line gap"><div><h2>${person?avatar(players[0]||person):''}${person?esc(person.name)+'的贡献日历':'活跃热力图'}</h2>
    <p>${daily[0].date} 至 ${daily.at(-1).date} · ${esc(data.zone)} · 04:00 换日</p></div>
    <div class="row">${person?btn('all-heat','返回全部玩家'):''}${selector}<select name="heatdays" aria-label="热力图区间">${[7,30,90,180,366].map(n=>option(n,n===180?'半年（180 天）':n===366?'一年（366 天）':'最近 '+n+' 天',daily.length)).join('')}</select></div></div>
    <div class="cols"><section><div class="line gap"><h3>每日活跃日历</h3>${chip('活跃 '+daily.filter(r=>r.minutes>0).length+' 天 · '+duration(total))}</div>
      <div class="calendar ${daily.length>90?'long-calendar':''}">${[...'一二三四五六日'].map(k=>'<small>'+k+'</small>').join('')}
        ${daily.map((r,i)=>`<button aria-pressed="${r===focus}" title="${r.date} · ${duration(r.minutes)}" class="level-${Math.ceil(5*r.minutes/max)}" style="${i===0?'grid-column:'+(first+1):''}" data-action="heat-date" data-i="${i}">${r.date.endsWith('01')||i===0?r.date.slice(5).replace('-','/'):Number(r.date.slice(-2))}</button>`).join('')}</div>
      <p>日均 ${duration(total/daily.length)}。颜色越深，游玩时长越长。点击日期查看当天贡献。</p></section>
      <section><div class="line gap"><h3>${focus.date}</h3>${chip(duration(focus.minutes))}</div>
        <div class="scroll">${contribution(names,focus.contributors)}</div>${gameStats(focus.games)}</section></div>
    <section class="gap">${person?'<h3>游戏占比</h3>'+popularity({topGames}):'<h3>周期贡献排行</h3><div class="scroll">'+contribution(names,players)+'</div>'}</section>
    <section><details open><summary><b>各时段平均游玩人数</b>　${chip('峰值 '+Math.max(...activity.buckets.map(b=>b.peak))+' 人')}</summary>
    <p>最近 ${activity.days} 天，按自然日计算，每 10 分钟去重，仅含已结束会话</p>
    ${chart(activity.buckets.map(b=>({value:b.average,label:clock(b.minute)+' · 平均 '+b.average+' 人，峰值 '+b.peak+' 人'})),true)}
    <div class="line muted"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div></details></section>`
}
