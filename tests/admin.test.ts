import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { allCommands, Commands } from '../packages/runtime/src/commands'
import { operations, revision } from '../packages/runtime/src/admin'
import { report } from '../packages/runtime/src/statistics'
import { qqDefaults, validateQQ } from '../packages/runtime/src/qq'
import { actor, principal, fixture, group, sid } from './admin-fixture'

test('P8 all 37 mapped operations check host user, level, instance and lifecycle, all 40 commands registered', async () => {
  const doc = await readFile('docs/compatibility.md', 'utf8')
  const required = [...doc.matchAll(/\| `(ssm\.\w+)` \|/g)].map(m=>m[1])
  assert.equal(required.length, 37)
  assert.deepEqual([...operations].sort(), required.sort())
  assert.equal(new Set(allCommands).size, 40)
  const { admin, monitor } = await fixture()
  for (const op of [...operations, 'ssm.qq_menu']) {
    for (const patch of [{ authority: 1 }, { authority: NaN }, { user: '' }, { instance: 'elsewhere' }])
      await assert.rejects(admin.handle({ ...principal, ...patch }, op, { authority: 5, instance: 'trial' }), /权限/)
  }
  await assert.rejects(admin.handle(principal, 'ssm.settings_get', { instance: 'no' }))
  await monitor.stop()
  await assert.rejects(admin.handle(principal, 'ssm.groups_list'))
})

test('H4 exact sessions override only their own player, day and AppID and keep fractional minutes',async()=>{
  const {repo,now}=await fixture()
  const other='76561197972611407'
  await repo.write(s=>{
    s.watch[other]={primary:group,version:'second',next:0}
    const row={sid,group,gameId:'42',title:'Same',date:'2026-12-13',minutes:1.25,start:now()-86400000,end:now()-86400000+75000}
    s.history.a=row
    s.history.b={...row,title:'Renamed',minutes:2.5,start:row.start+100000,end:row.start+250000}
    s.history.zero={...row,gameId:'43',minutes:0}
    s.daily.duplicate={...row,minutes:99}
    s.daily.otherGame={...row,gameId:'43',minutes:4}
    s.daily.otherPlayer={...row,sid:other,minutes:5}
    s.daily.otherDay={...row,date:'2026-12-14',minutes:6}
  })
  const get=(op:string,filter={})=>report(repo.read(),op,{days:2,group,...filter},'Asia/Shanghai',now()) as any
  const team=get('heatmap_data'), personal=get('heatmap_player',{sid})
  assert.deepEqual(team.daily.map((x:any)=>x.minutes),[12.75,6])
  assert.deepEqual(personal.daily.map((x:any)=>x.minutes),[7.75,6])
  assert.deepEqual(team.daily[0].contributors,[{sid,minutes:7.75},{sid:other,minutes:5}])
  assert.equal(personal.players[0].minutes,13.75)
  assert.deepEqual(personal.games.map((g:any)=>[g.appid,g.minutes]),[['42',9.75],['43',4]])
  assert.equal(get('dashboard_stats').minutes,114)
})

test('P8 dashboard, clipping, heatmap exact preferred per player/day/game, 10 minute dedup and zeros', async () => {
  const { repo, now } = await fixture()
  const start = Date.parse('2026-12-13T23:55:00+08:00')
  await repo.write(s => {
    const row = { sid, group, gameId: '42', title: 'Sample', date: '2026-12-13', minutes: 12, start, end: start + 720000 }
    s.history.a = row
    s.history.b = { ...row, minutes: 2, end: start + 120000 }
    s.daily.a = { ...row, minutes: 99 }
    s.daily.b = { ...row, date: '2026-12-14', minutes: 28 }
    s.playing[sid] = { sid, groupId: group, gameId: '42', title: 'Live', state: 'playing', startedAt: start + 4*3600000 }
  })
  const get = (op: string, days = 2) => report(repo.read(), op, { days, group }, 'Asia/Shanghai', now()) as any
  assert.equal(get('dashboard_stats').minutes, 127)
  assert.deepEqual(get('heatmap_data').daily.map((x: any) => x.minutes), [14, 28])
  const buckets = get('heatmap_activity').buckets
  assert.equal(buckets.length, 144)
  assert.equal(buckets[143].peak, 1)
  assert.equal(buckets[0].average, .5)
  assert.equal(buckets[42].peak, 0)
  const gantt = get('gantt_data', 1)
  assert.equal(gantt.total, 1)
  assert.equal(gantt.rows[0].active, true)
  assert.equal(gantt.rows[0].start, Date.parse('2026-12-14T04:00:00+08:00'))
  assert.throws(() => get('gantt_data', 32))
})

test('P8 actions perform real CRUD, validate batch entries and avoid secret exposure and stale writes', async () => {
  const { admin, repo, monitor } = await fixture()
  const used = new Set<string>()
  async function call(op: string, p: Record<string, unknown> = {}, fail = false): Promise<any> {
    used.add('ssm.' + op)
    const answer = await admin.handle(principal, 'ssm.' + op, { version: revision(repo.read()), ...p })
    assert.equal('error' in answer, fail, JSON.stringify(answer).slice(0,200))
    assert.doesNotMatch(JSON.stringify(answer), /fake-secret|testing-only/)
    return 'result' in answer ? answer.result : answer.error
  }
  for (const op of ['dashboard_stats','dashboard_rank_image','gantt_data','heatmap_data','heatmap_activity',
    'heatmap_player','groups_list','groups_names','group_players','push_settings','players_search','player_info',
    'player_avatar','game_cover','settings_get','permissions_list','test_steam','test_cover','test_steamid']) await call(op,{ group,sid,appid:'42' })
  await call('test_steam',{},true)
  await call('permissions_update',{},true)
  const version = revision(repo.read())
  await call('settings_update',{patch:{image_render_style:'经典'}})
  assert.equal(monitor.settings().image_render_style,'classic')
  await call('settings_update',{version,patch:{image_render_style:'glass'}},true)
  await call('settings_update',{patch:{image_render_style:'glass',steam_api_key:'invalid'}},true)
  assert.equal(monitor.settings().image_render_style,'classic')
  await call('settings_update',{patch:{image_render_style:null}})
  assert.equal(monitor.settings().image_render_style,'glass')
  await call('groups_add_group',{ platform:'qq',selfId:'bot',channelId:'second' })
  const other = Object.keys(repo.read().target).find(x=>x!==group)!
  assert.equal(repo.read().target[other].verified,false)
  await call('push_update',{group:other,monitor:true},true)
  await call('push_update',{group,rank:true})
  await call('push_rank_scope',{globalRank:true})
  await call('push_group_add',{group:other,sid})
  await call('push_group_remove',{group:other,sid})
  const id='76561197972611408'
  await call('groups_add',{group:other,sid:id})
  await call('groups_delete',{group:other,sid:id})
  const rows = await call('groups_import_batch',{group:other,ids:[id,'bad',id]})
  assert.equal(rows.filter((x:any)=>x.error).length,2)
  const b = {platform:'qq', selfId:'bot',user:'alice', nickname:'abc',sid}
  await call('bindings_add',b)
  await call('bindings_update',{...b,nickname:'updated'})
  assert.equal((await call('bindings_list')).rows[0].verified,false)
  await call('bindings_delete',b)
  await call('bindings_add',{type:'remark',sid,nickname:'另一个名字'})
  await call('bindings_delete',{type:'remark',sid})
  const { confirm } = await call('groups_delete_group',{group:other})
  assert.ok(repo.read().target[other])
  await call('groups_delete_group',{group:other,confirm})
  assert.equal(repo.read().target[other],undefined)
  await call('qq_official_settings_get')
  await call('qq_official_settings_update',{patch:{qq_official_secret:'********'}})
  await call('qq_official_settings_reset')
  assert.deepEqual([...used].sort(),[...operations].sort())
})

test('P8 official QQ ownership, version, target changes, response loss, deletion identity and TTL', async () => {
  const requests: string[] = []
  let fail = false, version = 4
  const { repo, qq, monitor, advance } = await fixture(async (input,init) => {
    const url = String(input)
    if (url.startsWith('https://bots.qq.com/')) return Response.json({access_token:'fake-token'})
    assert.ok(url.startsWith('https://api.sgroup.qq.com/v2/panels'))
    const method = init!.method!
    requests.push(method)
    if (fail) throw Error('mock failure')
    if (method==='POST') return Response.json({panel_id:'managed_1'})
    if (method==='GET') return Response.json({panel_id:'managed_1',scope:'group',panel:{version,items:[]}})
    if (method==='PUT' && !url.endsWith('/target')) assert.equal(JSON.parse(String(init!.body)).panel.version,version)
    return new Response(null,{status:204})
  })
  const c = new Commands(monitor)
  assert.match(await c.execute(actor,'qq菜单状态'),/未启用/)
  const patch = {qq_official_enabled:true,qq_menu_enabled:true,qq_menu_group_openids:['Abcd_123']}
  for (const invalid of [{qq_menu_panel_id:'manual'},{qq_menu_group_openids:['12345678']},{qq_menu_scope:'guild'},
    {qq_official_callback_url:'http://localhost'}, {qq_menu_commands:Array(21).fill({command:'/test',description:'x'})}])
    assert.throws(()=>validateQQ(invalid,qqDefaults('0012345')))
  await repo.write(s=>qq.save(s,patch))
  assert.match(await c.execute({...actor,platform:'onebot'},'qq菜单同步'),/不支持/)
  assert.equal(requests.length,0)
  assert.match(await c.execute(actor,'qq菜单同步'),/创建/)
  await assert.rejects(repo.write(s=>qq.save(s,{qq_menu_scope:'c2c'})))
  await repo.write(s=>qq.save(s,{qq_menu_group_openids:['Abcd_123','BB_Test_2']}))
  await qq.command(actor,'同步')
  assert.deepEqual(requests,['POST','GET','PUT','PUT'])
  assert.match(await c.execute(actor,'qq菜单状态'),/正常/)
  const code = (await qq.command(actor,'删除')).slice(-8)
  assert.doesNotMatch(await qq.command({...actor,userId:'other'},'删除',code),/已删除/)
  version++
  assert.doesNotMatch(await qq.command(actor,'删除',code),/已删除/)
  const fresh = (await qq.command(actor,'删除')).slice(-8)
  advance(61000)
  const next = await qq.command(actor,'删除',fresh)
  assert.equal(requests.includes('DELETE'),false)
  await qq.command(actor,'删除',next.slice(-8))
  assert.equal(repo.read().settings.panel,undefined)
  fail = true
  await assert.rejects(qq.command(actor,'同步'))
  await assert.rejects(qq.command(actor,'同步'),/未确认/)
  assert.equal(requests.filter(x=>x==='POST').length,2)
})

test('P8 original 63 config keys have labels, defaults, ownership and rejected invalid inputs', async () => {
  const { configure, defaults, setting } = await import('../packages/core/src/config')
  const { descriptions } = await import('../packages/runtime/src/schema')
  const doc = await readFile('docs/compatibility.md','utf8')
  const keys = [...doc.matchAll(/^\| `([a-z_]+)` \| [^|]+\| (?:bool|string|int|list) \|/gm)].map(m=>m[1])
  assert.equal(keys.length,63)
  const cfg = configure()
  const qq = qqDefaults('')
  for (const key of keys) {
    assert.doesNotMatch(descriptions(key),/undefined/)
    assert.ok(Object.hasOwn(cfg,key) || Object.hasOwn(qq,key) || key==='qq_menu_panel_id',key)
    if (Object.hasOwn(defaults,key)) {
      const value = defaults[key as keyof typeof defaults]
      assert.deepEqual(setting(key,value),{[key]:value})
      assert.throws(()=>setting(key, 'invalid/$$'), key)
    } else {
      assert.throws(()=>setting(key,'forbidden'))
      if (Object.hasOwn(qq,key)) assert.throws(()=>validateQQ({[key]:123},qq), key)
    }
  }
  assert.throws(()=>configure({steam_api_base:'http://invalid.local'}))
  assert.throws(()=>configure({font_download_timeout_sec:0}))
  assert.throws(()=>configure({enable_proxy:true,proxy_url:'file:///tmp'}))
  const q = validateQQ({qq_official_callback_url:'https://example.invalid/qq',qq_menu_commands:[qq.qq_menu_commands[0],qq.qq_menu_commands[0]]},qq)
  assert.equal(validateQQ({qq_official_callback_url:'********'},q).qq_official_callback_url,q.qq_official_callback_url)
  assert.equal(q.qq_menu_commands.length,1)
})
test('P8 concurrent editors, journal write failure and admin cache invalidation', async () => {
  const { repo, admin, monitor } = await fixture()
  const version=revision(repo.read())
  const answer=await Promise.all([true,false].map(value=>admin.handle(principal,'ssm.settings_update',{version,patch:{notify_send_text:value}})))
  assert.equal(answer.filter(r=>'error' in r).length,1)
  const before=await admin.handle(principal,'ssm.dashboard_stats')
  await repo.write(s=>{delete s.watch[sid]})
  const after=await admin.handle(principal,'ssm.dashboard_stats')
  assert.notDeepEqual(before.result,after.result)
  const db = (repo as unknown as {db:{create:()=>Promise<never>}}).db
  db.create=async()=>{throw Error('simulated database fault')}
  await assert.rejects(admin.handle(principal,'ssm.settings_update',{version:after.version,patch:{image_render_style:'classic'}}))
  assert.equal(monitor.settings().image_render_style,'glass')
})

test('dashboard and rank images use the selected reporting day, group scope, top nine and remainder',async ()=>{
  const {repo,monitor,admin}=await fixture()
  const zone='Asia/Shanghai'
  const now=Date.parse('2026-12-15T03:59:00+08:00')
  monitor.deps.now=()=>now
  const other='76561197972611407'
  await repo.write(s=>{
    s.watch[other]={primary:'other',version:'other',next:0}
    s.binding[JSON.stringify(['qq','bot','0001'])]={sid,nickname:'Bound'}
    for(let i=0;i<11;i++)s.daily['d'+i]={sid,date:'2026-12-13',gameId:String(i+1),title:'G'+i,minutes:i+1}
    s.daily.today={sid,date:'2026-12-14',gameId:'2',title:'Today',minutes:30}
    s.daily.other={...s.daily.today,sid:other,minutes:99}
  })
  const stats=(days:number,offset:number)=>report(repo.read(),'dashboard_stats',{group,days,offset},zone,now) as any
  const yesterday=stats(1,-1)
  assert.deepEqual(yesterday.dates,['2026-12-13'])
  assert.equal(yesterday.minutes,66)
  assert.equal(yesterday.ranked,1)
  assert.equal(yesterday.bindings,1)
  assert.equal(yesterday.topGames.length,10)
  assert.equal(yesterday.topGames.at(-1).minutes,3)
  assert.equal(stats(1,0).minutes,30)
  assert.equal(stats(7,0).minutes,96)
  assert.equal(stats(30,0).dates[0],'2026-11-15')
  const heat=report(repo.read(),'heatmap_data',{group,days:7},zone,now) as any
  assert.equal(heat.players[0].minutes,96)
  assert.deepEqual(heat.daily.at(-2).contributors,[{sid,minutes:66}])
  const cards:any[]=[]
  monitor.deps.media!.draw=async card=>{ cards.push(card);return 'test' }
  for(const [days,offset] of [[1,-1],[1,0],[7,0],[30,0]])await admin.handle(principal,'ssm.dashboard_rank_image',{days,offset,group})
  assert.deepEqual(cards.map(c=>[c.title,c.day,c.players[0].minutes]),[
    ['昨天','2026-12-13',66],['今天','2026-12-14',30],['最近7天','2026-12-14',96],['最近30天','2026-12-14',96]])
})
