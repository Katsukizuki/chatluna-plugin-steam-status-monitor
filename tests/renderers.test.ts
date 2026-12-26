import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { configure } from '../packages/core/src/config'
import { userKey, rankCard, type Card } from '../packages/core/src/state'
import { layout } from '../packages/runtime/src/layout'
import { dailyPower } from '../packages/runtime/src/art/power'
import { Commands } from '../packages/runtime/src/commands'
import { actorFrom } from '../packages/runtime/src/host'
import { enqueue } from '../packages/runtime/src/delivery'
import { steamClient } from '../packages/runtime/src/steam'
import { Prices } from '../packages/runtime/src/prices'
import { actor, fixture, sid } from './admin-fixture'

const signal = new AbortController().signal
const game = { appid: '413150', name: 'Stardew Valley' }
const base = { title: '样例甲', player: '样例甲', games: [game], day: '2026-12-19', clock: '21:36' }
const svg = (c: Partial<Card>, steamList = false) => layout({ ...base, ...c }, { covers: [], steamList })

test('AstrBot glass opening uses a portrait, avatar, power and real session statistics', async () => {
  const image = svg({ kind: 'start', player: '样例玩家甲', note: '超音速飞行', onlineCount: 42892, playtimeHours: 42 })
  assert.match(image, /^<svg width="512" height="192"/)
  assert.match(image, /x="14" y="13" width="118" height="162"/)
  assert.match(image, /x="142" y="39" width="68" height="68"/)
  for (const field of ['样例玩家甲','正在游玩','Stardew Valley','今天的超能力','超音速飞行','在线 42,892','游戏时间 42.0 小时','GameId:413150']) {
    assert.ok(image.includes(field), field)
  }
  assert.doesNotMatch(image, /AURORA|NOW PLAYING|开始游玩/)
  assert.doesNotMatch(svg({ kind: 'start' }), /在线 |游戏时间 |今天的超能力/)
  assert.match(svg({ kind: 'start', onlineCount: 0 }), /在线 0/)
  const abilities = (await readFile('assets/abilities.txt','utf8')).split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  assert.equal(abilities.length, 12)
  assert.equal(dailyPower('76561197999999999', base.day, abilities), '听懂地图边角的风声')
})

test('AstrBot end and offline keep event time, duration thresholds and safe long names', () => {
  const image = svg({ kind: 'end', minutes: 781, player: '<abc>&' + '超长名字'.repeat(40) })
  assert.match(image, /已玩 13\.0小时/)
  assert.match(image, /结束 21:36/)
  assert.match(image, />MAX</)
  assert.match(image, /&lt;abc&gt;&amp;.*…/)
  assert.match(svg({ kind: 'end', minutes: 4 }), /风扇都没转热/)
  assert.match(svg({ kind: 'offline', minutes: 75 }), /本次在线 1\.2小时/)
  assert.match(svg({ kind: 'offline', minutes: 105 }), /本次在线 1\.8小时/)
})

test('Distinct dimensions and last compact page with one game', () => {
  for (const [kind, width, classic] of [
    ['achievement',468,420], ['rank',680,680], ['blacklist',742,742], ['list',540,600],
    ['store',820,820], ['price',820,820], ['owned',820,820],
  ] as const) {
    assert.ok(svg({ kind }).startsWith('<svg width="'+width+'"'))
    assert.ok(svg({ kind, theme:'classic' }).startsWith('<svg width="'+classic+'"'))
  }
  assert.match(svg({ kind: 'list', theme: 'classic' }, true), /^<svg width="400"/)
  const last = svg({ kind: 'owned', compact: true, page: 2, pages: 2, pageSize: 10, addedCount: 11 })
  assert.match(last, /^<svg width="820" height="256"/)
  assert.match(last, /本次新入库 11 款/)
  assert.match(last, />#11</)
  assert.match(last, /第 2\/2 页/)
  assert.doesNotMatch(svg({ kind: 'owned' }), /本次新入库 11 款|>#11</)
})

test('List, mentions and ranking pass structured rows, text mode skips drawing', async () => {
  const { monitor, repo } = await fixture()
  const commands = new Commands(monitor)
  const cards: Card[] = []
  const collect = async (c: Card) => { cards.push(c) }
  monitor.deps.steam.summaries = async () => [{ steamid: sid, name: 'fresh', gameid: game.appid, gameextrainfo: game.name }]
  await repo.write(s => {
    s.binding[userKey(actor, 'friend')] = { sid, nickname: '*' }
    const entry = { sid, gameId: game.appid, title: game.name, date: '2026-12-14', minutes: 60 }
    s.daily.a = entry
    s.daily.b = { ...entry, date: '2026-12-13', minutes: 15 }
    s.daily.c = { ...entry, gameId: '42', title: '第二款', minutes: 5 }
  })
  for (const name of ['list','在干嘛','steamwho']) {
    const requester = actorFrom({ ...actor, event: { member: { nick: '发起者' } },
      elements: [{ type: 'at', attrs: { id: 'friend' } }] }, configure())
    await commands.execute(requester, name, '', collect)
    const card = cards.pop()
    assert.equal(card?.title, '发起者')
    const row = card.players?.[0]
    assert.equal(row?.name, 'fresh')
    assert.equal(row.status, 'playing')
    assert.deepEqual(row.games, [game])
  }
  await commands.execute(actor, 'list', 'text', collect)
  await commands.execute(actor, 'steamwho', '', collect)
  await commands.execute(actor, 'rank', 'week text', collect)
  assert.equal(cards.length, 0)
  await commands.execute(actor, 'rank', 'week', collect)
  const player = cards.pop()?.players?.[0]
  assert.equal(player?.minutes, 80)
  assert.deepEqual(player.games.map(g => g.minutes), [75,5])
  const many = Array.from({ length: 17 }, () => ({ ...game, minutes: 1 }))
  const summary = rankCard([{ ...player, games: many }], '本周').players![0]
  assert.equal(summary.games.at(-1)?.minutes, 2)
  assert.equal(summary.games.length, 16)
})

test('Queued end cards retain the actual exit clock even when confirmation is delayed', async () => {
  const { monitor, repo, now } = await fixture()
  const c = monitor.settings()
  await repo.write(s => {
    assert.ok(enqueue(s, 'event', { kind: 'end', sid, created: now(), message: '结束',
      card: { title: '结束', games: [game], minutes: 75, clock: '21:27' } }, c, c.timeZone))
    const card = Object.values(s.delivery)[0].card!
    assert.equal(card.player, '样例甲')
    assert.match(svg(card), /结束 21:27/)
    assert.match(svg(card), /已玩 1.2小时/)
  })
})

test('Steam lookup filters by AppID and supplies cover, achievement icon and rarity', async () => {
  const client = steamClient('fake', () => 0, async input => {
    const url = new URL(String(input))
    const reply = (response: unknown) => Response.json({ response })
    if (url.pathname.includes('GetNumberOfCurrentPlayers')) return reply({ player_count: 42892 })
    if (url.pathname.includes('GetOwnedGames')) {
      assert.equal(url.searchParams.get('appids_filter[0]'), game.appid)
      return reply({ games: [{ appid: 1, playtime_forever: 10 }, { appid: 413150, playtime_forever: 2520 }] })
    }
    if (url.pathname.includes('GetItems')) return reply({ store_items: [{ id: 413150, assets: { library_capsule_2x: 'folder/cover.jpg' } }] })
    const row = { name: 'ACH_1', displayName: '第一次', icon: 'https://cdn.steamstatic.com/icon.png' }
    if (url.pathname.includes('GetSchemaForGame')) return Response.json({ game: { availableGameStats: { achievements: [row] } } })
    return Response.json({ achievementpercentages: { achievements: [{ name: 'ACH_1', percent: '5.8' }] } })
  })
  assert.equal(await client.playerCount!(game.appid, signal), 42892)
  assert.equal(await client.playtime!(sid, game.appid, signal), 42)
  assert.equal(await client.libraryCover!(game.appid, signal), 'folder/cover.jpg')
  const item = (await client.achievementDetails!(game.appid, signal)).get('ACH_1')
  assert.equal(item?.percent, 5.8)
  assert.equal(item.name, '第一次')
  assert.ok(item.icon.endsWith('icon.png'))
})

test('Store detail preserves Chinese and English titles and separate review counts', async () => {
  const prices = new Prices(configure, Date.now, signal, undefined, async input => {
    const url = new URL(String(input))
    if (url.pathname.includes('GetAppReviews')) {
      const language = JSON.parse(url.searchParams.get('input_json')!).languages[0]
      return Response.json({ response: { query_summary: { total_reviews: 100, total_positive: language === 'all' ? 95 : 89 } } })
    }
    return Response.json({ [game.appid]: { success: true, data: {
      name: url.searchParams.get('l') === 'english' ? game.name : '星露谷物语', developers: ['Example'],
    } } })
  })
  const detail = await prices.metadata(game.appid, true)
  assert.equal(detail?.details.englishName, game.name)
  assert.equal(detail?.details.developer, 'Example')
  assert.match(detail!.details.reviews![0], /95%/)
  assert.match(detail!.details.reviews![1], /89%/)
})

test('list and alllist use the requesting account, prefer Steam and fall back to the same QQ user', async t => {
  const { Cards } = await import('../packages/runtime/src/cards')
  const { monitor, repo } = await fixture()
  const commands = new Commands(monitor)
  const qq = 'https://q1.qlogo.cn/g?b=qq&nk=12345678&s=100'
  const steam = 'https://avatars.steamstatic.com/profile.jpg'
  const user = actorFrom({...actor, userId:'12345678', messageId:'m', user:{authority:3},
    event:{member:{nick:'请求者', user:{avatar:qq}}}}, configure())
  monitor.deps.steam.summaries = async () => [{ steamid:sid, avatar:steam }]
  const cards: Card[] = []
  const collect = async (c: Card) => { cards.push(c) }
  await commands.execute(user, 'list', '', collect)
  const unbound = cards.pop()!
  assert.equal(unbound.avatar, undefined)
  assert.equal(unbound.senderAvatar, qq)
  assert.equal(unbound.senderQQ, user.userId)
  await repo.write(s => { s.binding[userKey(user, user.userId)] = {sid, nickname:'*', verified:true} })
  const hits: string[] = []
  const media = new Cards(async url => { hits.push(String(url)); return new Response(null, {status:503}) })
  t.mock.method(media, 'avatar', async (url?: string) => url === steam ? 'steam-image' : '')
  for (const cmd of ['list','alllist']) {
    await commands.execute(user, cmd, '', collect)
    const card = cards.pop()!
    assert.equal(card.title, '请求者')
    assert.equal(card.avatar, steam)
    assert.equal(await media['headerAvatar'](card, signal), 'steam-image')
  }
  assert.equal(hits.length, 0)
  await media['headerAvatar']({...unbound, senderAvatar:'https://example.invalid/other.png'}, signal).catch(() => '')
  assert.deepEqual(hits, [qq])
  const { Resvg } = await import('@resvg/resvg-js')
  const png = new Resvg('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="8" fill="blue"/></svg>').render().asPng()
  const fallback = new Cards(async url => {
    hits.push(String(url))
    return String(url) === qq ? new Response(new Uint8Array(png)) : new Response(null, {status:503})
  })
  const avatar = await fallback['headerAvatar']({...unbound, avatar:steam}, signal)
  assert.equal(avatar, 'data:image/png;base64,' + png.toString('base64'))
  assert.deepEqual(hits, [qq,steam,qq])
  for (const theme of ['glass','classic'] as const) {
    const svg = layout({...unbound, theme}, {covers:[], avatar})
    assert.ok(svg.includes(avatar))
  }
})
