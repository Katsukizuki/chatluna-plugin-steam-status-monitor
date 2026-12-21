import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import assert from 'node:assert/strict'
import { commandSpecs } from '../packages/runtime/src/host'
import { configure } from '../packages/core/src/config'
import { qqDefaults } from '../packages/runtime/src/qq'
import { operations } from '../packages/runtime/src/admin'

const root = process.argv[2]
if (!root) throw Error('Specify a local AstrBot 4.15.0 source directory')
const read = (file: string) => readFile(join(root, file), 'utf8').then(s => s.replace(/^\uFEFF/, ''))
const plugin = await read('src/plugin/steam_status_monitor.py')
const api = await read('src/presentation/web/admin_api.py')
const schema: Record<string, { default?: unknown }> = JSON.parse(await read('_conf_schema.json'))
const registered = new Map(commandSpecs.map(spec => [spec.path.toLowerCase(), spec]))
const commands = [...plugin.matchAll(/@filter\.permission_type\(filter\.PermissionType\.(MEMBER|ADMIN)\)\s+@filter\.command\(([^)]+)\)/gs)]
let aliases = 0
const normalize = (name: string) => name.replace(/^steam /, 'steam.').toLowerCase()
for (const [, level, definition] of commands) {
  const names = [...definition.matchAll(/"([^"]+)"/g)].map(m => normalize(m[1]))
  const primary = registered.get(names[0])
  assert.equal(primary?.authority, level === 'ADMIN' ? 3 : 1, names[0])
  for (const alias of names.slice(1)) {
    assert.equal(registered.get(alias)?.name, primary?.name, alias)
    assert.equal(registered.get(alias)?.authority, primary?.authority, alias)
    aliases++
  }
}
assert.equal(commands.length, 40)
assert.equal(commands.filter(m => m[1] === 'MEMBER').length, 11)
assert.equal(aliases, 5)
const routes = [...api.matchAll(/r\("(?:GET|POST)", "[^"]+", self\._api_(\w+)\)/g)].map(m => 'ssm.'+m[1])
assert.equal(routes.length, 37)
assert.deepEqual(routes.sort(), [...operations].sort())
const config: Record<string, unknown> = { ...configure(), ...qqDefaults(''), qq_menu_panel_id: '' }
assert.equal(Object.keys(schema).length, 63)
const changed = []
for (const [key, item] of Object.entries(schema)) {
  assert.ok(Object.hasOwn(config, key), key)
  if (Object.hasOwn(item, 'default') && !isDeepStrictEqual(config[key], item.default)) changed.push(key)
}
assert.deepEqual(changed.sort(), ['font_download_enabled', 'itad_api_base', 'sgdb_api_base', 'steam_api_base', 'steam_store_base'])
console.log('原版命令与权限', commands.length, '别名', aliases, '配置键', Object.keys(schema).length, '后台操作', routes.length)
console.log('原版显式默认值与运行配置差异', changed)
console.log('仅核对注册、字段及默认值。行为、绘图及实机权限需要独立验证。')
