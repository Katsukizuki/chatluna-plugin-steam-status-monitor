import { createHash } from 'node:crypto'
import type { Card } from '../../../core/src/state'
import { decimal, duration } from '../format'
import { type Art, blue, fit, green, player, subtle, Svg, width, wrap } from './svg'

function tip(minutes: number) {
  const limits = [5, 10, 30, 60, 120, 300, 600, 1200, 1800, 2400, Infinity]
  return ['风扇都没转热，主人就结束了？', '杂鱼杂鱼~主人你就这水平？', '热身一下就结束了？',
    '歇会儿再来，别太累了喵！', '沉浸在游戏世界，时间过得飞快喵！', '肝到手软了喵！主人不如陪陪咱~',
    '你吃饭了吗？还是说你已经忘了吃饭这件事？', '家里电费都要被你玩光了喵！', "咱都要给你颁发'不眠猫'勋章了！",
    '主人你还活着喵？你是不是忘了关电脑呀~', "你已经和椅子合为一体，成为传说中的'椅子精'了喵！"][limits.findIndex(t => minutes < t)]
}

function timeBar(d: Svg, x: number, y: number, right: number, minutes: number) {
  const limits = [0, 1, 3, 5, 7, 9, 12]
  const colors = ['#58d484', '#fad856', '#fca252', '#f85c5c', '#d260ae', '#9876f6']
  const hours = minutes / 60
  const tier = Math.max(0, limits.findLastIndex(v => hours > v))
  if (tier && d.glass) {
    const badge = tier === 6 ? 'MAX' : (tier + 1) + '×'
    d.text(x, y + 5, badge, 13, colors[tier] || '#ffe07a', true)
    x += width(badge, 13) + 8
  }
  const h = d.glass ? 8 : 6
  if (!d.glass) d.rect(x-2, y-h/2-2, right-x+4, h+4, '#000', 5, 1, '#fff')
  d.rect(x, y-h/2, right-x, h, '#fff', h/2, .16)
  colors.forEach((color, i) => {
    const pct = Math.min(1, (hours - limits[i]) / (limits[i+1] - limits[i]))
    if (pct > 0) d.rect(x, y-h/2, (right-x)*pct, h, color, h/2)
  })
  if (tier === 6) {
    d.add('<linearGradient id="max">'+['#fa4747','#faf947','#47fa47','#47fafa','#4747fa','#fa47fa','#fa4747']
      .map((color, i) => '<stop offset="'+i/6+'" stop-color="'+color+'"/>').join('')+'</linearGradient>')
    d.rect(x, y-h/2, right-x, h, 'url(#max)', h/2)
  }
  if (tier && !d.glass) d.text((x+right)/2, y+4, tier === 6 ? 'MAX' : tier+1+'X', 12, '#ffdc50', true, 60, 'middle', true)
}
export function session(card: Card, art: Art) {
  const end = card.kind === 'end', glass = card.theme !== 'classic'
  const name = player(card), game = card.games[0]?.name || '未知游戏'
  const app = card.games[0]?.appid || '', gid = /^[1-9]\d{0,19}$/.test(app) ? 'GameId:' + app : ''
  const count = card.onlineCount
  const badge = count == null ? '' : '在线 ' + count.toLocaleString('en-US')
  const power = end ? '' : (card.note || '').replace(/^今日超能力\s*\/\s*/, '')
  const minutes = card.minutes ?? Number(card.lines?.[0]?.match(/(\d+) 分钟/)?.[1] || 0)
  const clock = (card.clock || '').slice(-5), hint = card.note || tip(minutes)
  const luck = Number(BigInt('0x' + createHash('md5').update(name.slice(0, 512) + '_' + card.day).digest('hex')) % 101n)
  const played = minutes < 60 ? Math.floor(minutes) + '分钟' : duration(minutes)
  const playtime = card.playtimeHours == null ? '' : '游戏时间 ' +
    (card.playtimeHours > 0 ? decimal(card.playtimeHours) + ' 小时' : '缺省')
  const size = end ? 70 : power ? 68 : 74
  const x = glass ? 142 + size + 16 : end ? 252 : 256
  const need = end ? Math.max(width(name, 25) + 80, Math.min(340, width(hint, 13)))
    : Math.max(width(name, 26) + (badge ? width(badge, 11) + 28 : 0), Math.min(width(game, 19), 340))
  const w = Math.max(512, x + (glass ? Math.min(370, need) + 32 : Math.min(360, width(name, 28)) + 24))
  const d = new Svg(w, 192, glass, art, art.covers[0] || art.portrait, end ? '#181230' : '#315042',
    end ? '#080810' : '#1c232c', end ? '#6c81e8' : '#42ba9b', end ? '#536bcd' : '#37aa93')
  if (end) {
    if (glass) {
      d.add('<mask id="sky">')
      d.rect(0, 0, w, 192, 'white')
      d.rect(14, 13, w-29, 162, 'black', 16)
      d.add('</mask><g mask="url(#sky)" opacity=".13">')
    } else d.add('<g opacity=".3">')
    for (let i = 0; i < w/5; i++) {
      const size = 1 + i % 3
      d.rect((i*107)%w, (i*i*19+i*7)%192, size, size, '#e7faff', size/2)
    }
    d.add('</g>')
  }
  if (!glass) {
    d.cover(art.portrait, 0, 0, 128, 192, 0)
    if (!art.portrait && art.covers[0]) d.picture(art.covers[0], 0, 0, 128, 192, 0, true)
    const names = wrap(name, Math.min(w-x-24, 360) / 28)
    const titles = wrap(game, (w-x-24)/22, names.length === 2 ? 1 : 2)
    const top = end ? 16 : Math.max(badge ? 15 : 8, (192 - (1 + names.length + titles.length)*36 - 30) / 2)
    const ay = end ? 16 : top + 10
    d.avatar(152, ay, 80, art.avatar, art.frame, blue, 16)
    const tx = x + (end ? 0 : 8), step = end ? 30 : 36
    names.forEach((line, i) => d.text(tx, top + 28 + step*i, line, 28, end ? '#b4a0ff' : '#fff', false, w-tx-6, 'start', end))
    const statusY = top + step*names.length
    d.text(tx, statusY + (end ? 27 : 22), end ? '结束游戏' : '正在玩', end ? 28 : 22, end ? '#b4a0ff' : '#c8ffc8', false, w-tx-6, 'start', end)
    titles.forEach((line, i) => d.text(tx, statusY + 58 + (end ? 24 : 36)*i, line, 22, end ? '#dcdcff' : '#81ad51', false, w-tx-6, 'start', end))
    if (end) {
      d.text(152, 119, '今日人品：' + luck, 14, '#c8dcff', false, 99, 'start', true)
      d.text(w-18, 14, clock, 8, '#fff', false, 70, 'end', true)
      d.text(152, 161, hint, 16, '#c8b4ff', false, w-170, 'start', true)
      const label = '已玩' + played + '：'
      d.text(152, 182, label, 16, '#b4dcff', false, 200, 'start', true)
      timeBar(d, 158 + width(label, 16), 177, w-18, minutes)
    } else {
      if (power) {
        d.text(192, ay+103, '今天的超能力', 16, '#fff', false, 108, 'middle')
        d.text(192, ay+122, power, 18, '#78b4ff', false, 104, 'middle')
      }
      d.text(tx, Math.min(177, statusY + 56 + titles.length*36), playtime, 16, '#78b4ff', false, w-tx-76)
      if (badge) d.text(w-18, 17, '●玩家人数'+count, 7, '#78b4ff', false, 110, 'end')
      d.text(w-6, 189, gid, 9, '#739669', false, 155, 'end')
    }
    return d.finish(end ? undefined : 176)
  }
  const right = w - 31, room = right - x
  d.panel(14, 13, w-29, 162)
  d.add('<clipPath id="card"><rect x="14" y="13" width="'+(w-29)+'" height="162" rx="16"/></clipPath>')
  d.add('<mask id="feather"><rect x="14" y="13" width="118" height="162" fill="url(#fade)"/></mask><g clip-path="url(#card)" mask="url(#feather)">')
  d.cover(art.portrait || art.covers[0], 14, 13, 118, 162, 0)
  d.add('</g>')
  d.rect(14, 13, w-29, 162, 'none', 16, 1, 'url(#edge)', 1.15)
  d.avatar(142, end ? 29 : power ? 39 : 57, size, art.avatar, art.frame, end ? '#ac9eff' : '#74e49c')
  const pill = end ? (clock ? '结束 ' + clock : '') : badge
  const nameRoom = room - (pill ? 10 + d.pill(right, 25, pill, 11, '#e4eefa', '#08101c', true) : 0)
  const nameSize = fit(name, nameRoom, end ? [25,22,19,17] : [26,23,20,18])
  const idWidth = gid ? width(gid, 11) + 12 : 0
  d.text(right, end ? 162 : 163, gid, 11, subtle, false, 182, 'end')
  if (end) {
    d.text(177, 118, '人品 ' + luck, 12, subtle, false, 106, 'middle')
    d.text(177, 163, '已玩 ' + played, 13, subtle, false, 106, 'middle')
    d.text(x, 28 + nameSize, name, nameSize, '#fff', true, nameRoom)
    const y = 39 + nameSize
    d.dot(x+4, y+9, '#ccb8ff')
    d.text(x+15, y+15, '结束游戏', 15, '#ccb8ff')
    d.text(x, y+46, game, 18, '#ecf2ff', true, room)
    d.text(x, 137, hint, 13, '#e2dcff', false, room)
    timeBar(d, x, 158, right - idWidth, minutes)
  } else {
    if (power) {
      d.text(176, 127, '今天的超能力', 12, '#fff', false, 100, 'middle')
      d.text(176, 147, power, fit(power, 100, [16,15,13]), '#66c0f4', true, 100, 'middle')
    }
    const lines = wrap(game, room/19)
    const top = 13 + Math.max(14, Math.floor((162-nameSize-8-24-lines.length*23-(playtime ? 18 : 0))/2))
    d.text(x, top+nameSize+2, name, nameSize, '#fff', true, nameRoom)
    let y = top + nameSize + 8
    d.dot(x+4, y+10, green)
    d.text(x+15, y+16, '正在游玩', 17, green)
    y += 24
    for (const line of lines) {
      d.text(x, y+19, line, 19, '#e0fcce', true, room)
      y += 23
    }
    d.text(x, Math.min(y+14, 164), playtime, 14, '#a6daff', false, room - idWidth)
  }
  return d.finish()
}

export function presence(card: Card, art: Art) {
  const offline = card.kind === 'offline', color = offline ? '#b0b8c6' : blue
  const d = new Svg(512, 192, true, art, undefined, undefined, undefined, offline ? '#61779c' : '#49c4fc', offline ? '#526891' : '#37b6aa')
  d.panel(16, 19, 479, 152)
  d.rect(16, 28, 5, 134, offline ? color : '#85eddf', 2, .92)
  d.rect(39, 48, 94, 94, 'none', 47, .82, color, 2)
  if (offline) d.add('<filter id="muted" color-interpolation-filters="sRGB"><feColorMatrix type="saturate" values=".55"/><feComponentTransfer><feFuncR type="linear" slope=".92"/><feFuncG type="linear" slope=".92"/><feFuncB type="linear" slope=".92"/></feComponentTransfer></filter><g filter="url(#muted)">')
  d.avatar(44, 53, 84, art.avatar, art.frame, color)
  if (offline) d.add('</g>')
  d.rect(104, 115, 24, 24, '#0a1422', 12, .95, color)
  if (offline) d.rect(111, 122, 10, 10, 'none', 5, .93, color, 1.7)
  else d.dot(116, 127, color)
  const name = player(card), size = fit(name, 201, [28,25,22,20])
  const chip = offline && card.minutes != null ? '本次在线 ' + duration(card.minutes) : ''
  const extra = width(chip, 12) > 104
  d.text(148, extra ? 79 : 91, name, size, '#fff', true, 201)
  d.dot(152, extra ? 98 : 112, color)
  d.text(165, extra ? 106 : 120, offline ? '已离线' : '已上线', 21, color)
  if (chip) d.pill(extra ? 148 : 238, extra ? 117 : 101, chip, 12, subtle)
  d.text(479, 74, offline ? '离线时间' : '上线时间', 12, subtle, false, 170, 'end')
  d.text(479, 115, card.clock || '--:--', 38, '#fff', true, 125, 'end')
  d.rect(445, 126, 34, 3, color, 1.5)
  return d.finish()
}
