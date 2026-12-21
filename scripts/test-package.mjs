import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempDisposable, writeFile, readFile, copyFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'

const env = { ...process.env, NODE_PATH: '', NODE_OPTIONS: '' }
if (!process.env.npm_execpath) throw Error('Run via npm run test:package')
const hosts = {
  chatluna: ['cordis@4.0.0-rc.15','minato@4.0.1','@minatojs/driver-memory@4.0.0'],
  koishi: ['koishi@4.18.11','@koishijs/plugin-mock@2.6.6','@koishijs/plugin-database-sqlite@4.7.0'],
}
for (const [host, packages] of Object.entries(hosts)) {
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
    execFileSync(process.execPath,[process.env.npm_execpath,'install',
      '--prefer-offline','--no-fund','--no-audit','--no-save',file,...packages],{cwd,env,stdio:'inherit',timeout:160000})
    console.log(host, filename, sha)
    execFileSync(process.execPath,['check.mjs'],{cwd,env,stdio:'inherit',timeout:80000})
  } finally { await tmp.remove() }
}
