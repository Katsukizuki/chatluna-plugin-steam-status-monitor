import test from 'node:test'
import assert from 'node:assert/strict'
import { credentialAdmin, credentialKeys } from '../packages/chatluna/src/credentials'
import { steamClient } from '../packages/runtime/src/steam'

function setup() {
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
  const ctx = { fiber: { entry }, get: (name: string) => name==='chatluna_config'?host:vault }
  const admin = credentialAdmin(ctx, {}, async (_,op,data) => {
    assert.equal(op,'ssm.settings_get')
    assert.deepEqual(data,{})
    return { version, result: { steam: true, itad: false, sgdb: true } }
  })
  const get = () => admin('owner','ssm.settings_get',{})
  const update = (patch: unknown, extra = {}) => admin('owner','ssm.credentials_update',{ version, revision, patch, ...extra })
  return { vault, host, get, update, saved, old }
}

test('ChatLuna settings keep omitted credential references, store only rewritten values and never echo keys', async () => {
  const { get, update, saved, old } = setup()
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
