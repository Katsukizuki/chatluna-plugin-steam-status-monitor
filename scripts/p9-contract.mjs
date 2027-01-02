import assert from 'node:assert/strict'
import { copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'

export async function prepareFonts(invoke, instance) {
  if (!process.env.SSM_HARMONY_ZIP) return process.env.SSM_WASM_ONLY !== '1'
  const root = join('data', 'steam-status-monitor', instance, 'fonts')
  await mkdir(root, { recursive: true })
  await copyFile(process.env.SSM_HARMONY_ZIP, join(root, 'HarmonyOS-Sans.zip'))
  assert.match(await invoke('steam fonts import'), /已启用 HarmonyOS Sans SC/)
  assert.match(await invoke('steam fonts'), /已校验/)
  return true
}

export async function checkOpeningImage(invoke) {
  const reply = await invoke('steam test_game_start_render 12345678 413150 glass')
  const data = String(reply).match(/(?:base64,|base64:\/\/)(iVBOR[A-Za-z0-9+/=]+)/)?.[1]
  assert.ok(data, 'Expected a local PNG from the installed opening preview')
  const png = Buffer.from(data, 'base64')
  const size = [png.readUInt32BE(16), png.readUInt32BE(20)]
  assert.deepEqual(size, [512,192])
  console.log('Opening PNG 512x192 OK')
}

// Run in an isolated fixture with one monitored player, no API key and no real network.
const member = [
  ['help', /Steam 状态监控/], ['config', /图片主题/], ['list text', /Foo/], ['rank week', /暂无|排行/],
  ['mygames', /绑定|暂不可用|未配置/], ['game', /用法/], ['price', /请输入/], ['px', /请输入/],
  ['openbox 12345678', /未配置/], ['steamwho', /绑定/], ['在干嘛', /绑定/],
]
const admin = [
  ['addid 12345678', /已订阅/], ['delid 110123', /未订阅/], ['on', /未配置/], ['off', /关闭/],
  ['push_group 12345678', /已订阅/], ['delpush_group 12345678', /主监控/],
  ['alllist text', /Foo/], ['allrank 7', /暂无|排行/], ['rank_on test', /预览/],
  ['achievement_on', /开启/], ['achievement_off', /关闭/], ['achievement_blacklist list text', /成就黑名单/],
  ['syncgames', /未配置/], ['set image_render_style glass', /已更新/], ['bl list', /全部游戏/],
  ['style', /glass/], ['fonts', /受管字体/], ['steam清除缓存', /项图片缓存/],
  ['qq菜单状态', /未启用/], ['qq菜单同步', /未启用/], ['qq菜单删除', /未启用/],
  ['test_presence_render 12345678 offline 120', /img|image|下线/],
  ['test_game_start_render 12345678 42 经典', /img|image|开始游玩/],
  ['test_game_end_render 12345678 42 60 12:00 提示 极光', /img|image|结束游玩/],
  ['test_achievement_render 12345678 42 3 glass', /img|image|成就/],
  ['test_owned_render 12345678 42 plain classic', /img|image|新入库/],
  ['rs', /60 秒/], ['clear_allids', /60 秒/], ['clear_groupids test-channel', /60 秒/],
]
const aliases = [['BL list', /全部游戏/], ...['achievement_bl','achbl','ABL','abl'].map(a => [a+' list text', /成就黑名单/])]
export async function checkCommands(invoke) {
  assert.equal(new Set([...member,...admin].map(([entry])=>entry.split(' ')[0])).size, 40)
  for (const [level,cases] of [[1,member],[3,admin],[3,aliases]]) {
    for (const [entry,pattern] of cases) {
      const line = /^(?:steamwho|在干嘛|steam清除缓存)$/.test(entry) ? entry : 'steam ' + entry
      const low = await invoke(line, level===3 ? 1 : 0)
      assert.ok(!low || /权限|管理员|没有访问|拒绝/.test(low),'unauthorized: '+entry+' '+String(low).slice(0,55))
      const result = await invoke(line,level)
      assert.ok(pattern.test(result),'command: '+entry+' '+String(result).slice(0,65))
    }
  }
  console.log('H03 PASS 11 member + 29 admin + 5 aliases, allowed and denied')
}
