import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { checkCommands, checkOpeningImage, prepareFonts } from './p9-contract.mjs'
import { checkTrial } from './p12-contract.mjs'
const require=createRequire(import.meta.url)
const { App }=require('koishi')
const mock=require('@koishijs/plugin-mock').default
const sqlite=require('@koishijs/plugin-database-sqlite').default
const plugin=require('koishi-plugin-steam-status-monitor')
const root=process.cwd(), channel='test-channel'
const config={instanceId:'probe',notify_send_image:false,font_download_enabled:false}
globalThis.fetch=async()=>new Response(null,{status:404})

await checkTrial(plugin)
async function boot(database, options={}, init=false) {
  const app=new App({prefix:['/']})
  app.plugin(sqlite,{path:join(root,database+'.db')})
  app.plugin(mock,{selfId:'100'})
  const fiber=app.plugin(plugin,{...config,...options})
  await app.start()
  if (init) {
    for (const level of [0,1,3]) await app.mock.initUser('u'+level,level)
    await app.mock.initChannel(channel)
  }
  const call=async (line,level=3)=>{
    const replies=await app.mock.client('u'+level,channel).receive('/'+line)
    assert.ok(replies.length<=1, 'duplicate answer '+line)
    return replies.join('')
  }
  const rows=async name=>(await app.database.get('ssm_'+name,{instance:'probe'})).map(row=>JSON.parse(row.payload))
  return {app, fiber, call, rows, close:()=>app.stop()}
}
const main=await boot('a',{},true)
try {
  assert.match(await main.call('steam addid 12345678 <at id="u1"/> Foo'),/已添加/)
  if (process.env.SSM_WASM_ONLY === '1') assert.match(await main.call('steam list'), /Foo/)
  const png = await prepareFonts(main.call, 'probe')
  if (png) assert.match(await main.call('steam list'), /(?:base64,|base64:\/\/)iVBOR/)
  await checkCommands(main.call)
  if (png) await checkOpeningImage(main.call)
  const image=await main.call('steam test_presence_render 12345678 online')
  assert.match(image,png ? /image\/png|base64|<img/ : /上线/)
  assert.equal((await main.rows('watch')).length,1)
  assert.equal((await main.rows('target'))[0].monitor,false)
} finally {await main.close()}
for(let i=1;i<=3;i++) {
  const next=await boot('a')
  try {
    assert.match(await next.call('steam config'),/本群监控 未启用/)
    assert.match(await next.call('steam list text',1),/Foo/)
  } finally {await next.close()}
}
console.log('Installed Koishi 4.18.11 + mock 2.6.6 + SQLite 4.7.0, 3 cold restarts OK')

const migrationFile=join(root,'before.ssm')
const backup=await boot('a',{migrationMode:'backup',migrationFile})
try {assert.match(await backup.call('steam config'),/暂停/)} finally {await backup.close()}
const migrationDigest=createHash('sha256').update(await readFile(migrationFile)).digest('hex')
const started=performance.now()
for (const [i,migrationMode] of ['stage','stage','none','activate','none'].entries()) {
  const next=await boot('recovery',{migrationMode,migrationFile,migrationDigest},i===0)
  try {
    const text=await next.call('steam list text',1)
    if (i<3) assert.match(text,/暂停/)
    else {
      if (i===3) {
        assert.match(text,/先在本群核验路由/)
        assert.doesNotMatch(text,/Foo|76561197972611406/)
        assert.equal((await next.rows('target'))[0].verified,false)
        // Re-verify the channel from an admin session without enabling delivery.
        assert.match(await next.call('steam off'),/关闭/)
      }
      assert.match(await next.call('steam list text',1),/76561197972611406/)
      assert.doesNotMatch(await next.call('steam list text',1),/Foo/)
      assert.equal((await next.rows('target'))[0].monitor,false)
    }
    assert.equal((await next.rows('watch')).length,1)
    assert.equal((await next.rows('target'))[0].verified,i>=3)
    assert.equal((await next.rows('binding'))[0].verified,false)
  } finally {await next.close()}
}
console.log('SQLite snapshot -> empty DB -> stage twice, paused restart, activate, restart OK, elapsed ms', Math.ceil(performance.now()-started))
