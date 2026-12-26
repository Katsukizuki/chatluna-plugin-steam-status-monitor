import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempDisposable } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Prices, type Translate } from '../packages/runtime/src/prices'
import { configure, setting } from '../packages/core/src/config'
import type { Actor, Card } from '../packages/core/src/state'
import { layout } from '../packages/runtime/src/layout'
import { ExchangeRates, type CnyRates } from '../packages/runtime/src/exchange-rates'

const actor: Actor = { platform: 'mock', selfId: 'bot', channelId: 'x', userId: 'a', direct: false, admin: false, mentions: [] }
const member = { ...actor, userId: 'b' }
function setup(handler: (url: URL, init?: RequestInit) => Response | Promise<Response>, translate?: Translate,
  rates?: () => Promise<CnyRates>) {
  let stamp = 0
  const config = configure({ itad_api_key: 'local-only', price_compare_regions: 'JP' })
  const requests: URL[] = []
  const prices = new Prices(() => config, () => stamp, new AbortController().signal, translate, async (url, init) => {
    assert.ok(url instanceof URL)
    requests.push(url)
    return handler(url, init)
  }, rates)
  return { prices, config, requests, advance(ms: number) { stamp += ms } }
}

const games = [{ id: 'old1', title: 'Alpha' }, { id: 'old2', title: 'Beta' }]

test('P2 disabling ITAD expires both kinds of numeric selection without any further ITAD requests', async () => {
  const { prices, requests, config, advance } = setup(url => url.pathname === '/api/storesearch/'
    ? Response.json({ items: [{ id: 42, name: 'New' }, { id: 43, name: 'Other' }] })
    : Response.json(games))
  for (const who of [actor, member]) assert.match(await prices.query(who, 'Alpha'), /Beta/)
  config.itad_api_base = 'https://new.invalid'
  config.itad_api_key = ''
  prices.clearCache()
  const count = requests.length
  assert.match((await prices.select(actor, '1'))!, /重新查询/)
  assert.match(await prices.query(member, '2'), /重新查询/)
  assert.equal(requests.length, count)
  assert.match(await prices.query(actor, 'New'), /Other/)
  assert.equal(requests.at(-1)?.pathname, '/api/storesearch/')
  advance(180001)
  assert.equal(await prices.select(member, '1'), undefined)
})

test('P2 changing ITAD while searching cannot publish stale candidates or release a newer search', async () => {
  const old = Promise.withResolvers<Response>(), current = Promise.withResolvers<Response>()
  const { prices, config, requests } = setup(url => url.hostname === 'new.invalid' ? current.promise : old.promise)
  const pending = prices.query(actor, 'title')
  config.itad_api_base = 'https://new.invalid'
  prices.clearCache()
  const fresh = prices.query(actor, 'title')
  old.resolve(Response.json(games))
  assert.match(await pending, /重新查询/)
  assert.equal(await prices.select(actor, '1'), undefined)
  assert.match(await prices.query(actor, 'other'), /尚未结束/)
  current.resolve(Response.json([{ id: 'n1', title: 'New' }, { id: 'n2', title: 'Other' }]))
  assert.match(await fresh, /New/)
  assert.equal(requests.length, 2)
})

test('P2 an outstanding price lookup cannot forward the old ID to another service for regional comparison', async () => {
  const pending = Promise.withResolvers<Response>()
  const started = Promise.withResolvers<void>()
  const { prices, config, requests } = setup(url => {
    if (url.pathname === '/games/search/v1') return Response.json(games)
    if (url.pathname === '/games/info/v2') return Response.json({ id: 'old1', appid: null })
    started.resolve()
    return pending.promise
  })
  await prices.query(actor, 'Alpha')
  const selection = prices.select(actor, '1')
  await started.promise
  config.itad_api_base = 'https://new.invalid'
  prices.clearCache()
  pending.resolve(Response.json([]))
  assert.match((await selection)!, /重新查询/)
  assert.equal(requests.length, 3)
  assert.ok(requests.every(url => url.hostname !== 'new.invalid'))
})

test('ITAD merged search, scoped candidates, px, country, currency and history', async () => {
  const { prices, requests, config, advance } = setup((url, init) => {
    assert.equal(url.hostname, 'api.isthereanydeal.com')
    if (url.pathname === '/games/search/v1') {
      return Response.json([{ id: 'id1', title: 'Alpha' }, { id: 'id2', title: 'Beta' }])
    }
    if (url.pathname === '/games/info/v2') return new Response(null, { status: 404 })
    if (url.pathname === '/games/storelow/v2') {
      assert.equal(url.searchParams.get('shops'), '61')
      const [id] = JSON.parse(String(init?.body))
      return Response.json([{ id, lows: [{ shop: { id: 61 }, price: { amount: 4, currency: 'CNY' }, cut: 65 }] }])
    }
    assert.equal(url.pathname, '/games/prices/v3')
    assert.equal(init?.method, 'POST')
    const [id] = JSON.parse(String(init?.body))
    const jp = url.searchParams.get('country') === 'JP'
    const currency = jp ? 'JPY' : 'CNY'
    return Response.json([{ id, deals: [{ shop: { id: 61 }, price: { amount: 5, currency },
      regular: { amount: 10, currency }, storeLow: { amount: 4, currency } },
      { shop: { name: 'Shop B' }, price: { amount: 4, currency }, cut: 20 }], historyLow: { all: { amount: 3, currency } } }])
  })
  const [first, second] = await Promise.all([prices.query(actor, 'Game A'), prices.query(member, 'Game A')])
  assert.equal(first, second)
  assert.equal(requests.length, 1)
  assert.match(await prices.query(actor, 'new'), /尚未结束/)
  assert.equal(await prices.select(member, '我有 2'), undefined)
  assert.equal(await prices.select({ ...actor, channelId: 'other' }, '1'), undefined)
  assert.equal(await prices.select({ ...actor, selfId: 'other' }, '1'), undefined)
  const beta = await prices.select(actor, '2', async card => {
    const svg = layout(card, { covers: [] })
    assert.match(svg, />-50%<\/text>/)
    assert.match(svg, />-65%<\/text>/)
    assert.match(svg, />-20%<\/text>/)
    assert.match(svg, /\(Shop B\)/)
  })
  assert.match(beta!, /^Beta/)
  assert.match(beta!, /Steam 史低 CNY 4\.00/)
  assert.match(beta!, /Steam 史低 CNY 4\.00（-65%）/)
  assert.match(beta!, /全店史低 CNY 3\.00/)
  assert.match(beta!, /对比 · JP 区 · Steam JPY 5/)
  assert.match(beta!, /Shop B CNY 4/)
  assert.equal(await prices.select(actor, '2'), undefined)
  assert.match(await prices.query(member, 'Game A', true), /^Alpha/)
  const previous = requests.length
  config.price_currency = 'JPY'
  await prices.query(actor, 'Game A', true)
  assert.ok(requests.length > previous)
  advance(180000)
  assert.equal(await prices.select(member, '1'), undefined)
})

test('ITAD candidate selection resolves the Steam AppID and supplies store details to the card', async () => {
  const { prices, requests, config } = setup(url => {
    if (url.pathname === '/games/search/v1') return Response.json(games)
    if (url.pathname === '/games/info/v2') {
      assert.equal(url.searchParams.get('id'), 'old2')
      return Response.json({ id: 'old2', appid: 42 })
    }
    if (url.pathname === '/games/prices/v3') return Response.json([{ id: 'old2', deals: [] }])
    assert.equal(url.pathname, '/api/appdetails')
    assert.equal(url.searchParams.get('appids'), '42')
    return Response.json({ 42: { success: true, data: {
      name: 'Beta', header_image: 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/42/header.jpg',
      short_description: 'Game description', developers: ['Example Studio'], publishers: ['Example Publisher'],
      release_date: { date: '2024-01-01' }, is_free: true,
    } } })
  })
  config.price_compare_regions = 'NONE'
  assert.match(await prices.query(actor, 'Beta'), /2\. Beta/)
  assert.equal(requests.length, 1)
  let rendered = false
  const reply = await prices.select(actor, '2', async card => {
    rendered = true
    assert.deepEqual(card.games, [{ appid: '42', name: 'Beta' }])
    assert.match(card.details!.header!, /\/42\/header\.jpg$/)
    assert.equal(card.details?.description, 'Game description')
    assert.equal(card.details?.developer, 'Example Studio')
    assert.equal(card.details?.publisher, 'Example Publisher')
    assert.equal(card.details?.release, '2024-01-01')
  })
  assert.ok(rendered)
  assert.match(reply!, /https:\/\/store\.steampowered\.com\/app\/42/)
})

test('ITAD single match and px preserve ITAD prices when adding Steam data, including separate history', async () => {
  for (const first of [false, true]) {
    const { prices, config, requests } = setup(url => {
      if (url.pathname === '/games/search/v1') return Response.json(first ? games : games.slice(0, 1))
      if (url.pathname === '/games/info/v2') return Response.json({ id: 'old1', appid: 42 })
      if (url.pathname === '/api/appdetails') return Response.json({ 42: { success: true, data: {
        name: 'Alpha', short_description: '详情', price_overview: { currency: 'CNY', final: 900, initial: 1000 },
      } } })
      const price = { amount: 6, currency: 'CNY' }, regular = { amount: 10, currency: 'CNY' }
      if (url.pathname === '/games/storelow/v2') return Response.json([{ id: 'old1', lows: [
        { shop: { id: 9 }, price }, { shop: { id: 61 }, price: { ...price, amount: 3 }, cut: 70 },
      ] }])
      return Response.json([{ id: 'old1', deals: [
        { shop: { id: 61 }, price, regular },
        { shop: { name: 'Other' }, price, cut: 75 },
        { shop: { name: 'Best' }, price: { ...price, amount: 5 }, regular },
      ] }])
    })
    config.price_compare_regions = 'NONE'
    const result = await prices.query(actor, 'Alpha', first)
    assert.match(result, /Steam CNY 6\.00 · 原价 CNY 10\.00（-40%）/)
    assert.match(result, /Steam 史低 CNY 3\.00（-70%） · Best CNY 5\.00（-50%）/)
    assert.match(result, /详情\nhttps:\/\/store\.steampowered\.com\/app\/42\/$/)
    assert.deepEqual(requests.filter(u => u.pathname === '/games/info/v2').map(u => u.searchParams.get('id')), ['old1'])
  }
})

test('missing history uses a matching deal discount or a same-currency regular price', async () => {
  for (const [amount, currency, cut, regular] of [[5, 'CNY', '-50%', false], [4, 'CNY', '', false],
    [4, 'CNY', '-60%', true], [5, 'USD', '', true]] as const) {
    const { prices, config, requests } = setup(url => {
      if (url.pathname === '/games/search/v1') return Response.json([{ id: 'a', title: 'Alpha', appid: 42 }])
      if (url.pathname === '/games/storelow/v2') return new Response(null, { status: 503 })
      if (url.pathname === '/api/appdetails') return Response.json({})
      return Response.json([{ id: 'a', deals: [
        { shop: { id: 61 }, price: { amount: 5, currency: 'CNY' }, cut: 50, regular: regular ? {amount:10,currency:'CNY'} : undefined, storeLow: { amount, currency } },
        { shop: { name: 'Shop' }, price: { amount: 4, currency: 'CNY' }, regular: { amount: 10, currency: 'USD' } },
      ] }])
    })
    config.price_compare_regions = 'NONE'
    const reply = await prices.query(actor, 'Alpha')
    assert.ok(reply.includes('Steam 史低 ' + currency + ' ' + amount + '.00' + (cut ? '（' + cut + '）' : '') + ' · Shop CNY 4.00\n'))
    assert.ok(!requests.some(u => u.pathname === '/games/info/v2'))
  }
})

test('a cold exchange outage leaves original prices, then recovery can show equal or cheaper prices', async t => {
  const dir = await mkdtempDisposable(join(tmpdir(), 'ssm-cold-'))
  t.after(() => dir.remove())
  let now = 0, calls = 0
  const service = new ExchangeRates(join(dir.path, 'rates.json'), async () => {
    calls++
    return now === 0 ? new Response(null, { status: 503 })
      : Response.json([{ base: 'CNY', quote: 'HKD', rate: calls === 2 ? 2 : 4 }])
  }, () => now, new AbortController().signal)
  const { prices, config } = setup(url => {
    const hk = url.searchParams.get('cc') === 'HK'
    return Response.json({ 42: { success: true, data: { name: 'Alpha', price_overview: hk
      ? { currency: 'HKD', final: 2000, initial: 4000 } : { currency: 'CNY', final: 1000, initial: 1000 } } } })
  }, undefined, () => service.get())
  config.itad_api_key = ''
  config.price_compare_regions = 'HK'
  async function render() {
    let svg = ''
    await prices.query(actor, 'steam://store/42', false, async card => { svg = layout(card, { covers: [] }) })
    return svg
  }
  const cold = await render()
  assert.match(cold, /HK\$20/)
  assert.match(cold, /HK\$40/)
  assert.doesNotMatch(cold, /两区价格相同|更贵/)
  now += 899999
  await render()
  assert.equal(calls, 1)
  now++
  assert.match(await render(), /两区价格相同/)
  now += 21600000
  await service.get()
  await service.idle()
  assert.match(await render(), /国区更贵，多花¥5 \(\+100\.00%\)/)
})

test('Steam regional price comparison converts both prices to yuan and prints the difference', async () => {
  const { prices, config } = setup(url => {
    assert.equal(url.pathname, '/api/appdetails')
    const hk = url.searchParams.get('cc') === 'HK'
    return Response.json({ 42: { success: true, data: { name: 'Example', price_overview: hk
      ? { currency: 'HKD', final: 13090, initial: 18700 }
      : { currency: 'CNY', final: 7560, initial: 10800 } } } })
  }, undefined, async () => ({ HKD: 0.8576 }))
  config.itad_api_key = ''
  config.price_compare_regions = 'HK'
  const reply = await prices.query(actor, 'https://store.steampowered.com/app/42/', false, async card => {
    assert.deepEqual(card.prices?.map(row => row.cny), [
      { currentCents: 7560, regularCents: 10800, converted: false },
      { currentCents: 11226, regularCents: 16037, converted: true },
    ])
    for (const theme of ['glass', 'classic'] as const) {
      const svg = layout({ ...card, theme }, { covers: [] })
      assert.match(svg, /¥112\.26/)
      assert.match(svg, /¥160\.37/)
      assert.match(svg, /港区更贵，多花¥36\.66 \(\+48\.49%\)/)
      assert.doesNotMatch(svg, /HK\$130\.9/)
    }
  })
  assert.match(reply, /https:\/\/store\.steampowered\.com\/app\/42\/$/)
})

test('exchange rates refresh once, keep the last successful cache on failure, and survive reload', async t => {
  const dir = await mkdtempDisposable(join(tmpdir(), 'ssm-rates-'))
  t.after(() => dir.remove())
  const file = join(dir.path, 'exchange-rates.json')
  let now = 1_000_000, requests = 0, fail = false, quote = 1.25
  const fetchRates: typeof fetch = async () => {
    requests++
    return fail ? new Response(null, { status: 503 }) :
      Response.json([{ base: 'CNY', quote: 'HKD', rate: quote }])
  }
  const create = () => new ExchangeRates(file, fetchRates, () => now, new AbortController().signal)
  const rates = create()
  const initial = await Promise.all([rates.get(), rates.get()])
  assert.deepEqual(initial.map(entry => entry.HKD), [0.8, 0.8])
  assert.equal(requests, 1)
  now += 6 * 60 * 60 * 1000
  fail = true
  assert.equal((await rates.get()).HKD, 0.8)
  await rates.idle()
  assert.equal((await rates.get()).HKD, 0.8)
  assert.equal(requests, 2)
  const restarted = create()
  assert.equal((await restarted.get()).HKD, 0.8)
  await restarted.idle()
  assert.equal(requests, 3)
  fail = false
  quote = 2
  now += 15 * 60 * 1000
  assert.equal((await restarted.get()).HKD, 0.8)
  await restarted.idle()
  assert.equal((await restarted.get()).HKD, 0.5)
  assert.equal((await create().get()).HKD, 0.5)
  assert.equal(requests, 4)
})

test('translation only follows an explicit empty Chinese ITAD search, at most once', async () => {
  let calls = 0
  const { prices, requests } = setup(url => {
    const term = url.searchParams.get('title')
    if (term === '命中') return Response.json(games)
    if (term === '错误') return new Response('', { status: 401 })
    if (term === '异常') return Response.json({ games: [] })
    if (term === '限流') return new Response('', { status: 429 })
    return Response.json([])
  }, async query => { calls++; return query === '仍为中文' ? '测试' : 'Demo' })
  await assert.rejects(prices.query(actor, '错误'), /鉴权失败/)
  await assert.rejects(prices.query(actor, '异常'), /响应异常/)
  await assert.rejects(prices.query(actor, '限流'), /受限/)
  assert.match(await prices.query(member, '命中'), /Alpha/)
  await prices.query(actor, 'English')
  assert.equal(calls, 0)
  assert.match(await prices.query(actor, '中文'), /未找到/)
  assert.equal(calls, 1)
  assert.equal(requests.at(-1)?.searchParams.get('title'), 'Demo')
  const count = requests.length
  await prices.query(actor, '仍为中文')
  assert.equal(requests.length, count + 1)
  assert.equal(calls, 2)
})

test('Steam link fallback, labelled regions and absent price distinct from free, no key leak', async () => {
  const { prices, requests, config } = setup(url => {
    if (url.hostname === 'api.isthereanydeal.com') return new Response('', { status: 403 })
    assert.equal(url.hostname, 'store.steampowered.com')
    assert.equal(url.searchParams.has('key'), false)
    const id = url.searchParams.get('appids')!
    const jp = url.searchParams.get('cc') === 'JP'
    return Response.json({ [id]: { success: true, data: { name: 'Example', is_free: id === '100',
      ...(jp && id === '42' && { price_overview: { currency: 'JPY', initial: 150000, final: 120000 } }) } } })
  })
  const result = await prices.query(actor, 'https://store.steampowered.com/app/42/example/')
  assert.match(result, /CN 区 · Steam 暂无价格/)
  assert.match(result, /回退 · JP 区 · Steam JPY 1200\.00/)
  assert.doesNotMatch(result, /免费|local-only/)
  config.itad_api_key = ''
  assert.match(await prices.details('100'), /免费/)
  assert.doesNotMatch(await prices.details('101'), /免费/)
  const length = requests.length
  await assert.rejects(prices.query(actor, 'https://example.com/app/42'), /链接/)
  await assert.rejects(prices.details('4294967296'), /AppID/)
  assert.equal(requests.length, length)
  assert.throws(() => setting('price_region', 'UK'))
  assert.throws(() => setting('itad_api_key', 'test'))
  assert.throws(() => configure({ itad_api_base: 'http://example.com' }))
})

test('glass price card fits the full store, omits duplicate subtitle and wraps English on word boundaries', () => {
  const title = 'Subnautica - 深海迷航'
  const card: Card = {kind:'price',title,games:[{appid:'264710',name:title}],
    details:{englishName:'Subnautica',reviews:['好评如潮  97% (345,956)','好评如潮  97% (31,405)'],release:'2018 年 1 月 23 日',
    description:'Descend into the depths of an alien underwater world filled with wonder and peril. Craft equipment, pilot submarines and out-smart wildlife to explore lush coral reefs, volcanoes, cave systems, and more - all while trying to survive.',
    tags:['冒险','独立','单人','Steam 成就','完全支持控制器','已支持 VR','Steam 集换式卡牌','支持 VR'],developer:'Unknown Worlds',publisher:'Unknown Worlds'},
    prices:[{region:'CN',current:'CNY 37.25',regular:'CNY 149.00',discount:'-75%',storeLow:'CNY 24.99',storeLowDiscount:'-83%',other:'CNY 37.25',otherDiscount:'-75%',shop:'Epic Game Store',low:'CNY 24.99',cny:{currentCents:3725,regularCents:14900,converted:false}},
    {region:'HK',current:'HKD 57.00',regular:'HKD 228.00',discount:'-75%',cny:{currentCents:5017,regularCents:20068,converted:true}}]}
  const svg = layout(card, { covers:['data:image/png;base64,AAAA'] })
  assert.match(svg, /^<svg width="820" height="509"/)
  assert.ok(svg.includes('(Epic Game Store)'))
  assert.ok(svg.includes('港区更贵，多花¥12.92 (+34.68%)'))
  assert.ok(svg.includes('>-83%</text>'))
  assert.ok(svg.includes('filled</text>'))
  assert.ok(!svg.includes('>Subnautica</text>'))
})

test('historical Steam price without a reported discount uses the Steam store regular price only in the same currency', async () => {
  for (const currency of ['CNY','USD']) {
    const { prices, config } = setup(url => {
      if (url.pathname === '/games/search/v1') return Response.json([{ id:'a', title:'Game', appid:42 }])
      if (url.pathname === '/games/storelow/v2') return Response.json([{id:'a',lows:[{shop:{id:61},price:{amount:24.99,currency}}]}])
      if (url.pathname === '/api/appdetails') return Response.json({42:{success:true,data:{
        name:'Game', price_overview:{initial:14900,final:3725,currency:'CNY',discount_percent:75}
      }}})
      return Response.json([])
    })
    config.price_compare_regions = 'NONE'
    const result = await prices.query(actor, 'Game', true)
    if (currency === 'CNY') assert.ok(result.includes('Steam 史低 CNY 24.99（-83%）'))
    else assert.match(result, /Steam 史低 USD 24\.99(?!（)/)
  }
})

test('Steam history with zero cut and a regular price equal to the low falls back to the current list price', async () => {
  const title = 'Subnautica - 深海迷航'
  const cny = (amount: number) => ({ amount, currency: 'CNY' })
  const steam = { id: 61, name: 'Steam' }
  const game = { id: 'sub', appid: 264710, title: 'Subnautica' }
  const { prices, config } = setup(url => {
    switch (url.pathname) {
      case '/games/lookup/v1': return Response.json({ game })
      case '/games/search/v1': return Response.json([game])
      case '/api/appdetails': return Response.json({ 264710: { success: true, data: {
        name: title, price_overview: { initial: 14900, final: 3725, currency: 'CNY' },
      } } })
      case '/games/prices/v3': return Response.json([{ id: game.id, deals: [
        { shop: steam, price: cny(37.25), regular: cny(149), cut: 75, storeLow: cny(24.99) },
        { shop: { name: 'Epic Game Store' }, price: cny(37.25), cut: 75 },
      ], historyLow: { all: cny(24.99) } }])
      case '/games/storelow/v2': return Response.json([{ id: game.id, lows: [
        { shop: steam, price: cny(24.99), regular: cny(24.99), cut: 0 },
      ] }])
      default: throw Error(url.pathname)
    }
  })
  config.price_compare_regions = 'NONE'
  for (const first of [false, true]) {
    const cards: Card[] = []
    const text = await prices.query(actor, first ? title : 'https://store.steampowered.com/app/264710/', first,
      async card => { cards.push(card) })
    assert.ok(text.includes('Steam 史低 CNY 24.99（-83%）'))
    const row = cards[0].prices![0]
    assert.equal(row.discount, '-75%')
    assert.equal(row.otherDiscount, '-75%')
    assert.equal(row.storeLowDiscount, '-83%')
    assert.equal(row.low, 'CNY 24.99')
    assert.ok(layout(cards[0], { covers: [] }).includes('>-83%</text>'))
  }
})

test('Steam low discounts prefer history, then a matching quote, and never borrow a different price or currency', async () => {
  const cny = (amount: number) => ({ amount, currency: 'CNY' })
  const cases = [
    { low: 20, regular: 100, history: 50, cut: 65, expected: '-65%' },
    { low: 20, regular: 100, history: 50, cut: 0, expected: '-60%' },
    { low: 20, regular: 100, history: 20, cut: 101, expected: '-80%' },
    { low: 20, regular: 100, history: 20, cut: 0, currency: 'USD', expected: '' },
    { low: 20, regular: 20, history: 20, cut: 0, expected: '' },
    { low: 20, regular: 15, history: 20, cut: 0, expected: '' },
    { low: 20, history: 20, cut: 0, expected: '' },
    { low: 25, history: 25, cut: 0, expected: '-75%' },
    { low: 0, regular: 100, history: 0, cut: 0, expected: '-100%' },
  ]
  for (const { low, regular, history, cut, currency = 'CNY', expected } of cases) {
    const { prices, config } = setup(url => {
      if (url.pathname === '/games/search/v1') return Response.json([{ id: 'a', title: 'Test', appid: 42 }])
      if (url.pathname === '/api/appdetails') return Response.json({})
      if (url.pathname === '/games/storelow/v2') return Response.json([{ id: 'a', lows: [
        { shop: { id: 61 }, price: { amount: low, currency }, regular: { amount: history, currency }, cut },
      ] }])
      return Response.json([{ id: 'a', deals: [
        { shop: { id: 61 }, price: cny(25), regular: regular === undefined ? undefined : cny(regular), cut: 75 },
        { shop: { name: 'Shop' }, price: cny(20), regular: cny(200), cut: 90 },
      ] }])
    })
    config.price_compare_regions = 'NONE'
    const cards: Card[] = []
    const text = await prices.query(actor, 'Test', false, async card => { cards.push(card) })
    assert.equal(cards[0].prices![0].storeLowDiscount, expected)
    assert.ok(text.includes('Steam 史低 ' + currency + ' ' + low.toFixed(2) +
      (expected ? '（' + expected + '）' : '') + ' · Shop CNY 20.00（-90%）'))
  }
})
