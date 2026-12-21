import test from 'node:test'
import assert from 'node:assert/strict'
import { Prices, type Translate } from '../packages/runtime/src/prices'
import { configure, setting } from '../packages/core/src/config'
import type { Actor } from '../packages/core/src/state'

const actor: Actor = { platform: 'mock', selfId: 'bot', channelId: 'x', userId: 'a', direct: false, admin: false, mentions: [] }
const member = { ...actor, userId: 'b' }
function setup(handler: (url: URL, init?: RequestInit) => Response | Promise<Response>, translate?: Translate) {
  let stamp = 0
  const config = configure({ itad_api_key: 'local-only', price_compare_regions: 'JP' })
  const requests: URL[] = []
  const prices = new Prices(() => config, () => stamp, new AbortController().signal, translate, async (url, init) => {
    assert.ok(url instanceof URL)
    requests.push(url)
    return handler(url, init)
  })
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
  const { prices, config, requests } = setup(url => url.pathname === '/games/search/v1'
    ? Response.json(games) : pending.promise)
  await prices.query(actor, 'Alpha')
  const selection = prices.select(actor, '1')
  config.itad_api_base = 'https://new.invalid'
  prices.clearCache()
  pending.resolve(Response.json([]))
  assert.match((await selection)!, /重新查询/)
  assert.equal(requests.length, 2)
  assert.ok(requests.every(url => url.hostname !== 'new.invalid'))
})

test('ITAD merged search, scoped candidates, px, country, currency and history', async () => {
  const { prices, requests, config, advance } = setup((url, init) => {
    assert.equal(url.hostname, 'api.isthereanydeal.com')
    if (url.pathname === '/games/search/v1') {
      return Response.json([{ id: 'id1', title: 'Alpha' }, { id: 'id2', title: 'Beta' }])
    }
    assert.equal(url.pathname, '/games/prices/v3')
    assert.equal(init?.method, 'POST')
    const [id] = JSON.parse(String(init?.body))
    const jp = url.searchParams.get('country') === 'JP'
    const currency = jp ? 'JPY' : 'CNY'
    return Response.json([{ id, deals: [{ shop: { id: 61 }, price: { amount: 5, currency },
      regular: { amount: 10, currency }, storeLow: { amount: 4, currency } },
      { shop: { name: 'Shop B' }, price: { amount: 4, currency } }], historyLow: { all: { amount: 3, currency } } }])
  })
  const [first, second] = await Promise.all([prices.query(actor, 'Game A'), prices.query(member, 'Game A')])
  assert.equal(first, second)
  assert.equal(requests.length, 1)
  assert.match(await prices.query(actor, 'new'), /尚未结束/)
  assert.equal(await prices.select(member, '我有 2'), undefined)
  assert.equal(await prices.select({ ...actor, channelId: 'other' }, '1'), undefined)
  assert.equal(await prices.select({ ...actor, selfId: 'other' }, '1'), undefined)
  const beta = await prices.select(actor, '2')
  assert.match(beta!, /^Beta/)
  assert.match(beta!, /Steam 史低 CNY 4\.00/)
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

test('translation only follows an explicit empty Chinese ITAD search, at most once', async () => {
  let calls = 0
  const { prices, requests } = setup(url => {
    const term = url.searchParams.get('title')
    if (term === '错误') return new Response('', { status: 401 })
    if (term === '异常') return Response.json({ games: [] })
    if (term === '限流') return new Response('', { status: 429 })
    return Response.json([])
  }, async query => { calls++; return query === '仍为中文' ? '测试' : 'Demo' })
  await assert.rejects(prices.query(actor, '错误'), /鉴权失败/)
  await assert.rejects(prices.query(actor, '异常'), /响应异常/)
  await assert.rejects(prices.query(actor, '限流'), /受限/)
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
