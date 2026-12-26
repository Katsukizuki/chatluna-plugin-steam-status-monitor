import type { Card } from '../../../core/src/state'
import { type Art, blue, fit, player, subtle, Svg, width, wrap } from './svg'

function stamp(c: Card) {
  return c.day ? '入库时间 ' + c.day + ' ' + (c.clock || '') : ''
}
function libraryBadge(d: Svg, c: Card, x: number, y: number, right = false) {
  const text = (!d.glass && right ? '共 ' : '游戏库 ') + (c.ownedCount ?? '—') + ' 款'
  if (d.glass) d.pill(x, y, text, 13, '#c6f692', '#2e6234', right, true)
  else {
    const w = width(text, 14)+20
    if (right) x -= w
    d.rect(x, y, w, 26, '#4c6b22', 4, 1, '#5c7e10')
    d.text(x+10, y+18, text, 14, '#d2f34c')
  }
}
function surface(d: Svg) {
  if (d.glass) d.panel(16, 16, 787, d.h-36, 18)
  else d.rect(1, 1, 818, d.h-2, '#16202d', 10, 1, '#2a475e', 2)
}
export function batch(c: Card, art: Art) {
  const games = c.games.slice(0, 20), glass = c.theme !== 'classic'
  const h = 152 + Math.max(1, games.length)*72 + (glass ? 32 : 0)
  const d = new Svg(820, h, glass, art)
  surface(d)
  const x = glass ? 36 : 22, y = glass ? 34 : 22
  d.avatar(x, y, 64)
  d.text(x+80, y+28, player(c), 22, '#fff', true, 455)
  const count = c.addedCount ?? games.length
  d.text(x+80, y+52, glass ? '本次新入库 '+count+' 款' : '新入库 '+count+' 款  ·  游戏库 '+(c.ownedCount ?? '—')+' 款',
    14, glass ? blue : '#8f98a0')
  libraryBadge(d, c, 820-x, y+(glass ? 20 : 12), true)
  d.rect(x, y+76, 820-x*2, 1, '#b4dcff', 0, .2)
  const start = ((c.page || 1)-1)*(c.pageSize || games.length) + 1
  games.forEach((game, i) => {
    const row = y + (glass ? 90 : 92) + 72*i, left = glass ? x+10 : x
    if (glass) d.panel(x, row, 747, 64, 11)
    else if (i) d.rect(146, row-4, 652, 1, '#2a475e')
    d.cover(art.covers[i], left, row+6, 110, 52, glass ? 7 : 0, true)
    d.text(left+124, row+(game.appid ? 30 : 38), game.name, 17, '#fff', glass, 544)
    if (game.appid) d.text(left+124, row+49, 'AppID '+game.appid, 12, '#b0bece')
    d.text(806-x, row+36, '#'+(start+i), 12, subtle, false, 70, 'end')
  })
  const bottom = h-(glass ? 33 : 18)
  d.text(x, bottom, stamp(c), 11, subtle)
  if ((c.pages || 1) > 1) d.text(820-x, bottom, '第 '+c.page+'/'+c.pages+' 页', 11, subtle, false, 162, 'end')
  return d.finish()
}

const countries: Record<string, string> = { CN:'国区', US:'美区', JP:'日区', KR:'韩区', RU:'俄区', UA:'乌区',
  TR:'土区', GB:'英区', DE:'德区', PL:'波区', HK:'港区', TW:'台区', MO:'澳区', SG:'新区' }
function money(str = '暂无') {
  const symbols: Record<string,string> = { CNY:'¥', USD:'$', EUR:'€', GBP:'£', KRW:'₩', HKD:'HK$', TWD:'NT$' }
  return str.replace(/^([A-Z]{3}) (\d+(?:\.\d+)?)/, (_, code, value) =>
    symbols[code] ? symbols[code]+Number(value) : Number(value)+' '+code)
}
const yuan = (cents: number) => '¥' + (cents / 100).toFixed(2).replace(/\.?0+$/, '')

// Widths in thousandths of an em for printable ASCII in the bundled Noto Sans Hans.
// Treat the remaining characters as full width and keep Latin words together.
const ascii = [
  224,323,475,555,555,921,680,278,338,338,467,555,278,347,278,392,
  555,555,555,555,555,555,555,555,555,555,278,278,555,555,555,474,
  946,607,657,638,687,588,552,689,728,293,536,646,542,812,722,742,
  632,742,635,597,599,721,575,878,573,531,603,338,392,338,555,559,
  606,564,618,509,620,554,325,563,607,275,275,552,285,926,611,606,
  620,620,388,468,377,607,521,802,498,521,474,338,269,338,555,
]
function measure(s: string, size: number) {
  return Math.ceil(Array.from(s).reduce((n, c) => n + (c === '¥' ? 555 : ascii[c.charCodeAt(0)-32] ?? 1000), 0) * size / 1000)
}
function descriptionLines(value: string, room: number, size: number, count: number) {
  const lines: string[] = []
  let line = ''
  for (const word of value.trim().replace(/\s+/g, ' ').match(/[!-~]+|./gu) || []) {
    const parts = measure(word, size) > room ? Array.from(word) : [word]
    for (const part of parts) {
      if (measure(line + part, size) > room) {
        lines.push(line.trimEnd())
        line = ''
      }
      if (line || part !== ' ') line += part
    }
  }
  if (line) lines.push(line.trimEnd())
  if (lines.length > count) {
    const tail = Array.from(lines[count-1])
    while (tail.length && measure(tail.join('')+'…', size) > room) tail.pop()
    lines[count-1] = tail.join('').trimEnd()+'…'
  }
  return lines.slice(0, count)
}
function badge(d: Svg, x: number, y: number, label: string) {
  const w = measure(label, 11)+14
  d.rect(x, y, w, 14, '#395929', 7, .85, '#78a744')
  d.text(x+w/2, y+11, label, 11, '#d6fc8e', false, w, 'middle')
  return w
}

function reviews(d: Svg, c: Card, x: number, y: number, owned = false) {
  const details = c.details
  if (!owned || details?.reviews?.some(Boolean)) {
    for (const [i, label] of ['全部评测', '中文评测'].entries()) {
      const review = details?.reviews?.[i] || '暂无评价'
      d.text(x, y, label, 13, subtle)
      const [labelText, extra] = review.split(/\s{2,}/)
      const color = /差评/.test(review) ? '#ff937a' : /好评/.test(review) ? d.glass ? '#a2ee7e' : '#82c85a' : review.includes('褒贬') ? '#f8d262' : blue
      d.text(x+(d.glass ? 68 : 92), y, labelText, 14, color, d.glass && !owned ? .55 : d.glass, 83)
      if (extra) d.text(x+(d.glass ? 156 : 188), y, extra, 13, subtle, false, d.glass ? 116 : 96)
      y += 24
    }
  }
  if (!owned || details?.release) {
    d.text(x, y+6, '发行日期', 13, subtle)
    d.text(x+68, y+6, details?.release || '未知', 13, '#e8f1fa', false, 202)
  }
}
function offer(d: Svg, c: Card, x: number, top: number, w: number) {
  const prices = c.prices || []
  const source = prices.find(p => p.current) || prices[0]
  const current = money(source?.current), size = fit(current, 136, [34,28,20,17])
  d.text(x, top+21, 'Steam 现价', 13, subtle)
  d.text(x, top+58, current, size, '#fff', 1.9, 136)
  let tx = x + Math.min(136, measure(current, size)) + 13
  if (source?.discount) tx += d.pill(tx, top+31, source.discount, 12, '#d6fc8e', '#34702a', false, .55) + 7
  if (source?.regular) {
    const regular = money(source.regular), room = w - (tx-x)
    d.text(tx, top+49, regular, 13, subtle, false, room)
    d.rect(tx, top+44, Math.min(measure(regular,13),room), 1, subtle)
  }
  if (source?.fallback) d.text(x, top+73, '主区无报价，回退至 '+source.region+' 区', 11, '#ffcc5c')
  const primary = prices[0]
  const rows = [
    { label: 'Steam 史低', value: primary?.storeLow, cut: primary?.storeLowDiscount },
    { label: '第三方报价', value: primary?.other, cut: primary?.otherDiscount, detail: primary?.shop },
    { label: '全店史低', value: primary?.low, detail: 'ITAD' },
  ]
  rows.forEach(({ label, value, cut, detail }, i) => {
    const y = top + (source?.fallback ? 92 : 78) + 25*i
    d.text(x, y, label, 13, subtle)
    let next = x+80
    const price = money(value)
    d.text(next, y, price, 13, '#e8f1fa', false, x+w-next)
    next += measure(price, 13)+9
    if (cut && next + 45 < x+w) next += badge(d, next, y-14, cut)+6
    if (value && detail) {
      const shop = '('+detail+')', room = x+w-next
      if (room >= 12) d.text(next, y, shop, 11, subtle, false, measure(shop, 11) <= room ? Infinity : room)
    }
  })
}
export function detail(c: Card, art: Art) {
  const owned = !c.kind || c.kind === 'owned', glass = c.theme !== 'classic'
  const x = glass ? owned ? 36 : 34 : 22
  const rx = glass ? owned ? 346 : 352 : 344
  const rw = 820-rx-x, lw = rx-x-(owned && glass ? 24 : 22)
  const info = c.details, title = c.games[0]?.name || c.title
  const sub = info?.englishName && !title.toLowerCase().includes(info.englishName.trim().toLowerCase()) ? info.englishName : ''
  const bodySize = glass ? 15 : 16
  const desc = descriptionLines(info?.description || '', rw-2, bodySize, owned ? 6 : 7)
  const coverH = art.covers[0] ? Math.round(rw * 215/460) : glass ? owned ? 204 : 212 : 216
  const tags: { x: number, row: number, label: string }[] = []
  let tx = 0, row = 0
  for (const raw of info?.tags || []) {
    const label = wrap(raw, (rw-24)/12, 1)[0], w = width(label, 12)+18
    if (tx && tx+w > rw) { tx = 0; row++ }
    tags.push({ x: tx, row, label })
    tx += w+6
  }
  const top = x, lineH = glass ? 23 : 24
  const tagTop = top + coverH + 14 + desc.length*lineH + (desc.length ? 10 : 0)
  const foot = tagTop + (tags.length ? (row+1)*(glass ? 27 : 28)+6 : 0)
  const dev = !!(info?.developer || info?.publisher)
  const rightBottom = foot + (owned ? dev ? 22 : 0 : 50)
  const names = wrap(title, (lw-4)/22)
  const sec0 = glass ? sub ? 152 : 142 : 150
  const sec1 = glass ? c.prices?.some(p => p.fallback) ? 163 : 149 : 172
  const prices = c.prices ?? []
  const primary = prices[0], comparison = prices[1]
  let difference = ''
  if (primary?.cny && comparison?.cny) {
    const delta = comparison.cny.currentCents - primary.cny.currentCents
    const higher = delta > 0 ? comparison : primary
    const low = Math.min(primary.cny.currentCents, comparison.cny.currentCents)
    difference = delta === 0 ? '两区价格相同' : (countries[higher.region] || higher.region) + '更贵，多花' + yuan(Math.abs(delta)) +
      (low ? ' (+' + (Math.abs(delta) / low * 100).toFixed(2) + '%)' : '')
  }
  const sec2 = Math.max(86, (glass ? 38 : 42) + prices.length*(glass ? 34 : 36) + (difference ? 10 : 0))
  const gap = glass ? 12 : 8
  const leftBottom = owned ? top+158+names.length*29+(sub ? 22 : 0)+(info?.reviews?.some(Boolean) ? 62 : 0)+(info?.release ? 31 : 0)
    : top+sec0+sec1+sec2+gap*2
  const h = Math.max(leftBottom, rightBottom) + (owned ? glass ? 54 : 46 : glass ? 44 : 22)
  const d = new Svg(820, h, glass, art, owned ? art.covers[0] : { image: art.covers[0], saturation: 1.65, opacity: .72 })
  surface(d)
  d.cover(art.covers[0], rx, top, rw, coverH, glass ? 12 : 0, true)
  desc.forEach((line, i) => d.text(rx, top+coverH+30+lineH*i, line, bodySize, '#e8f1fa', glass && !owned ? .18 : false, Infinity))
  for (const tag of tags) d.pill(rx+tag.x, tagTop+tag.row*27, tag.label, 12, '#ceeeff', '#122c44', false, .6)
  if (owned) {
    d.avatar(x, top, 64)
    wrap(player(c), (lw-80)/23).forEach((line,i) => d.text(x+80, top+29+i*30, line, 23, '#fff', true, lw-80))
    libraryBadge(d, c, x, top+78)
    d.rect(x, top+120, lw, 1, '#b4dcff', 0, .2)
    if (glass) d.dot(x+4, top+142, blue)
    d.text(x+(glass ? 16 : 0), top+148, '新入库', 16, blue, true)
    let y = top+180
    for (const line of names) { d.text(x, y, line, 22, '#fff', true, lw); y += 29 }
    if (sub) { d.text(x, y-6, sub, 13, subtle, false, lw); y += 22 }
    reviews(d, c, x, y+3, true)
    if (dev) d.text(rx, foot+14, '开发商：'+(info?.developer || '未知')+'    发行商：'+(info?.publisher || '未知'), 13, subtle, false, rw)
    d.text(x, h-(glass ? 33 : 18), stamp(c), 11, subtle)
  } else {
    const p = top+sec0+gap, z = p+sec1+gap
    if (glass) {
      d.panel(x, top, lw, sec0, 12)
      d.panel(x, p, lw, sec1, 12)
      d.panel(x, z, lw, sec2, 12)
    } else {
      d.rect(x, p-4, lw, 1, '#2a475e')
      d.rect(x, z, lw, sec2, '#1c2d3d', 8, 1, '#2a475e')
    }
    d.text(x+12, top+37, title, fit(title, lw-24, glass ? [24,21,18,15] : [25,20,18,15]), '#fff', glass ? 1.35 : true, lw-24)
    if (sub) d.text(x+12, top+55, sub, 13, subtle, false, lw-24)
    reviews(d, c, x+12, top+(glass ? sub ? 81 : 69 : 85))
    offer(d, c, x+12, p, lw-24)
    if (!c.prices?.length) d.text(x+lw/2, z+47, '暂无多区价格对比', 13, subtle, false, lw, 'middle')
    prices.forEach((price, i) => {
      const y = z+14+i*34
      const label = (countries[price.region] || price.region) + (price.fallback ? '回退' : '')
      const pw = glass ? d.pill(x+12, y, label, 11, '#c4eaff', '#122e46') : width(label, 13)
      if (!glass) d.text(x+12, y+15, label, 13, '#acdbf5')
      const amount = price.cny && price.current !== '免费' ? yuan(price.cny.currentCents) : money(price.current)
      const end = x + lw - 12
      const start = x + pw + 19
      d.text(start, y+15, amount, 14, '#fff', glass, end-start)
      let next = start + measure(amount, 14) + 6
      if (price.discount && next + 46 <= end) {
        next += badge(d, next, y, price.discount) + 8
      }
      if (price.discount && price.regular) {
        const regular = price.cny?.regularCents === undefined ? money(price.regular) : yuan(price.cny.regularCents)
        const size = 12, room = end - next
        if (width(regular, size) <= room) {
          d.text(next, y+15, regular, size, subtle, false, room)
          d.rect(next, y+11, measure(regular, size), 1, subtle)
        }
      }
    })
    if (difference) d.text(x+12, z+34+prices.length*34, difference, 12, '#ffda53', false, lw-24)
    d.text(rx, foot+14, '开发商：'+(info?.developer || '未知'), 13, subtle, false, rw)
    d.text(rx, foot+36, '发行商：'+(info?.publisher || '未知'), 13, subtle, false, rw)
  }
  return d.finish()
}
