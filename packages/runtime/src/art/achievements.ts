import type { Card } from '../../../core/src/state'
import { type Art, blue, fit, gold, player, subtle, Svg, width, wrap } from './svg'

export function achievement(card: Card, art: Art) {
  const glass = card.theme !== 'classic', w = glass ? 468 : 420
  const items: NonNullable<Card['achievements']> = card.achievements || (card.lines || []).map(name => ({ id: '', name: name.replace(/^[·•] /, '') }))
  const rows = items.slice(0, 60).map(a => {
    const room = glass ? 322 : 286
    const names = wrap(a.name, room / 16), desc = a.description ? wrap(a.description, room / 13, 3) : []
    const h = glass ? Math.max(92, names.length*21 + (desc.length ? desc.length*18+4 : 0) + 50)
      : Math.max(88, names.length*22 + desc.length*18 + 60)
    return { names, desc, pct: a.percent, h }
  })
  const gap = glass ? 12 : 14, omitted = (card.addedCount || items.length) - rows.length
  const h = (glass ? 156 : 132) + rows.reduce((n, r) => n + r.h, 0) + gap * Math.max(0, rows.length-1) + (omitted > 0 ? 20 : 0)
  const rare = rows.some(r => (r.pct ?? 100) < 10)
  const d = new Svg(w, h, glass, art, undefined, '#141a21', '#141a21', rare ? '#b8bf59' : undefined)
  const title = player(card)+' 解锁新成就'
  const stamp = [card.day?.slice(5), card.clock].filter(Boolean).join(' ')
  const right = w - (glass ? 34 : 18), left = glass ? 34 : 18
  if (glass) d.panel(18, 18, w-36, 100)
  if (stamp && glass) d.pill(right, 32, stamp, 11, '#e4eefa', '#08101c', true)
  else d.text(right, 29, stamp, 10, subtle, false, 90, 'end')
  const room = right - left - (stamp ? 113 : 0)
  d.text(left, glass ? 52 : 38, title, fit(title, room, [20,18,16]), '#fff', true, room)
  d.text(left, glass ? 76 : 60, card.games[0]?.name || '未知游戏', glass ? 14 : 12, glass ? subtle : '#a0a0a0', false, right-left)
  const progress = card.total && card.unlocked != null ? Math.round(card.unlocked * 100 / card.total) : undefined
  const label = '全成就进度 ' + (progress == null ? '未知' : card.unlocked+'/'+card.total+' ('+progress+'%)')
  if (glass) {
    d.progress(left, 91, right-left-width(label, 12)-12, (progress || 0)/100, blue, 10)
    d.text(right, 100, label, 12, blue, false, 245, 'end')
  } else {
    d.progress(left, 69, right-left, (progress || 0)/100, '#1a9fff', 12)
    d.text(right-6, 80, progress == null ? '进度未知' : label.replace('全成就进度 ', ''), 12, blue, false, 245, 'end')
  }
  let y = glass ? 132 : 114
  rows.forEach((row, i) => {
    const special = row.pct != null && row.pct < 10
    const accent = special ? gold : blue
    if (glass) d.panel(18, y, w-36, row.h, 14, special ? '#ffe484' : undefined)
    else {
      d.rect(18, y, w-36, row.h, '#242a35', 9)
      if (special) d.add('<g filter="url(#glow)"><circle cx="62" cy="'+(y+row.h/2)+'" r="37" fill="#ffdc3c" opacity=".45"/></g>')
    }
    d.avatar(glass ? 34 : 30, y+(row.h-64)/2, 64, art.icons?.[i] || '', '', accent, glass ? 12 : 0)
    let ty = y + 28
    for (const line of row.names) {
      d.text(glass ? 112 : 110, ty, line, 16, glass && special ? gold : '#fff', true, w-146)
      ty += 21
    }
    for (const line of row.desc) {
      d.text(glass ? 112 : 110, ty, line, 13, glass ? '#e8f1fa' : '#bbb', false, w-146)
      ty += 18
    }
    const bottom = y+row.h-(glass ? 12 : 29)
    d.text(glass ? 112 : 110, bottom, glass ? '全球解锁率' : '全球解锁率：', 12, accent)
    d.progress(glass ? 182 : 186, bottom-8, glass ? w-273 : 168, (row.pct ?? 0)/100, glass ? accent : '#1a9fff', glass ? 8 : 10)
    d.text(w-(glass ? 34 : 24), bottom, row.pct == null ? '未知' : row.pct.toFixed(1)+'%', 12, accent, false, 55, 'end')
    y += row.h + gap
  })
  if (omitted > 0) d.text(22, h-20, '另有 '+omitted+' 项成就未展示', 12, subtle)
  return d.finish()
}

const reasons: Record<string, [string, string]> = {
  no_stats: ['无成就统计', '#66c0f4'], fetch_failed_10x: ['当天失败10次', '#ed9f27'],
  manual: ['手动添加', '#a4d007'], legacy: ['历史遗留', '#a4b1be'],
}
export function blacklist(card: Card, art: Art) {
  const glass = card.theme !== 'classic'
  const rows = card.blocks || []
  const h = (glass ? 174 : 160) + rows.length*32
  const d = new Svg(742, h, glass, art, undefined, '#18202c', '#18202c')
  const total = card.total ?? rows.length
  if (glass) d.panel(12, 12, 717, h-30, 18)
  d.text(24, glass ? 50 : 41, '成就黑名单', 22, '#fff', true)
  const count = total === rows.length ? '共 '+total+' 条' : '显示 '+rows.length+'/'+total+' 条'
  const page = '第 '+(card.page || 1)+' 页'
  if (glass) {
    const gap = d.pill(717, 32, count, 11, blue, '#12344b', true, true)
    d.text(705-gap, 46, page, 12, subtle, false, 200, 'end')
  } else d.text(718, 38, page+' · '+count, 14, subtle, false, 420, 'end')
  let y = glass ? 78 : 58
  const xs = [47,80,196,496,628], labels = ['#','AppID','游戏名','加入时间','原因']
  if (glass) d.panel(24, y, 694, rows.length*32+34, 12)
  d.rect(24, y, 694, 34, glass ? '#bee6ff' : '#2c3e50', glass ? 10 : 0, glass ? .13 : 1)
  labels.forEach((v, i) => d.text(xs[i], y+23, v, 14, '#fff', true, 250, i ? 'start' : 'middle'))
  y += 34
  rows.forEach((row, i) => {
    d.rect(24, y, 694, 32, glass ? '#fff' : i%2 ? '#222a36' : '#1e2530', 0, glass ? i%2*.05 : 1)
    d.rect(24, y, 694, 1, '#b4dcff', 0, .15)
    d.text(xs[0], y+21, String(i+1), 12, subtle, false, 44, 'middle')
    d.text(xs[1], y+21, row.appid, 14, blue, false, 100)
    d.text(xs[2], y+21, row.name || '名称未知', 14, '#e8f1fa', false, 280)
    d.text(xs[3], y+21, row.date, 12, subtle, false, 119)
    const [label, color] = reasons[row.reason] || reasons.legacy
    if (glass) d.pill(xs[4], y+6, label, 11, color)
    else d.text(xs[4], y+21, label, 13, color)
    y += 32
  })
  d.text(24, y+26, '删除：/steam achievement_blacklist del <AppID>　清空：del all', 12, subtle)
  return d.finish()
}
