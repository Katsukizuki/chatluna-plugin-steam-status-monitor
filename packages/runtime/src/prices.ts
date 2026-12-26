import { currencyRegions, UserError, type Config } from '../../core/src/config'
import { targetKey, type Actor, type Card } from '../../core/src/state'
import type { CnyRates } from './exchange-rates'

export type Translate = (query: string, signal: AbortSignal) => Promise<string | undefined>
type Row = Record<string, unknown>
type Game = { title: string, app?: string, id?: string }
type Money = { amount: number, currency: string }
interface Offer {
  current?: Money
  regular?: Money
  storeLow?: Money
  currentCut?: number
  storeLowCut?: number
  low?: Money
  shop?: string
  other?: Money
  otherCut?: number
  free?: boolean
  title?: string
  description?: string
  release?: string
  details?: Card['details']
}
const row = (v: unknown): Row => v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {}
const clean = (v: unknown, limit = 130) => typeof v === 'string' ?
  v.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, limit) : ''
const validApp = (s: unknown) => (typeof s === 'string' || typeof s === 'number') &&
  /^[1-9]\d{0,9}$/.test(String(s)) && Number(s) <= 4294967295
const chinese = /[\u3400-\u9fff]/
export function steamStoreLink(app?: string) {
  return app && validApp(app) ? 'https://store.steampowered.com/app/' + app + '/' : ''
}

function cnyCents(value: Money | undefined, rates: CnyRates) {
  if (!value) return
  const rate = value.currency === 'CNY' ? 1 : rates[value.currency]
  if (rate === undefined) return
  const cents = Math.round(value.amount * rate * 100)
  if (Number.isSafeInteger(cents)) return cents
}

function money(value: unknown, scale = 1): Money | undefined {
  const { amount, currency } = row(value)
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0 ||
    typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return
  return { amount: amount / scale, currency }
}
function amount(v: Money) {
  return v.currency + ' ' + v.amount.toFixed(2)
}
function samePrice(a?: Money, b?: Money) {
  return !!a && !!b && a.currency === b.currency && a.amount === b.amount
}
function discount(price?: Money, regular?: Money, reported?: unknown) {
  if (!price) return
  if (typeof reported === 'number' && Number.isInteger(reported) && reported >= 0 && reported <= 100) return reported
  if (!regular || regular.currency !== price.currency) return
  return regular.amount > price.amount ? Math.round((1 - price.amount / regular.amount) * 100) : 0
}
// ITAD can report cut=0 and regular=price for an old base price. Keep
// genuine historical discounts first, then compare against this region's
// current Steam list price. Never reuse the current cut for a different low.
function steamLowDiscount(low: Money | undefined, offer: Offer, history?: { regular?: Money, cut?: unknown }) {
  if (!low) return
  const historical = discount(low, undefined, history?.cut) || discount(low, history?.regular)
  if (historical) return historical
  if (samePrice(low, offer.current) && offer.currentCut) return offer.currentCut
  return discount(low, offer.regular)
}
const cutText = (cut?: number) => cut ? '-' + cut + '%' : ''
const priced = (price: Money, cut?: number) => amount(price) + (cut ? '（' + cutText(cut) + '）' : '')
function hasPrice(o: Offer) { return !!(o.current || o.other || o.free) }

function linkId(input: string) {
  let url: URL
  try { url = new URL(input.includes('://') ? input : 'https://' + input) } catch { return }
  if (url.protocol === 'steam:' && url.hostname === 'store' && validApp(url.pathname.slice(1))) return url.pathname.slice(1)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
    !['store.steampowered.com', 'steamcommunity.com', 'steamdb.info'].includes(url.hostname)) return
  const id = /^\/app\/(\d+)(?:\/|$)/.exec(url.pathname)?.[1]
  return id && validApp(id) ? id : undefined
}

function summary(region: string, offer: Offer) {
  const lines = [region + ' 区 · ' + (offer.free ? 'Steam 免费' : offer.current ? 'Steam ' + amount(offer.current) : 'Steam 暂无价格')]
  const cut = discount(offer.current, offer.regular, offer.currentCut)
  if (cut && offer.regular) lines.push('原价 ' + priced(offer.regular, cut))
  else if (cut) lines[0] += '（' + cutText(cut) + '）'
  if (offer.storeLow) lines.push('Steam 史低 ' + priced(offer.storeLow, offer.storeLowCut))
  if (offer.other) lines.push((offer.shop || '其他商店') + ' ' + priced(offer.other, offer.otherCut))
  if (offer.low) lines.push('全店史低 ' + amount(offer.low))
  return lines.join(' · ')
}

type Render = (card: Card) => Promise<void>
function priceRow(region: string, o: Offer, rates: CnyRates, fallback = false) {
  const cut = discount(o.current, o.regular, o.currentCut)
  const currentCents = o.free ? 0 : cnyCents(o.current, rates)
  const cny = currentCents === undefined ? undefined : {
    currentCents, regularCents: cut ? cnyCents(o.regular, rates) : undefined,
    converted: !o.free && o.current?.currency !== 'CNY',
  }
  return { region, fallback, cny, current: o.free ? '免费' : o.current && amount(o.current),
    regular: cut && o.regular ? amount(o.regular) : undefined, discount: cutText(cut) || undefined,
    storeLow: o.storeLow && amount(o.storeLow), storeLowDiscount: cutText(o.storeLowCut),
    other: o.other && amount(o.other), otherDiscount: cutText(o.otherCut), shop: o.shop,
    low: o.low && amount(o.low) }
}

const requery = '查价服务配置已更新，请重新查询。'

export class Prices {
  private cache = new Map<string, { expires: number, value: Promise<unknown> }>()
  private choices = new Map<string, { expires: number, games: Game[] }>()
  private searching = new Set<string>()
  private generation = 0

  constructor(private settings: () => Config, private now: () => number, private signal: AbortSignal,
    private translate?: Translate, private request = fetch, private rates?: () => Promise<CnyRates>) {}

  clearCache() {
    this.generation++
    this.cache.clear()
    this.searching.clear()
    // Retain only the expiry so a reply to an old list gets a useful explanation.
    for (const [key, choice] of this.choices) {
      if (choice.expires <= this.now()) this.choices.delete(key)
      else choice.games = []
    }
  }

  private async read(provider: 'Steam' | 'ITAD' | 'Steam API', path: string, params: Record<string, string>, ids?: string[]) {
    this.signal.throwIfAborted()
    const c = this.settings()
    if (provider === 'ITAD' && !c.itad_api_key) throw new UserError(requery)
    const key = JSON.stringify([provider, path, params, ids, c.price_currency])
    const hit = this.cache.get(key)
    if (hit && hit.expires > this.now()) return hit.value
    const url = new URL((provider === 'ITAD' ? c.itad_api_base : provider === 'Steam API' ? c.steam_api_base : c.steam_store_base) + path)
    url.search = new URLSearchParams(params).toString()
    if (provider === 'ITAD') url.searchParams.set('key', c.itad_api_key)
    const value = (async () => {
      try {
        const response = await this.request(url, {
          redirect: 'error', signal: AbortSignal.any([this.signal, AbortSignal.timeout(7500)]),
          ...(ids && { method: 'POST', body: JSON.stringify(ids), headers: { 'content-type': 'application/json' } }),
        })
        if ([401, 403].includes(response.status)) throw new UserError(provider + ' 鉴权失败，请管理员检查配置。')
        if (response.status === 429) throw new UserError(provider + ' 请求受限，请稍后再试。')
        if (!response.ok) throw Error()
        return await response.json() as unknown
      } catch (error) {
        if (error instanceof UserError) throw error
        throw new UserError(provider + ' 服务暂不可用，请稍后再试。')
      }
    })()
    if (this.cache.size >= 256) this.cache.delete(this.cache.keys().next().value!)
    this.cache.set(key, { value, expires: this.now() + 300000 })
    try { return await value }
    catch (error) { if (this.cache.get(key)?.value === value) this.cache.delete(key); throw error }
  }

  private async store(id: string, region: string): Promise<Offer> {
    if (!validApp(id)) throw new UserError('请输入有效的 AppID。')
    const data = row(row(await this.read('Steam', '/api/appdetails', { appids: id, cc: region, l: 'schinese' }))[id])
    if (data.success !== true) return {}
    const game = row(data.data)
    const p = row(game.price_overview)
    const names = (v: unknown) => Array.isArray(v) ? v.slice(0, 8).map(t => clean(typeof t === 'string' ? t : row(t).description, 70)).filter(Boolean) : []
    const details = { header: clean(game.header_image, 512), developer: names(game.developers).join('、'),
      publisher: names(game.publishers).join('、'), tags: [...new Set([...names(game.genres), ...names(game.categories)])].slice(0, 8) }
    return { title: clean(game.name), description: clean(game.short_description, 240), release: clean(row(game.release_date).date),
      details, free: game.is_free === true, current: money({ amount: p.final, currency: p.currency }, 100),
      regular: money({ amount: p.initial, currency: p.currency }, 100) }
  }

  private mainRegion() {
    const c = this.settings()
    return c.price_region || currencyRegions[c.price_currency] || 'CN'
  }

  async metadata(app: string, full = false) {
    const region = this.mainRegion()
    const info = await this.store(app, region)
    if (!info.title) return
    const details: NonNullable<Card['details']> = { ...info.details, release: info.release, description: info.description }
    if (full) {
      const review = async (language: string) => {
        const data = row(await this.read('Steam API', '/IUserReviewsService/GetAppReviews/v1/', {
          input_json: JSON.stringify({ appid: Number(app), languages: [language], review_type: 0, num_per_page: 1 }),
        }))
        const stats = row(row(data.response).query_summary)
        const total = Number(stats.total_reviews), positive = Number(stats.total_positive)
        if (total === 0) return '暂无评价'
        if (!(total > 0 && positive >= 0 && positive <= total)) return ''
        const pct = Math.round(positive * 100 / total)
        const score = ['', '差评如潮', '特别差评', '差评', '多半差评', '褒贬不一', '多半好评', '好评', '特别好评', '好评如潮'][Number(stats.review_score)]
        const label = score || (pct >= 95 ? '好评如潮' : pct >= 80 ? '特别好评' : pct >= 70 ? '多半好评'
          : pct >= 40 ? '褒贬不一' : pct >= 20 ? '多半差评' : '差评')
        return label + '  ' + pct + '% (' + total.toLocaleString('en-US') + ')'
      }
      const [reviews, english] = await Promise.all([
        Promise.all(['all', 'schinese'].map(l => review(l).catch(() => ''))),
        chinese.test(info.title) ? this.read('Steam', '/api/appdetails', { appids: app, cc: region, l: 'english' }).catch(() => undefined) : undefined,
      ])
      details.reviews = reviews
      const original = clean(row(row(row(english)[app]).data).name)
      if (original && original !== info.title) details.englishName = original
    }
    return { name: info.title, details, lines: [summary(region, info), info.release ? '发行日期 ' + info.release : '', info.description || ''].filter(Boolean) }
  }

  async nameOf(app: string) {
    return (await this.store(app, this.mainRegion())).title || ''
  }

  private async itad(id: string, country: string): Promise<Offer> {
    const data = await this.read('ITAD', '/games/prices/v3', { country }, [id])
    if (!Array.isArray(data)) throw new UserError('ITAD 价格数据格式异常。')
    const game = row(data.find(v => v?.id === id))
    const result: Offer = { low: money(row(game.historyLow).all) }
    const currency = this.settings().price_currency
    for (const raw of Array.isArray(game.deals) ? game.deals : []) {
      const deal = row(raw), shop = row(deal.shop)
      const price = money(deal.price)
      if (String(shop.id) === '61' || clean(shop.name).toLowerCase() === 'steam') {
        result.current = price
        const regular = money(deal.regular)
        result.regular = regular && regular.currency === price?.currency ? regular : undefined
        result.currentCut = discount(price, result.regular, deal.cut)
        result.storeLow = money(deal.storeLow)
        result.storeLowCut = steamLowDiscount(result.storeLow, result)
      } else if (price && (!result.other || (result.other.currency === price.currency ?
        price.amount < result.other.amount : price.currency === currency))) {
        result.shop = clean(shop.name)
        result.other = price
        result.otherCut = discount(price, money(deal.regular), deal.cut)
      }
    }
    return result
  }

  private async steamLow(id: string, country: string) {
    const data = await this.read('ITAD', '/games/storelow/v2', { country, shops: '61' }, [id])
    const lows = Array.isArray(data) ? row(data.find(item => item?.id === id)).lows : undefined
    const entry = Array.isArray(lows) ? row(lows.find(item => String(row(row(item).shop).id) === '61')) : {}
    const price = money(entry.price)
    if (price) return { price, regular: money(entry.regular), cut: entry.cut }
  }

  private async offer(game: Game, region: string, preferItad: boolean) {
    const [store, itad] = await Promise.allSettled([
      game.app ? this.store(game.app, region) : Promise.resolve({} as Offer),
      game.id ? this.itad(game.id, region) : Promise.resolve({} as Offer),
    ])
    if (store.status === 'rejected' && (!game.id || itad.status === 'rejected')) throw store.reason
    if (itad.status === 'rejected' && !game.app) throw itad.reason
    const a = store.status === 'fulfilled' ? store.value : {}
    const b = itad.status === 'fulfilled' ? itad.value : {}
    // Keep the selected ITAD quote and its regular price together when Steam adds metadata.
    const quote = b.current && !a.free && (preferItad || !a.current) ? b : a
    return { ...b, ...a, current: quote.current, regular: quote.regular, currentCut: quote.currentCut,
      itadFailed: itad.status === 'rejected', incomplete: itad.status === 'rejected' || store.status === 'rejected' }
  }

  private async show(game: Game, render?: Render, kind: 'store' | 'price' = 'price') {
    const generation = this.generation
    const preferItad = !game.app
    if (game.id && preferItad) {
      // ITAD search returns its own game ID. Resolve the selected game's Steam AppID.
      const info = row(await this.read('ITAD', '/games/info/v2', { id: game.id }).catch(() => undefined))
      if (generation !== this.generation) return requery
      this.signal.throwIfAborted()
      if (info.id === game.id && validApp(info.appid)) game = { ...game, app: String(info.appid) }
    }
    const main = this.mainRegion(), compare = this.settings().price_compare_regions
    const primary = await this.offer(game, main, preferItad)
    if (generation !== this.generation) return requery
    const rows: string[] = []
    const offers = [{ region: main, offer: primary, fallback: false }]
    const history = game.id && !primary.itadFailed ? this.steamLow(game.id, main).catch(() => undefined) : undefined
    const extras = new Map<string, string>()
    if (compare !== 'NONE' && compare !== main) extras.set(compare, '对比')
    if (!hasPrice(primary) && !extras.size) extras.set(main === 'US' ? 'CN' : 'US', '回退')
    let title = primary.title || game.title
    for (const [region, purpose] of extras) {
      try {
        const extra = await this.offer(game, region, preferItad)
        title ||= extra.title || ''
        offers.push({ region, offer: extra, fallback: !hasPrice(primary) })
        rows.push((!hasPrice(primary) ? '回退' : purpose) + ' · ' + summary(region, extra))
      } catch { rows.push(purpose + ' · ' + region + ' 区查询失败') }
      if (generation !== this.generation) return requery
    }
    const [rates, historical] = await Promise.all([
      compare !== 'NONE' && offers.length > 1 && offers.some(({ offer }) => offer.current && offer.current.currency !== 'CNY')
        ? this.rates?.() : undefined,
      history,
    ])
    if (generation !== this.generation) return requery
    if (historical) primary.storeLow = historical.price
    if (historical || !primary.storeLowCut) {
      primary.storeLowCut = steamLowDiscount(primary.storeLow, primary, historical)
    }
    rows.unshift(summary(main, primary))
    if (primary.release) rows.push('发行日期 ' + primary.release)
    if (primary.description) rows.push(primary.description)
    if (primary.incomplete) rows.push('部分价格来源不可用。')
    const link = steamStoreLink(game.app)
    if (link) rows.push(link)
    title ||= 'Steam AppID ' + game.app
    await render?.({ kind, title, prices: offers.map(({ region, offer, fallback }) => priceRow(region, offer, rates ?? {}, fallback)),
      games: game.app ? [{ appid: game.app, name: title }] : [],
      details: { ...primary.details, description: primary.description, release: primary.release,
        englishName: game.title && game.title !== title ? game.title : undefined } })
    return [title, ...rows].join('\n')
  }

  async details(app: string, render?: Render) {
    if (!validApp(app)) throw new UserError('用法 steam game <AppID>')
    return this.show({ title: '', app }, render, 'store')
  }

  private async search(query: string): Promise<Game[]> {
    if (!this.settings().itad_api_key) {
      const data = row(await this.read('Steam', '/api/storesearch/', { term: query, cc: this.mainRegion(), l: 'schinese' }))
      if (!Array.isArray(data.items)) throw new UserError('Steam 搜索响应异常。')
      return data.items.filter(v => validApp(v?.id) && clean(v.name)).slice(0, 6)
        .map(v => ({ title: clean(v.name), app: String(v.id) }))
    }
    const data = await this.read('ITAD', '/games/search/v1', { title: query, results: '6' })
    if (!Array.isArray(data) || data.some(item => typeof item?.id !== 'string' || !item.id || !clean(item.title)))
      throw new UserError('ITAD 搜索响应异常。')
    return data.slice(0, 6).map(item => ({ title: clean(item.title), id: item.id,
      ...(validApp(item.appid) && { app: String(item.appid) }) }))
  }

  private async candidates(query: string): Promise<Game[]> {
    const generation = this.generation
    const app = linkId(query)
    const configured = !!this.settings().itad_api_key
    if (app) {
      if (configured) {
        try {
          const match = row(row(await this.read('ITAD', '/games/lookup/v1', { appid: app })).game)
          if (typeof match.id === 'string' && match.id) return [{ title: clean(match.title), id: match.id, app }]
        } catch { this.signal.throwIfAborted() }
      }
      return [{ app, title: '' }]
    }
    if (query.includes('://')) throw new UserError('请使用 Steam 商店链接或游戏名称。')
    const games = await this.search(query)
    if (generation !== this.generation || games.length || !configured || !chinese.test(query) || !this.translate) return games
    const signal = AbortSignal.any([this.signal, AbortSignal.timeout(5000)])
    let translated: string | undefined
    try {
      translated = await Promise.race([this.translate(query, signal), new Promise<undefined>(resolve =>
        signal.addEventListener('abort', () => resolve(undefined), { once: true }))])
    } catch { return [] }
    const text = translated?.trim()
    if (generation !== this.generation) return []
    return text && text.length <= 128 && text !== query && !chinese.test(text) && !/[\r\n]/.test(text) ? this.search(text) : []
  }

  private key(actor: Actor) { return JSON.stringify([targetKey(actor), actor.direct, actor.userId]) }

  hasSelection(actor: Actor) {
    const pending = this.choices.get(this.key(actor))
    return !!pending?.games.length && pending.expires > this.now()
  }

  async select(actor: Actor, text: string, render?: Render): Promise<string | undefined> {
    if (!/^[1-6]$/.test(text.trim())) return
    const key = this.key(actor)
    const pending = this.choices.get(key)
    if (!pending) return
    if (pending.expires <= this.now()) { this.choices.delete(key); return }
    if (!pending.games.length) return requery
    const selected = pending.games[Number(text) - 1]
    if (!selected) return '请从当前列表选择有效的编号。'
    this.choices.delete(key)
    return this.show(selected, render)
  }

  async query(actor: Actor, query: string, first = false, render?: Render) {
    if (!query || query.length > 128) throw new UserError('请输入 1–128 字的游戏名或 Steam 商店链接。')
    const key = this.key(actor)
    for (const [k, choice] of this.choices) if (choice.expires <= this.now()) this.choices.delete(k)
    if (!first && /^[1-6]$/.test(query) && this.choices.has(key)) return (await this.select(actor, query, render))!
    if (!first && (this.choices.get(key)?.games.length || this.searching.has(key))) return '上次查询尚未结束，请先选择编号或等待 180 秒。'
    const generation = this.generation
    if (!first) {
      this.choices.delete(key)
      this.searching.add(key)
    }
    try {
      const games = await this.candidates(query)
      if (generation !== this.generation) return requery
      if (!games.length) return '未找到匹配游戏。'
      if (first || games.length === 1) return await this.show(games[0], render)
      if (this.choices.size >= 1000) throw new UserError('候选列表暂满，请稍后再试。')
      this.choices.set(key, { expires: this.now() + 180000, games })
      return ['请在 180 秒内回复独立编号，或使用 steam price 编号', ...games.map((g, i) => (i + 1) + '. ' + g.title)].join('\n')
    } catch (error) {
      if (generation !== this.generation) return requery
      throw error
    } finally { if (!first && generation === this.generation) this.searching.delete(key) }
  }
}
