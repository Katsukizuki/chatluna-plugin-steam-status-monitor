import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdir, mkdtempDisposable, writeFile, readFile, copyFile, rename } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'

const env = { ...process.env, NODE_PATH: '', NODE_OPTIONS: '' }
if (!process.env.npm_execpath) throw Error('Run via npm run test:package')
const hosts = {
  chatluna: ['cordis@4.0.0-rc.16','minato@4.0.1','@minatojs/driver-memory@4.0.0'],
  koishi: ['koishi@4.18.11','@koishijs/plugin-mock@2.6.6','@koishijs/plugin-database-sqlite@4.7.0'],
}
for (const [host, packages] of Object.entries(hosts)) for (const omit of [false, true]) {
  const tmp = await mkdtempDisposable(join(tmpdir(),'ssm-accept-'))
  const cwd = tmp.path
  try {
    const manifest = JSON.parse(await readFile('packages/'+host+'/package.json','utf8'))
    const filename = manifest.name+'-'+manifest.version+'.tgz'
    const file = resolve('dist',filename)
    const sha = createHash('sha256').update(await readFile(file)).digest('hex')
    assert.ok((await readFile('dist/SHA256SUMS','utf8')).split(/\r?\n/).includes(sha+'  '+filename))
    await writeFile(join(cwd,'package.json'),JSON.stringify({name:'ssm-test',private:true,type:'module'}))
    await copyFile('scripts/p12-contract.mjs',join(cwd,'p12-contract.mjs'))
    await copyFile('scripts/p9-contract.mjs',join(cwd,'p9-contract.mjs'))
    await copyFile('scripts/installed-'+host+'.mjs',join(cwd,'check.mjs'))
    execFileSync(process.execPath,[process.env.npm_execpath,'install',omit ? '--omit=optional' : '--include=optional',
      '--prefer-offline','--no-fund','--no-audit','--no-save',file,...packages],{cwd,env,stdio:'inherit',timeout:160000})
    const fromHost = createRequire(join(cwd, 'check.mjs'))
    const fromPlugin = createRequire(fromHost.resolve(manifest.name))
    assert.ok(fromPlugin.resolve('@resvg/resvg-js'))
    if (omit) assert.throws(() => fromPlugin('@resvg/resvg-js'), 'Expected no platform binding')
    // Optional real ZIP stays outside the package. Exercise the no-font fallback as well.
    env.SSM_WASM_ONLY = omit ? '1' : '0'
    console.log(host, filename, sha, omit ? 'WASM without optional bindings' : 'normal install')
    execFileSync(process.execPath,['check.mjs'],{cwd,env,stdio:'inherit',timeout:80000})
    if (omit) {
      // An external plugin directory may have no JS wrapper either.
      const wrapper = join(cwd, 'node_modules', '@resvg', 'resvg-js')
      assert.equal(fromPlugin.resolve('@resvg/resvg-js'), join(wrapper, 'index.js'))
      await rename(wrapper, join(cwd, 'unavailable-renderer'))
      console.log(host, 'WASM without @resvg/resvg-js')
      const isolated = join(cwd, 'no-wrapper')
      await mkdir(isolated)
      execFileSync(process.execPath,[join(cwd, 'check.mjs')],{cwd:isolated,env,stdio:'inherit',timeout:80000})
    }
  } finally { await tmp.remove() }
}
