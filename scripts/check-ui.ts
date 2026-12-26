import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { build } from 'esbuild'
import { mkdirSync, existsSync } from 'node:fs'
import { fixture, principal, group, sid } from '../tests/admin-fixture'
import manifest from '../packages/chatluna/package.json' with { type: 'json' }
mkdirSync('.temp/previews', { recursive: true })
const { admin, repo, now, advance, monitor } = await fixture(undefined, 'packages/chatluna/lib')
let sends=0
monitor.deps.messenger.send=async()=>{ sends++; return 'sent' }
await repo.write(s => {
  for (let i = 0; i < 8; i++) {
    const sid = (76561197972611406n + BigInt(i)).toString()
    const name = ['样例甲','月见','流星','秋野','墨水','青鸟','白夜','小鹿'][i]
    s.watch[sid] = { primary: group, version: 'demo', next: 0, snapshot: { steamid:sid, name, personastate:i < 5 ? 1 : 0,
      ...(i<2?{gameid:'1',gameextrainfo:'潮汐观测站'}:{}) } }
    for (let j = 0; j < 7; j++) {
      const date = '2026-12-' + String(8 + j).padStart(2,'0')
      const start = Date.parse(date + 'T11:00:00+08:00') + ((i * 37 + 43 * j) % 460) * 60000
      const gameId = String(1 + (i + j) % 4), title=['潮汐观测站','山谷速递','夜色旅人','A Quiet Garden'][Number(gameId)-1]
      const minutes = Math.round([32,61,26,82,66,100,62][j]*(1-i*.1))
      s.history[sid+date] = { sid, group, date, title, gameId, start, end:start+minutes*60000, minutes }
      s.daily[sid+date] = { sid,date,gameId,title,minutes }
      if (i < 2) s.playing[sid] = { sid, groupId:group, gameId,title,startedAt:now()-2700000,state:'playing' }
    }
  }
})
const path = process.env.CHROME_PATH || ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium'].find(existsSync)
const browser = await chromium.launch({ executablePath:path,headless:true,args:['--disable-background-networking'] })
try {
  const page = await browser.newPage({ viewport:{width:1160,height:910} })
  page.setDefaultTimeout(4500)
  const errors: string[] = []
  page.on('pageerror',e=>errors.push(e.message))
  page.on('dialog',dialog=>dialog.accept())
  const origin = 'https://console.invalid/steam-monitor'
  await page.route('**/*',route=>route.request().url().startsWith(origin)
    ? route.fulfill({contentType:'text/html',body:'<style>body{margin:0}</style><div id="app"></div>'}) : route.abort())
  let ids = ['lab_private'], failure = '', unavailable = false
  const calls: string[] = []
  const alt = await fixture(undefined,'packages/chatluna/lib')
  await page.exposeFunction('directory', () => {
    if (failure) throw Error(failure)
    return { version:manifest.version, instances:ids }
  })
  await page.exposeFunction('localCall', (instance:string,op:string,data:object) => {
    if (instance==='managed_demo' && op==='health') return { result:{
      manageGroups:true, targets:1, confirmed:0, pending:0, uncertain:0, online:true, active:true, monitor:true,
    } }
    calls.push(instance)
    if (unavailable) throw Error('no such action: ssm.admin.' + instance)
    if (instance==='second') return alt.admin.handle(principal,op,data)
    assert.ok(instance==='lab_private' || instance==='default' || instance==='managed_demo' || instance==='a'.repeat(48))
    return admin.handle(principal,op,data)
  })
  await page.goto(origin)
  // Exercise the shipped ESM adapters with React and Vue. Only the host RPC and
  // route registry are replaced. No browser access to a live host or its data.
  async function open(host: 'chatluna' | 'koishi' | 'live') {
    const v2 = host !== 'koishi'
    const contents = v2 ? `
      import apply from '${host==='live'?'./client/live.js':'./packages/chatluna/dist/client.js'}'
      import {createElement} from 'react'
      import {createRoot} from 'react-dom/client'
      apply({slots:{async route(opts) {
        if(opts.path !== '/steam-monitor') throw Error('route')
        const root=createRoot(document.querySelector('#app'))
        root.render(createElement(await opts.page()))
        window.cleanup=()=>root.unmount()
      }}})
    ` : `
      import apply from './packages/koishi/dist/index.js'
      import {createApp} from 'vue'
      apply({page(opts) {
        if(opts.authority !== 3 || opts.path !== '/steam-monitor') throw Error('route')
        const app=createApp(opts.component)
        app.mount('#app')
        window.cleanup=()=>app.unmount()
      }})
    `
    const code=await build({ stdin:{contents,resolveDir:process.cwd()},bundle:true,format:'iife',write:false,loader:{'.css':'text'},
      define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'browser-test',setup(builder){
        builder.onResolve({filter:/^@(chatluna\/ui-client\/client|koishijs\/client)$/},args=>({path:args.path,namespace:'rpc'}))
        builder.onLoad({filter:/.*/,namespace:'rpc'},()=>({ contents:`
          export const callAction=(endpoint, {op,data})=>endpoint==='ssm.instances'?window.directory():window.localCall(endpoint==='ssm.live.admin'?'managed_demo':endpoint.split('ssm.admin.')[1],op,data)
          export const send=(endpoint,op,data)=>window.localCall(endpoint.split('ssm/admin/')[1],op,data)
        ` }))
      }}] })
    await page.addScriptTag({content:code.outputFiles[0].text})
  }
  await open('chatluna')
  const button = (name:string)=>page.getByRole('button',{name,exact:true})
  async function checkRegressions(player:string) {
    await button('权限与诊断').click()
    advance(5000)
    await button('测试 Steam 连接').click()
    await page.locator('#notice').getByText(/部分检测失败/).waitFor()
    assert.doesNotMatch(await page.locator('#notice').innerText(),/连接正常/)
    await page.locator('#preview .item').filter({hasText:'Steam 玩家接口'}).getByText('正常',{exact:true}).waitFor()
    const key=monitor.deps.config.steam_api_key
    monitor.deps.config.steam_api_key=''
    try {
      await button('检查玩家').click()
      await page.locator('#notice').getByText(/Steam API Key 未配置/).waitFor()
    } finally {monitor.deps.config.steam_api_key=key}
    await button('推送').click()
    const draw=monitor.deps.media!.draw
    monitor.deps.media!.draw=async()=>{ throw Error('renderer unavailable') }
    try {
      await button('预览昨日榜').click()
      await page.locator('#notice').getByText(/图片生成失败/).waitFor()
      assert.match(await page.locator('#notice').innerText(),/1\. 样例甲 · 100 分钟/)
      assert.equal(await page.locator('#preview img').count(),0)
      assert.equal(sends,0)
      assert.deepEqual(repo.read().delivery,{})
    } finally {monitor.deps.media!.draw=draw}

    await button('群与玩家').click()
    await page.locator('[data-action="choose-group"][data-i="0"]').click()
    await button('添加玩家').click()
    await page.locator('textarea[name="ids"]').fill(player)
    await page.locator('input[name="account"]').fill('-')
    await page.locator('input[name="alias"]').fill('仅有备注')
    await page.locator('#player-form button').click()
    await page.locator('#notice').getByText(/第 1 项 · 主监控/).waitFor()
    assert.equal(repo.read().remark[player],'仅有备注')
    assert.deepEqual(repo.read().binding,{})

    await repo.write(s=>{
      const parts:[string,string,number][]=[['12','Example',10],['13','Example',20],['12','Renamed',35]]
      for(const [i,[gameId,title,minutes]] of parts.entries()) {
        const start=now()-(180-i*50)*60000
        s.history['sample'+i]={sid,group,gameId,title,minutes,date:'2026-12-14',start,end:start+minutes*60000}
      }
    })
    await button('甘特图').click()
    const filters=page.locator('[data-action="game-filter"]')
    const twelve=filters.filter({hasText:'Renamed · AppID 12 · 45 分钟'})
    const thirteen=filters.filter({hasText:'Example · AppID 13 · 20 分钟'})
    await twelve.click()
    await page.getByText(/2 段会话 · 合计 45 分钟/).waitFor()
    assert.equal(await page.locator('.intervals i').count(),2)
    assert.equal(await page.locator('#content .item').filter({hasText:'AppID 12'}).count(),2)
    assert.equal(await page.locator('#content .item').filter({hasText:'AppID 13'}).count(),0)
    await thirteen.click()
    await page.getByText(/3 段会话 · 合计 1.1 小时/).waitFor()
    await page.getByLabel('筛选游戏').selectOption('13')
    await page.getByText(/1 段会话 · 合计 20 分钟/).waitFor()
    assert.equal(await page.locator('.intervals i').count(),1)
    await button('重置筛选').click()
    assert.equal(await page.locator('[data-action="game-filter"][aria-pressed="true"]').count(),0)

    // Imported data may contain exact sessions for only one of two games.
    await repo.write(s=>{
      const date='2026-12-07', start=Date.parse(date+'T12:00:00+08:00')
      const row={sid,date,gameId:'570',title:'会话游戏',minutes:10}
      s.history.mixed={...row,group,start,end:start+600000}
      s.daily.mixed=row
      s.daily.ledgerOnly={...row,gameId:'730',title:'仅日账游戏',minutes:20}
    })
    await button('热力图').click()
    const mixedDate=page.locator('.calendar button[title="2026-12-07 · 30 分钟"]')
    await mixedDate.click()
    const dayPanel=page.locator('#content section').filter({has:page.getByRole('heading',{name:'2026-12-07'})})
    const checkGames=async()=>{
      await dayPanel.locator('.item').filter({hasText:'会话游戏'}).getByText('10 分钟',{exact:true}).waitFor()
      await dayPanel.locator('.item').filter({hasText:'仅日账游戏'}).getByText('20 分钟',{exact:true}).waitFor()
    }
    await checkGames()
    await dayPanel.locator('.contributor').first().click()
    await button('返回全部玩家').waitFor()
    await mixedDate.click()
    await checkGames()
  }
  await page.getByText('游玩概览').waitFor()
  const picker = page.locator('#instance')
  const current = async (id:string) => {
    await page.getByText('游玩概览').waitFor()
    assert.equal(await picker.inputValue(),id)
    assert.match(await page.locator('#instance-info').innerText(),new RegExp('当前实例 '+id+'$'))
  }
  await current('lab_private')
  assert.equal(await picker.isDisabled(),true)
  assert.ok(!calls.includes('default'))
  assert.ok((await page.locator('#instance-info').innerText()).includes(manifest.version))
  await page.getByRole('img',{name:'一周游戏时长排行榜'}).waitFor()
  await page.screenshot({path:'.temp/previews/console.png'})
  for(const [name,date] of [['今天','2026-12-14'],['昨天','2026-12-13'],['一个月','2026-11-15'],['一周','2026-12-08']]){
    await button(name).click()
    await page.getByRole('img',{name:name+'游戏时长排行榜'}).waitFor()
    assert.ok((await page.locator('#content p').first().innerText()).startsWith(date))
    assert.ok(await page.locator('.donut').isVisible())
  }
  await button('生成榜单图片').click()
  await page.locator('#preview img').waitFor()
  await button('甘特图').click()
  await page.locator('.intervals').first().waitFor()
  await page.getByLabel('筛选游戏').selectOption({label:'山谷速递'})
  await page.screenshot({path:'.temp/previews/gantt.png'})
  assert.ok(!await page.locator('#content .item').filter({hasText:'潮汐观测站'}).count())
  await button('热力图').click()
  await page.locator('.calendar button').last().click()
  await page.locator('.contributor').first().click()
  await button('返回全部玩家').waitFor()
  await page.getByText('游戏占比',{exact:true}).waitFor()
  await page.locator('.donut').waitFor()
  await page.getByLabel('热力图区间').selectOption('366')
  await page.locator('.calendar button').nth(365).waitFor()
  await page.getByText(/最近 90 天，按自然日计算/).waitFor()
  await page.getByLabel('热力图区间').selectOption('30')
  await page.getByText(/最近 30 天，按自然日计算/).waitFor()
  await button('返回全部玩家').click()
  await page.getByText('活跃热力图').waitFor()
  await page.screenshot({path:'.temp/previews/heatmap.png'})
  await button('群与玩家').click()
  await page.locator('select[name="group"]').selectOption(group)
  await page.getByText('群路由键').waitFor()
  assert.equal(await page.locator('code').filter({hasText:group}).count(),1)
  await button('详情').first().click()
  await button('查看贡献日历').waitFor()
  await button('批量导入').click()
  await page.locator('textarea[name="ids"]').fill('76561197972611432,invalid')
  await button('确认导入').click()
  await page.locator('#notice').getByText(/第 2 项/).waitFor()
  assert.equal(Object.keys(repo.read().watch).length,9)
  await button('身份绑定').click()
  await page.getByText('平台身份与备注').waitFor()
  for (const [key,value] of Object.entries({platform:'qq',selfId:'bot',user:'demo.42',sid,nickname:'样例甲'}))
    await page.locator('input[name="'+key+'"]').fill(value)
  await button('添加绑定').click()
  const binding = page.locator('.item').filter({hasText:'demo.42'})
  await binding.getByText('已绑定', {exact:true}).waitFor()
  await binding.locator('button[data-action="delbind"]').click()
  await binding.waitFor({state:'detached'})
  await button('推送').click()
  await page.locator('input[name="rank_push_hour"]').fill('9')
  await button('保存时间').click()
  await page.locator('#notice').getByText('设置已保存。').waitFor()
  assert.equal(monitor.settings().rank_push_hour,9)
  await button('每日排行已关').click()
  await button('每日排行已开').waitFor()
  assert.equal(repo.read().rank_target[group],true)
  monitor.deps.config.deliveryMode = 'live'
  await button('设置').click()
  await page.getByText('按群推送', {exact:true}).waitFor()
  await page.getByText(/按游戏中、在线或离线 12 分钟内/).waitFor()
  await page.getByText(/受管字体.*已禁止下载/).waitFor()
  await page.screenshot({path:'.temp/previews/deployment.png'})
  await page.locator('[name="image_render_style"]').selectOption('classic')
  await button('保存修改').click()
  await page.locator('[data-action="reset"]').first().waitFor()
  assert.equal(monitor.settings().image_render_style,'classic')
  await page.locator('.item').filter({hasText:'image_render_style'}).getByText('恢复').click()
  await page.locator('#notice').getByText(/设置已保存/).waitFor()
  assert.equal(monitor.settings().image_render_style,'glass')
  await button('QQ 面板').click()
  await button('保存配置').click()
  await page.locator('#notice').getByText('已保存。').waitFor()
  await page.setViewportSize({width:390,height:844})
  await page.screenshot({path:'.temp/previews/qq-mobile.png',fullPage:true})
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390)
  await checkRegressions('76561197972611433')
  const reload = async (query='') => {
    await page.evaluate('window.cleanup()')
    await page.goto(origin+query)
    await open('chatluna')
  }
  const notified = (pattern:RegExp) => page.locator('#notice').getByText(pattern).waitFor()
  ids=['second','lab_private']
  await reload()
  await current('lab_private')
  await button('设置').click()
  await page.locator('[name="retry_times"]').fill('7')
  await picker.selectOption('second')
  await current('second')
  assert.equal(await page.locator('#preview > *').count(),0)
  await button('设置').click()
  await page.locator('[name="retry_times"]').fill('2')
  await button('保存修改').click()
  await notified(/设置已保存/)
  assert.equal(alt.monitor.settings().retry_times,2)
  assert.equal(monitor.settings().retry_times,3)
  await reload()
  await current('second')
  await reload('?instance=lab_private&keep=yes#view')
  await current('lab_private')
  await picker.selectOption('second')
  await current('second')
  assert.equal(page.url(),origin+'?instance=second&keep=yes#view')
  await reload('?instance=missing')
  await notified(/指定的实例不可用/)
  assert.equal(await picker.inputValue(),'')
  assert.equal(await page.locator('#content').innerText(),'')
  assert.ok(!calls.includes('missing'))
  await picker.selectOption('lab_private')
  await current('lab_private')
  ids=['second','a'.repeat(48)]
  await reload()
  await notified(/上次使用的实例已不可用/)
  await page.evaluate(()=>localStorage.clear())
  await reload()
  await notified(/检测到多个实例/)
  await picker.selectOption('a'.repeat(48))
  await current('a'.repeat(48))
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390)
  await page.screenshot({path:'.temp/previews/instances-mobile.png'})
  ids=['second']
  await button('刷新').click()
  await notified(/指定的实例不可用/)
  await picker.selectOption('second')
  await current('second')
  unavailable=true
  await button('设置').click()
  await notified(/实例已停用/)
  assert.doesNotMatch(await page.locator('#notice').innerText(),/ssm\.admin/)
  unavailable=false
  ids=[]
  await button('刷新').click()
  await notified(/没有可用实例/)
  for (const [error,pattern] of [['401',/重新登录/],['403',/3 级管理权限/],['no such action: ssm.instances',/无法获取实例列表/]] as const) {
    failure=error
    await button('刷新').click()
    await notified(pattern)
    assert.equal(await page.locator('#content').innerText(),'')
  }
  failure=''
  ids=['invalid.id']
  await button('刷新').click()
  await notified(/格式异常/)
  ids=['lab_private']
  await button('刷新').click()
  await current('lab_private')
  await notified(/唯一可用实例/)
  await page.addInitScript(()=>Object.defineProperty(window,'localStorage',{get(){throw Error('disabled')}}))
  await reload()
  await current('lab_private')
  assert.ok(!calls.includes('default'))
  console.log('Instance picker OK: non-default, switch, reload, scoped writes, stale selection, URL, errors, mobile and blocked storage')
  await page.evaluate('window.cleanup()')
  monitor.deps.config.deliveryMode = 'pilot'
  monitor.deps.config.pilotTargets = [group]
  await open('koishi')
  await page.getByText('游玩概览').waitFor()
  await button('设置').click()
  await button('保存修改').waitFor()
  await page.getByText('选择 1 个目标，其中 0 个缺失或待核验').waitFor()
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390)
  await checkRegressions('76561197972611434')
  await page.evaluate('window.cleanup()')
  await open('live')
  await page.getByText('常驻监控 · 1 个授权群').waitFor()
  await page.getByText('游玩概览').waitFor()
  await checkRegressions('76561197972611435')
  await page.evaluate('window.cleanup()')
  assert.deepEqual(errors,[])
  console.log('Panel OK: React + Vue + live mixed-source group and personal heatmaps, rank fallback, remarks, AppID filters and diagnostics, desktop and phone, all 9 tabs on React, four ranges, group push settings and pilot status')
} finally { await browser.close() }
