import test from 'node:test'
import assert from 'node:assert/strict'
import { credentialAdmin, credentialKeys } from '../packages/chatluna/src/credentials'
import { steamClient } from '../packages/runtime/src/steam'

function setup(prefix = 'chatluna:') {
  const version = 'v1', revision = 'stamp'
  const old = { $credential: 'original' }
  const config: Record<string, unknown> = { theme: 'glass', sgdb_api_key: old }
  const entry = { id: 'chatluna:test', options: { config } }
  const saved: Record<string, unknown>[] = []
  const host = {
    fileStamp: () => revision,
    async save(input: {id: string, by: string, revision: string, options: {config: Record<string, unknown>}}) {
      assert.equal(input.id, entry.id)
      assert.equal(input.by, 'webui:owner')
      assert.equal(input.revision, revision)
      saved.push(input.options.config)
    },
  }
  const vault = {
    available: true, rewrite: true,
    async withRewrite(input: {values: Record<string, unknown>}, save: (values: Record<string, unknown>) => Promise<void>) {
      const out = { ...input.values }
      if (this.rewrite) for (const k of credentialKeys) {
        if (out[k]==='') delete out[k]
        else if (typeof out[k]==='string') out[k] = { $credential: 'new' }
      }
      await save(out)
    },
  }
  const services = new Map<string, unknown>([[prefix + 'config', host], [prefix + 'credentials', vault]])
  const ctx = { fiber: { entry }, get: (name: string) => services.get(name) }
  const admin = credentialAdmin(ctx, {}, async (_,op,data) => {
    assert.equal(op,'ssm.settings_get')
    assert.deepEqual(data,{})
    return { version, result: { steam: true, itad: false, sgdb: true } }
  })
  const get = () => admin('owner','ssm.settings_get',{})
  const update = (patch: unknown, extra = {}) => admin('owner','ssm.credentials_update',{ version, revision, patch, ...extra })
  return { vault, host, get, update, saved, old }
}

for (const prefix of ['chatluna:', 'chatluna_'])
test(prefix + ' settings preserve omitted references, store only rewritten values and never echo keys', async () => {
  const { get, update, saved, old } = setup(prefix)
  const result = await get()
  assert.deepEqual(result.result, { steam:true, itad:false, sgdb:true, keyEditor:{ revision:'stamp',saved:['sgdb_api_key'] } })
  const output = await update({ steam_api_key:'A'.repeat(32), itad_api_key:'fake-key', sgdb_api_key:'   ' })
  assert.doesNotMatch(JSON.stringify(output), /fake-key|AAAA|credential|original/)
  assert.deepEqual(saved[0], { theme:'glass', steam_api_key:{$credential:'new'}, itad_api_key:{$credential:'new'}, sgdb_api_key:old })
  await update({ sgdb_api_key:null })
  assert.deepEqual(saved[1],{theme:'glass'})
  await update({ itad_api_key:'' })
  assert.equal(saved.length,2)
})

test('ChatLuna credentials reject invalid, stale and out-of-scope writes and redact storage failures', async () => {
  const { update, get, saved, vault, host } = setup()
  for (const patch of [{ steam_api_key:'short' }, { itad_api_key:'bad key' }, { sgdb_api_key:'******' },
    { itad_api_key:'new', proxy_url:'bad' }, { steam_api_key:{ $credential:'other' } }, { sgdb_api_key:'a'.repeat(513) }]) {
    assert.ok((await update(patch)).error)
  }
  const patch = { itad_api_key:'fake-secret' }
  for (const extra of [{ version:'v0' }, { revision:'old' }, { id:'other' }]) assert.ok((await update(patch,extra)).error)
  vault.available=false
  assert.ok((await update(patch)).error)
  assert.doesNotMatch(JSON.stringify(await get()),/keyEditor/)
  vault.available=true
  vault.rewrite=false
  assert.ok((await update(patch)).error)
  vault.rewrite=true
  host.save=async()=>{ throw Error('fake-secret') }
  const failure=await update(patch)
  assert.ok(failure.error)
  assert.doesNotMatch(JSON.stringify(failure),/fake-secret/)
  assert.equal(saved.length,0)
})

test('Steam requests after rotation use the current key for summaries, achievements and schema', async () => {
  let key='one'
  const seen:string[]=[]
  const client=steamClient(()=>key,()=>0,async input=>{
    const url=new URL(String(input))
    if (url.searchParams.has('key')) seen.push(url.searchParams.get('key')!)
    return Response.json({response:{players:[]},playerstats:{success:true,achievements:[]}})
  })
  const signal=new AbortController().signal
  await client.summaries(['1'],signal)
  key='two'
  await client.summaries(['1'],signal)
  await client.achievements!('1','42',signal)
  await client.achievementDetails!('42',signal)
  assert.deepEqual(seen,['one','two','two','two'])
})

test('rc.16 resolves only the current fiber and awaits its per-file revision for writes', async () => {
  const fiber = {}
  const saved: unknown[] = []
  const config = {
    tree: () => [fiber, {}].reverse().map((owner, index) => ({
      id: 'plugins:' + index, spec: { fiber: owner }, options: { config: { instanceId: 'test' + index } },
    })),
    async fileStamp(id: string) { assert.equal(id, 'plugins:1'); return 'file-version' },
    async save(input: unknown) { saved.push(input) },
  }
  const vault = {
    available: true,
    async withRewrite({ values }: { values: object }, save: (input: object) => Promise<void>) {
      await save({ ...values, itad_api_key: { $credential: 'opaque' } })
    },
  }
  const services = new Map<string, unknown>([['chatluna:config', config], ['chatluna:credentials', vault]])
  const ctx = { fiber, get: (key: string) => services.get(key) }
  const admin = credentialAdmin(ctx, {}, async () => ({ version: 'v1', result: {} }))
  assert.deepEqual((await admin('u', 'ssm.settings_get', {})).result, { keyEditor: { revision: 'file-version', saved: [] } })
  const patch = { version: 'v1', revision: 'file-version', patch: { itad_api_key: 'test-only' } }
  assert.ok((await admin('u', 'ssm.credentials_update', patch)).result)
  assert.deepEqual(saved, [{ id: 'plugins:1', by: 'webui:u', revision: 'file-version',
    options: { config: { instanceId: 'test1', itad_api_key: { $credential: 'opaque' } } } }])
  ctx.fiber = {}
  assert.ok((await admin('u', 'ssm.credentials_update', patch)).error)
  assert.equal(saved.length, 1)
})
