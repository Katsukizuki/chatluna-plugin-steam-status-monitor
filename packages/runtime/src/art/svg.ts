import type { Card } from '../../../core/src/state'
import workspace from '../../../../package.json' with { type: 'json' }

// Each host bundle supplies its own package version. Source previews use the workspace version.
declare const __SSM_VERSION__: string
const version = typeof __SSM_VERSION__ === 'undefined' ? workspace.version : __SSM_VERSION__

export interface Art {
  covers: string[]
  portrait?: string
  avatar?: string
  frame?: string
  steamList?: boolean
  rows?: { avatar: string, frame: string, cover: string }[]
  icons?: string[]
}
export const blue = '#8edcff', green = '#90e878', subtle = '#ccd8e6', gold = '#ffd86a'
export const player = (c: Card) => c.player || c.title.replace(/ (开始游玩|结束游玩|解锁成就|已上线|已下线|新入库).*$/, '') || 'Steam 玩家'
function xml(s: string) {
  return s.replace(/[\u0000-\u001f]/g, ' ').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}
function advance(ch: string) {
  if (/[^\x00-\x7f]/.test(ch)) return 1.01
  if (/[ ilI\.,:!'|]/.test(ch)) return .32
  if (/[mwMW@%]/.test(ch)) return .93
  return /[A-Z]/.test(ch) ? .72 : .6
}
export function width(s: string, size: number) {
  return Math.ceil(Array.from(s.slice(0, 512)).reduce((w, ch) => w + advance(ch), 0) * size)
}
export function wrap(value: string, max: number, count = 2) {
  const lines = ['']
  let used = 0
  for (const ch of value.slice(0, 513)) {
    const unit = advance(ch)
    if (used + unit > max) {
      if (lines.length === count) {
        const chars = Array.from(lines.at(-1)!)
        while (used + 1 > max && chars.length) used -= advance(chars.pop()!)
        lines[count - 1] = chars.join('').trimEnd() + '…'
        break
      }
      used = 0
      lines.push('')
    }
    used += unit
    lines[lines.length - 1] += ch
  }
  return lines
}
export function fit(s: string, room: number, sizes: number[]) {
  return sizes.find(size => width(s, size) <= room) || sizes.at(-1)!
}
export const validImage = (src?: string): src is string => !!src && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(src)
type Anchor = 'start' | 'middle' | 'end'

// The same drawing primitives serve the compact notification panels and the taller list layouts.
export class Svg {
  private out: string[] = []
  private id = 0
  private panels: string[] = []
  private backgroundEnd = 0
  constructor(readonly w: number, readonly h: number, readonly glass: boolean, readonly art: Art,
    background?: string | { image: string, saturation: number, opacity: number }, top = '#2c3e50', bottom = '#18202c', accent = '#48b8ff', secondary = '#37b6aa') {
    if (h > 12000 || w * h > 8_000_000) throw Error('image budget exceeded')
    const { image: backdrop, saturation, opacity } = typeof background === 'object'
      ? background : { image: background, saturation: 1.25, opacity: .63 }
    const families = 'HarmonyOS Sans SC,' + (glass || art.steamList && w === 400 ? 'MiSans,Noto Sans Hans' : 'Noto Sans Hans,MiSans')
    this.add('<svg width="'+w+'" height="'+h+'" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" font-family="'+families+',Microsoft YaHei,Noto Sans CJK SC,WenQuanYi Micro Hei,DejaVu Sans,sans-serif"><defs>')
    this.add('<linearGradient id="bg" x2="0" y2="1"><stop stop-color="'+top+'"/><stop offset="1" stop-color="'+bottom+'"/></linearGradient>')
    this.add('<linearGradient id="edge" x2=".42" y2="1"><stop stop-color="#fff" stop-opacity=".44"/><stop offset="1" stop-color="#dcf4ff" stop-opacity=".11"/></linearGradient>')
    this.add('<linearGradient id="sheen" x2=".72" y2="1"><stop stop-color="#def4ff" stop-opacity=".2"/><stop offset=".8" stop-color="#c9ecff" stop-opacity=".09"/></linearGradient>')
    this.add('<linearGradient id="fade"><stop offset=".81" stop-color="white"/><stop offset="1" stop-color="black"/></linearGradient>')
    this.add('<radialGradient id="vignette" cx=".45" cy=".48" r=".74"><stop stop-color="#06172b" stop-opacity="0"/><stop offset="1" stop-color="#06172b" stop-opacity=".25"/></radialGradient>')
    this.add('<filter id="blur" x="-.3" y="-.6" width="1.6" height="2.2" color-interpolation-filters="sRGB"><feColorMatrix type="saturate" values="'+saturation+'"/><feGaussianBlur stdDeviation="32"/></filter>')
    this.add('<filter id="glow" x="-.8" y="-.8" width="2.6" height="2.6"><feGaussianBlur stdDeviation="5"/></filter></defs>')
    this.add('<g id="background">')
    if (!glass) this.rect(0, 0, w, h, 'url(#bg)')
    else if (validImage(backdrop)) {
      this.rect(0, 0, w, h, '#0a182b')
      this.add('<g filter="url(#blur)" opacity="' + opacity + '" id="backdrop">')
      this.picture(backdrop, -w*.045, -h*.045, w*1.09, h*1.09)
      this.add('</g>')
      this.rect(0, 0, w, h, 'url(#vignette)')
    } else {
      this.rect(0, 0, w, h, '#102642')
      this.light(.14, .22, .4, .7, accent, .56)
      this.light(.56, .1, .42, .64, secondary, .5)
      this.light(.84, .86, .45, .71, '#607ae0', .44)
    }
    this.add('</g>')
    this.backgroundEnd = this.out.length
  }
  add(s: string) { this.out.push(s) }
  private light(x: number, y: number, rx: number, ry: number, color: string, alpha: number) {
    const id = 'l' + ++this.id
    this.add('<radialGradient id="'+id+'"><stop stop-color="'+color+'" stop-opacity="'+alpha+'"/><stop offset=".56" stop-color="'+color+'" stop-opacity="'+alpha * .32+'"/><stop offset="1" stop-color="'+color+'" stop-opacity="0"/></radialGradient>')
    this.add('<ellipse cx="'+x*this.w+'" cy="'+y*this.h+'" rx="'+rx*this.w+'" ry="'+ry*this.h+'" fill="url(#'+id+')"/>')
  }
  rect(x: number, y: number, w: number, h: number, fill: string, r = 0, opacity = 1, stroke = 'none', line = 1) {
    if (w > 0 && h > 0) this.add('<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+r+'" fill="'+fill+'" opacity="'+opacity+'" stroke="'+stroke+'" stroke-width="'+line+'"/>')
  }
  panel(x: number, y: number, w: number, h: number, r = 16, edge?: string) {
    if (this.glass) {
      this.panels.push('<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+r+'"/>')
      this.rect(x, y, w, h, 'none', r, 1, edge || 'url(#edge)', edge ? 1.35 : 1.1)
    } else this.rect(x, y, w, h, '#262c38', r, 1, edge || '#3a5a78')
  }
  text(x: number, y: number, s: string, size: number, color = '#fff', bold: boolean | number = false,
    room = this.w - x, anchor: Anchor = 'start', outline = false) {
    if (!s || room <= 0) return
    const str = wrap(s, room / size, 1)[0]
    const attrs = ' x="'+x+'" y="'+y+'" font-size="'+size+'" font-weight="'+(bold ? 700 : 400)+'" text-anchor="'+anchor+'"'
    if (outline) this.add('<text'+attrs+' fill="black" stroke="black" stroke-width="3">'+xml(str)+'</text>')
    // The bundled offline font has only a regular weight. A small matching
    // stroke preserves the weight hierarchy on renderers without bold fonts.
    const stroke = typeof bold === 'number' ? ' stroke="'+color+'" stroke-width="'+bold+'" stroke-linejoin="round"' : ''
    this.add('<text'+attrs+stroke+' fill="'+color+'">'+xml(str)+'</text>')
  }
  picture(src: string | undefined, x: number, y: number, w: number, h: number, r = 0, contain = false) {
    if (!validImage(src)) return
    const id = 'p' + ++this.id
    this.add('<clipPath id="'+id+'">')
    this.rect(x, y, w, h, 'white', r)
    this.add('</clipPath><image x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" preserveAspectRatio="xMidYMid '+(contain ? 'meet' : 'slice')+'" clip-path="url(#'+id+')" xlink:href="'+src+'"/>')
  }
  cover(src: string | undefined, x: number, y: number, w: number, h: number, r = 8, contain = false) {
    this.rect(x, y, w, h, '#1f3041', r)
    if (src) this.picture(src, x, y, w, h, r, contain)
    else {
      const unit = Math.min(w,h)/10
      for (const [dx,dy] of [[-2,-2],[.2,-2],[-2,.2],[.2,.2]]) {
        this.rect(x+w/2+dx*unit,y+h/2+dy*unit,unit*1.8,unit*1.8,'#81c5df',unit*.38,dx === dy ? .84 : .4)
      }
    }
  }
  avatar(x: number, y: number, size: number, source = this.art.avatar, frame = this.art.frame, glow = blue, r = this.glass ? size / 2 : 12) {
    if (this.glass) {
      this.add('<g filter="url(#glow)">')
      this.rect(x-1, y-1, size+2, size+2, glow, r, .56)
      this.add('</g>')
    }
    this.rect(x, y, size, size, '#24394d', r)
    if (source) this.picture(source, x, y, size, size, r)
    else {
      this.rect(x + size*.35, y + size*.19, size*.3, size*.3, '#aac6dd', size*.15)
      this.rect(x + size*.22, y + size*.55, size*.56, size*.23, '#7ba6c7', size*.115)
    }
    if (this.glass) this.rect(x, y, size, size, 'none', r, .86, '#e0fcf2', 1.2)
    this.picture(frame, x-6, y-6, size+12, size+12)
  }
  dot(x: number, y: number, color: string) {
    this.rect(x-6, y-6, 12, 12, color, 6, .13)
    this.rect(x-4, y-4, 8, 8, color, 4, .26)
    this.rect(x-3, y-3, 6, 6, color, 3)
  }
  pill(x: number, y: number, str: string, size = 11, color = '#e4eefa', bg = '#08101c', right = false, bold: boolean | number = false) {
    const w = width(str, size) + 18, h = size + 8
    if (right) x -= w
    this.rect(x, y, w, h, bg, h / 2, .43)
    this.rect(x, y, w, h, 'none', h / 2, .25, color)
    this.text(x + w/2, y + size + 2.5, str, size, color, bold, w - 10, 'middle')
    return w
  }
  progress(x: number, y: number, w: number, pct: number, color: string, h = 8) {
    this.rect(x, y, w, h, '#fff', h/2, .16)
    this.rect(x, y, w * Math.max(0, Math.min(1, pct)), h, color, h/2)
  }
  finish(versionY = this.h - 2) {
    this.text(this.w - 8, versionY, 'v' + version, 8, '#769c6e', false, this.w - 16, 'end')
    if (this.panels.length) {
      // Match glass_theme.py's luminance knee in sRGB. Apply it once to the union
      // of all panels, so nested rows never accumulate an extra white veil.
      const curve = Array.from({length: 86}, (_, i) => {
        const l = i*3
        return l <= 54 ? 0 : (.85 * (1 - 54/l)).toFixed(5)
      }).join(' ')
      this.out.splice(this.backgroundEnd, 0,
        '<defs><clipPath id="panels">'+this.panels.join('')+'</clipPath>',
        '<filter id="frost" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">',
        '<feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  .299 .587 .114 0 0"/>',
        '<feComponentTransfer><feFuncA type="table" tableValues="'+curve+'"/></feComponentTransfer>',
        '<feComposite in2="SourceGraphic" operator="over"/></filter></defs>',
        '<g clip-path="url(#panels)"><g filter="url(#frost)"><use xlink:href="#background"/>',
        '<rect width="100%" height="100%" fill="url(#sheen)"/></g></g>')
    }
    return this.out.join('') + '</svg>'
  }
}
