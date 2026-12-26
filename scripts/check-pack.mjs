import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempDisposable, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const require = createRequire(import.meta.url)
const output = []
const version = JSON.parse(await readFile('package.json', 'utf8')).version
const record = (name, bytes) => output.push(createHash('sha256').update(bytes).digest('hex') + '  ' + name)

for (const host of ['chatluna', 'koishi']) {
  const pkg = JSON.parse(await readFile('packages/' + host + '/package.json', 'utf8'))
  assert.equal(pkg.version, version)
  const name = pkg.name + '-' + pkg.version + '.tgz'
  const file = resolve('dist', name)
  const files = execFileSync('tar', ['-tf', file], { encoding: 'utf8' }).trim().split(/\r?\n/).sort()
  const assets = ['manifest.json', 'abilities.txt', 'resvg.cjs', 'resvg.wasm', 'NotoSansHans-Regular.otf', 'OFL.txt']
    .map(file => 'lib/assets/' + file)
  assert.deepEqual(files, ['LICENSE', 'NOTICE.md', 'README.md', pkg.main, host === 'chatluna' ? 'dist/client.js' : 'dist/index.js', ...assets, 'package.json'].map(path => 'package/' + path).sort())
  const dir = await mkdtempDisposable(resolve('dist', 'pack-'))
  try {
    execFileSync('tar', ['-xf', file, '-C', dir.path])
    const packed = JSON.parse(await readFile(join(dir.path, 'package/package.json'), 'utf8'))
    assert.deepEqual(packed, pkg)
    assert.ok(packed.dependencies['@resvg/resvg-js'])
    assert.ok(!packed.optionalDependencies?.['@resvg/resvg-js'])
    for (const file of ['NOTICE.md','LICENSE']) assert.deepEqual(await readFile(join(dir.path,'package',file)), await readFile(file))
    assert.equal(packed.version, version)
    assert.deepEqual(await readFile(join(dir.path, 'package/README.md')), await readFile(join('packages', host, 'README.md')))
    const main = join(dir.path, 'package', pkg.main)
    assert.deepEqual(await readFile(main), await readFile(join('packages', host, pkg.main)))
    for (const file of [...assets, host === 'chatluna' ? 'dist/client.js' : 'dist/index.js'])
      assert.deepEqual(await readFile(join(dir.path, 'package', file)), await readFile(join('packages', host, file)))
    const plugin = host === 'chatluna' ? await import(pathToFileURL(main)) : require(main)
    assert.equal(plugin.name, 'steam-status-monitor')
    assert.equal(typeof plugin.apply, 'function')
    assert.equal(typeof plugin.createTrial, 'function')
    assert.equal(typeof plugin.mountLive, 'function')
    assert.ok(plugin.inject.includes('database'))
    record(name, await readFile(file))
    console.log(host, 'package verified')
  } finally { await dir.remove() }
}
await writeFile('dist/SHA256SUMS', output.join('\n') + '\n')
