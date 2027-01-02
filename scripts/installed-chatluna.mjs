import { Context } from 'cordis'
import { Database } from 'minato'
import { MemoryDriver } from '@minatojs/driver-memory'
import * as plugin from 'chatluna-plugin-steam-status-monitor'
import assert from 'node:assert/strict'
import { checkCommands, checkOpeningImage, prepareFonts } from './p9-contract.mjs'
import { checkTrial } from './p12-contract.mjs'

globalThis.fetch = async () => new Response(null,{status:404})
await checkTrial(plugin)
const ctx = new Context()
try {
  await ctx.plugin(Database)
  await ctx.plugin(MemoryDriver,{})
  const actions = new Map()
  ctx.provide('koishi', {})
  ctx.provide('satori', {bots:[]})
  Object.defineProperty(ctx, 'middleware', {value:()=>{}})
  Object.defineProperty(ctx, 'command', {value:name=>({action(fn){actions.set(name.split(' ')[0],fn)}})})
  const fiber = ctx.plugin(plugin,{instanceId:'probe',font_download_enabled:false,notify_send_image:false})
  await fiber
  async function call(line, authority = 3) {
    const [name,...args] = line.replace(/^steam /,'steam.').replace('steam.BL','steam.bl').replace('steam.ABL','steam.abl').split(' ')
    return actions.get(name)({session:{user:{authority},userId:'alice',selfId:'100',platform:'mock',isDirect:false,
      channelId:'test-channel',messageId:'fixture'}},args.join(' '))
  }
  assert.match(await call('steam addid 12345678 Foo'), /已添加/)
  if (process.env.SSM_WASM_ONLY === '1') assert.match(await call('steam list'), /Foo/)
  const png = await prepareFonts(call, 'probe')
  const players = await call('steam list')
  if (png) assert.match(players, /^<img src="data:image\/png;base64,iVBOR[A-Za-z0-9+/=]+"\/>$/)
  assert.match(await call('steam list text'), /Foo/)
  await checkCommands(call)
  if (png) await checkOpeningImage(call)
  const result=await call('steam test_presence_render 12345678 online')
  assert.match(result,png ? /data:image\/png;base64,iVBOR/ : /上线/)
  await fiber.dispose()
  // Exercise the installed price card with the real PNG worker and offline responses.
  actions.clear()
  globalThis.fetch = async url => {
    if (url.pathname === '/api/storesearch/') return Response.json({ items: [{ id: 42, name: '示例游戏' }, { id: 43, name: '其他' }] })
    if (url.pathname === '/api/appdetails') return Response.json({ 42: { success: true, data: {
      name: '示例游戏', price_overview: { currency: 'CNY', final: 500, initial: 1000 },
    } } })
    return new Response(null, { status: 404 })
  }
  const buyer = ctx.plugin(plugin, { instanceId: 'price', font_download_enabled: false, notify_send_image: true })
  await buyer
  await prepareFonts(call, 'price')
  const list = await call('steam price 示例')
  assert.match(list, /180 秒.*\n1\. 示例游戏/)
  assert.doesNotMatch(list, /<img/)
  const resultCard = await call('steam price 1')
  if (!png) assert.match(resultCard, /示例游戏/)
  else assert.match(resultCard, /^<img src="data:image\/png;base64,iVBOR[A-Za-z0-9+/=]+"\/>\nhttps:\/\/store\.steampowered\.com\/app\/42\/$/)
  await buyer.dispose()
  assert.equal(await call('steam help'),undefined)
  console.log('Installed ESM + Cordis 4.0.0-rc.16 + MemoryDriver', png ? 'real worker PNG OK' : 'fontless WASM text fallback OK')
} finally { await ctx.fiber.dispose() }
