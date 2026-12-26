import type { Card, PlayerRow } from '../../../core/src/state'
import { decimal, duration } from '../format'
import { type Art, blue, fit, gold, green, subtle, Svg } from './svg'

const segments = ['#66c0f4', '#a4d007', '#ed9f27', '#af77dd', '#d4537e', '#5ecaa5', '#f0997b', '#88aaff']
const hours = (m: number) => m >= 60 ? decimal(m / 60) + 'h' : Math.floor(m) + 'min'

export function rank(card: Card, art: Art) {
  const rows: PlayerRow[] = (card.players || (card.lines || []).map(line => {
    const m = /^\d+\. (.*) · ([\d.]+) 分钟$/.exec(line)
    return { sid: '', name: m?.[1] || line, games: [], minutes: Number(m?.[2] || 0) }
  })).slice(0, 25)
  const heights = rows.map(p => p.games.length <= 1 ? 155 : p.games.length === 2 ? 170 : Math.max(190, 110 + p.games.length * 20))
  const h = rows.length ? 116 + heights.reduce((sum, n) => sum+n+12, 0) : 200
  const d = new Svg(680, h, card.theme !== 'classic', art)
  const title = card.title.replace(/^Steam\s*/, '').replace(/(游戏时长|游玩)?排行(榜)?.*$/, '') + '游戏时长排行榜'
  if (d.glass) d.panel(18, rows.length ? 12 : 20, 644, rows.length ? 80 : 156)
  d.text(340, rows.length ? 47 : 82, title, 26, '#fff', true, 612, 'middle')
  const total = rows.reduce((sum, p) => sum + (p.minutes || 0), 0)
  const date = (card.day || '').replaceAll('-', '/')
  const summary = [date, '共 ' + rows.length + ' 位玩家', '合计 ' + hours(total)].filter(Boolean).join('  ·  ')
  d.text(340, rows.length ? 73 : 122, rows.length ? summary : '暂无游玩记录', 13, subtle, false, 612, 'middle')
  const max = rows[0]?.minutes || 1
  let y = 98
  rows.forEach((p, i) => {
    const media = art.rows?.[i], height = heights[i]
    const color = ['#ffd700','#c0c0c0','#cd7f32'][i]
    d.panel(18, y, 644, height, d.glass ? 15 : 12, color)
    d.text(34, y+43, '#'+(i+1), i >= 9 ? 19 : 24, color || '#a4b8cc', true, 46)
    d.avatar(80, y+16, 72, media?.avatar || '', media?.frame || '', color || blue)
    d.text(168, y+35, p.name, 20, '#fff', true, 200)
    const time = '总时长 ' + hours(p.minutes || 0)
    if (d.glass) d.pill(168, y+43, time, 13, '#ffe080', '#4a3e1c', false, true)
    else d.text(168, y+60, time, 15, gold, true)
    d.cover(media?.cover, 496, y+14, 150, 70)
    let x = 168
    const bottom = y+height-20
    d.rect(x, bottom, 269, 8, '#fff', 4, .16)
    p.games.forEach((g, j) => {
      const col = !g.appid ? '#909ba7' : segments[j % segments.length]
      const row = y + 86 + j*20
      d.text(168, row, g.name, 14, col, false, 234)
      d.text(480, row, hours(g.minutes || 0), 14, col, false, 70, 'end')
      const len = Math.min(437-x, 269*(g.minutes || 0)/max)
      d.rect(x, bottom, len, 8, col, 2)
      x += len
    })
    const pct = (p.minutes || 0)/max
    if (!p.games.length) d.rect(168, bottom, pct * 269, 8, blue, 4)
    d.text(480, bottom+8, Math.round(pct * 100)+'%', 12, subtle, false, 40, 'end')
    y += height+12
  })
  return d.finish()
}

const labels: Record<string, string> = { playing:'游戏中', online:'在线', busy:'忙碌', away:'离开', snooze:'打盹', offline:'离线', error:'异常' }
const colors: Record<string, string> = { playing:green, online:blue, busy:'#ff7878', away:'#ccb8ff', snooze:'#ccb8ff', offline:'#b0b8c6', error:'#ff7878' }
export function list(card: Card, art: Art) {
  const glass = card.theme !== 'classic', steam = !glass && art.steamList
  const rows: PlayerRow[] = (card.players || (card.lines || []).map(line => {
    const [name, info = ''] = line.split(' · ')
    const playing = info.startsWith('正在玩')
    return { sid: '', name, status: playing ? 'playing' : info.includes('在线') ? 'online' : 'offline',
      games: playing ? [{ appid: '', name: info.slice(3) }] : [] }
  })).slice(0, 60)
  const groups = [['playing'], ['online','busy','snooze','away'], ['offline'], ['error']]
    .map(keys => ({ key: keys[0], rows: rows.filter(p => keys.includes(p.status || 'error')) }))
  const [gaming, online, offline, error] = groups.map(g => g.rows.length)
  const sections = groups.filter(g => g.rows.length)
  const meta = rows.some(p => p.meta)
  const rh = meta ? 84 : 72
  const h = glass ? 148 + (sections.length ? sections.length * 37 + rows.length * (rh+9) - 12 : 76)
    : steam ? 170 + sections.length*80 + rows.length*66 : 86 + rows.length*122
  const d = new Svg(glass ? 540 : steam ? 400 : 600, h, glass, art)
  const shown = card.total && card.total > rows.length ? '显示 '+rows.length+'/'+card.total+' 位玩家 · ' : ''
  let y = 122
  if (glass) {
    d.panel(18, 18, 504, 88)
    d.avatar(34, 34, 56)
    const badge = d.pill(506, 35, '在线 '+(gaming+online)+' / '+rows.length, 12, blue, '#122c44', true, true)
    d.text(106, 56, card.title, fit(card.title, 388-badge, [20,18,16]), '#fff', true, 388-badge)
    const sub = shown+'游戏中 '+gaming+' 人 · 闲置在线 '+online+' 人 · 离线 '+offline+' 人'+(error ? ' · 异常 '+error+' 人' : '')
    d.text(106, 83, sub, fit(sub, 400, [14,13,12]), subtle, false, 400)
  } else if (steam) {
    d.rect(0, 0, 400, h, '#1e2024')
    d.rect(0, 0, 400, 120, '#1b3042')
    d.rect(0, 117, 400, 3, '#4393af')
    d.avatar(16, 32, 72, art.avatar, '', blue, 0)
    d.text(104, 64, card.title, 20, '#6dcff6', true, 284)
    d.text(104, 86, shown+'监控中 · '+rows.length+' 位玩家', 18, '#4c91ac', false, 284)
    d.rect(0, 120, 400, 50, '#434953')
    d.text(375, 150, String(rows.length), 16, '#bad8ee', true, 78, 'end')
    d.text(24, 150, '好友', 20, '#b7ccd5')
    y = 170
  } else {
    d.avatar(18, 10, 48, art.avatar)
    d.text(300, 40, card.title, 24, '#fff', true, 448, 'middle')
    d.text(380, h-22, '在线: '+(gaming+online)+' / 总数: '+rows.length, 14, '#b4dcff')
    if (shown) d.text(18, h-22, shown, 14, '#b4dcff')
    y = 68
  }
  for (const section of sections) {
    const label = section.key === 'online' ? '在线好友' : labels[section.key]
    if (glass) {
      d.dot(27, y+15, colors[section.key])
      d.text(38, y+20, label, 15, '#fff', true)
      d.text(42+label.length*15, y+20, '('+section.rows.length+')', 12, subtle)
      y += 34
    } else if (steam) {
      d.rect(0, y, 400, 1, '#333439')
      d.text(22, y+44, label, 22, '#c5d6d4')
      if (section.key !== 'playing') d.text(28+label.length*22, y+43, '('+section.rows.length+')', 18, '#67665c')
      y += 64
    }
    for (const p of section.rows) {
      const media = art.rows?.[rows.indexOf(p)], av = media?.avatar || '', frame = media?.frame || ''
      const st = p.status || 'error', playing = st === 'playing'
      const color = colors[st] || subtle
      const detail = playing ? '正在玩 · ' + (p.games[0]?.name || '未知游戏') : p.lastSeen || (st === 'error' ? '获取失败' : labels[st] || '异常')
      const time = p.minutes == null ? '' : duration(p.minutes)
      if (glass) {
        d.panel(18, y, 504, rh, 13, playing ? '#90ce9b' : undefined)
        d.avatar(32, y+(rh-48)/2, 48, av, frame, color)
        let right = 508
        if (media?.cover) {
          d.picture(media.cover, 468, y+8, 40, rh-16, 6)
          right -= 52
        }
        const badge = time ? d.pill(right, y+13, time, 12, '#c2f6a6', '#224e2e', true) + 8 : 0
        d.dot(74, y+rh/2+18, color)
        d.text(94, y+(meta ? 28 : 31), p.name, 18, st === 'offline' ? subtle : '#fff', true, right-badge-94)
        d.text(94, y+(meta ? 49 : 52), detail, 14, playing ? '#b0f296' : color, false, right-94)
        if (p.meta) d.text(94, y+69, p.meta+' · '+p.sid, 12, subtle, false, right-94)
        y += rh+9
      } else if (steam) {
        const col = playing ? '#b5dc77' : st === 'offline' ? '#969697' : '#6dcef5'
        d.avatar(22, y+8, 50, av, frame, col, 0)
        d.text(90, y+32, p.name === p.sid ? '未知玩家' : p.name, 20, playing ? '#e3ffc2' : col, true, 282)
        d.text(88, y+54, playing ? p.games[0]?.name || detail : detail, 18, playing ? '#8ebe56' : st === 'offline' ? '#656565' : '#4c91ac', false, time ? 160 : 300)
        if (time) d.text(388, y+50, time, 14, '#888b8e', false, 126, 'end')
        if (st === 'busy' || st === 'snooze') d.text(368, y+24, st === 'busy' ? '忙' : '眠', 14, '#adcadb')
        y += 66
      } else {
        d.rect(18, y, 564, 110, '#262c38', 12)
        const grad = 'row'+y
        const tint = playing ? '#50dc78' : st === 'online' ? '#50b4ff' : color
        d.add('<linearGradient id="'+grad+'" x2=".7" y2="0"><stop stop-color="'+tint+'" stop-opacity=".3"/><stop offset="1" stop-color="'+tint+'" stop-opacity="0"/></linearGradient>')
        if (st !== 'offline') d.rect(18, y, 564, 110, 'url(#'+grad+')', 12)
        d.avatar(36, y+19, 72, av, frame)
        d.text(126, y+42, p.name, 22, playing ? '#e3ffc2' : tint, false, 360)
        d.text(126, y+66, detail.replace('玩 · ', '玩：'), 18, playing ? '#83af50' : tint, false, 360)
        d.text(126, y+88, [time && '时长：'+time, p.meta, p.meta && p.sid].filter(Boolean).join(' · '), 14, subtle, false, 360)
        if (media?.cover) {
          d.rect(512, y+16, 54, 79, 'none', 4, .8, '#fff', 2)
          d.picture(media.cover, 514, y+18, 50, 75)
        }
        y += 122
      }
    }
    y += glass ? 3 : steam ? 16 : 0
  }
  return d.finish()
}
