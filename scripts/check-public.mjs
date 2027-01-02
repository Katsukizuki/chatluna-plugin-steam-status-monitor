import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { posix } from 'node:path'

// Source-only checks. Independently inspect the actual staging area and any
// existing history before publishing. Never print matched credential material.
const files = new Map()
async function walk(dir='') {
  for (const item of await readdir(dir || '.', { withFileTypes:true })) {
    const name = posix.join(dir,item.name)
    if (name === '.git' && item.isFile()) continue // Linked Git worktree metadata
    if (item.isDirectory() && ['.git','node_modules','dist','.temp','.cache','coverage'].includes(item.name)) continue
    if (/^packages\/[^/]+\/lib$/.test(name)) continue
    if (item.isDirectory()) { await walk(name); continue }
    assert.ok(item.isFile() && !item.isSymbolicLink(),'Unexpected entry: '+name)
    assert.ok(/(?:\.(?:md|ts|js|mjs|css|json)|^\.gitignore|(?:^|\/)LICENSE|^assets\/abilities\.txt)$/.test(name),'Unexpected file: '+name)
    const source = await readFile(name,'utf8')
    assert.ok(!source.includes('\0'),'Unexpected binary: '+name)
    assert.ok(!/(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|https?:\/\/[^\s/]+:[^\s/]+@|(?:[A-Z]:\\(?:Users|Projects)\\|\/home\/[^ /]+\/|\/root\/)|\b(?:ssh|scp)\s+[\w.@-]+)/i.test(source),'Review sensitive material: '+name)
    files.set(name,source)
  }
}
await walk()
const root = JSON.parse(files.get('package.json'))
assert.equal(root.private,true)
const lock = JSON.parse(files.get('package-lock.json'))
assert.equal(root.version,lock.version)
assert.equal(lock.packages[''].version,root.version)
for(const id of ['chatluna','koishi']) {
  const dir='packages/'+id
  const pkg=JSON.parse(files.get(dir+'/package.json'))
  assert.equal(pkg.version,root.version)
  assert.equal(lock.packages[dir].version,root.version)
  assert.equal(lock.packages['node_modules/'+pkg.name]?.resolved,dir)
  if (id==='chatluna') {
    assert.equal(pkg.name,'chatluna-plugin-steam-status-monitor')
    const base=pkg.homepage.split('#')[0]+'/blob/main/'
    assert.equal(files.get(dir+'/README.md').replaceAll(base,''),files.get('README.md'),'Sync the npm README with the repository')
    assert.ok(files.get('README.md').includes(pkg.name+'@'+pkg.version))
  }
  assert.equal(pkg.license,'MIT')
  for (const f of ['NOTICE.md','LICENSE']) assert.equal(files.get(dir+'/'+f),files.get(f))
}
let links=0
for(const [name,text] of files) {
  if (!name.endsWith('.md')) continue
  for (const [,href] of text.matchAll(/\]\(([^)]+)\)/g)) {
    if (/^https?:\/\//.test(href)) continue
    const path = decodeURIComponent(href.split(/[?#]/)[0])
    if (!path) continue
    const relative=posix.normalize(posix.join(posix.dirname(name),path))
    assert.ok(!path.startsWith('/') && files.has(relative),'Invalid relative link: '+name+' -> '+relative)
    links++
  }
}
console.log('Public source checks passed',root.version,files.size,'files,',links,'local links')
