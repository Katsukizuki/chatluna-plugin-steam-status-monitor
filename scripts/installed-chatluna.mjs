import { Context } from 'cordis'
import { Database } from 'minato'
import { MemoryDriver } from '@minatojs/driver-memory'
import * as plugin from 'chatluna-steam-status-monitor'
import assert from 'node:assert/strict'
import { checkCommands, checkOpeningImage } from './p9-contract.mjs'
import { checkTrial } from './p12-contract.mjs'

globalThis.fetch = async () => new Response(null,{status:404})
await checkTrial(plugin)
const ctx = new Context()
try {
  await ctx.plugin(Database).await()
  await ctx.plugin(MemoryDriver,{}).await()
  const actions = new Map()
  ctx.provide('koishi', {})
  ctx.provide('satori', {bots:[]})
  Object.defineProperty(ctx, 'middleware', {value:()=>{}})
  Object.defineProperty(ctx, 'command', {value:name=>({action(fn){actions.set(name.split(' ')[0],fn)}})})
  const fiber = ctx.plugin(plugin,{instanceId:'probe',font_download_enabled:false,notify_send_image:false})
  await fiber.await()
  async function call(line, authority = 3) {
    const [name,...args] = line.replace(/^steam /,'steam.').replace('steam.BL','steam.bl').replace('steam.ABL','steam.abl').split(' ')
    return actions.get(name)({session:{user:{authority},userId:'alice',selfId:'100',platform:'mock',isDirect:false,
      channelId:'test-channel',messageId:'fixture'}},args.join(' '))
  }
  assert.match(await call('steam addid 12345678 Foo'), /已添加/)
  await checkCommands(call)
  await checkOpeningImage(call)
  const result=await call('steam test_presence_render 12345678 online')
  assert.match(result,/data:image\/png;base64,iVBOR/)
  await fiber.dispose()
  assert.equal(await call('steam help'),undefined)
  console.log('Installed ESM + Cordis 4.0.0-rc.15 + MemoryDriver + real worker PNG OK (local command shim)')
} finally { await ctx.fiber.dispose() }
