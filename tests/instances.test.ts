import { test } from 'node:test'
import assert from 'node:assert/strict'
import { joinDirectory } from '../packages/chatluna/src/instances'

function host() {
  const entries = {}
  let owner: string
  let read: (level: unknown) => Promise<string[]>
  function register(id: string, required = 3) {
    return joinDirectory(entries, {
      id,
      async authorize(level) {
        if (typeof level !== 'number' || level < required) throw Error('denied')
      },
      publish(handler) { owner = id; read = handler },
    })
  }
  return { register, owner: () => owner, list: (level: unknown) => read(level) }
}

test('WebUI directory isolates hosts and permission scopes, never returns config', async () => {
  const a = host(), b = host()
  const one = a.register('z'), two = a.register('a', 4), other = b.register('other')
  await assert.rejects(a.list(2), /denied/)
  await assert.rejects(a.list(undefined), /denied/)
  assert.deepEqual(await a.list(3), ['z'])
  assert.deepEqual(await a.list(4), ['a', 'z'])
  assert.deepEqual(await b.list(4), ['other'])
  two(); one(); other()
})

test('WebUI entry follows the surviving owner through reload and duplicate cleanup', async () => {
  const a = host()
  const one = a.register('one'), two = a.register('two')
  assert.equal(a.owner(), 'one')
  assert.throws(() => a.register('one'))
  one(); one()
  assert.equal(a.owner(), 'two')
  assert.deepEqual(await a.list(3), ['two'])
  const again = a.register('one')
  two()
  assert.equal(a.owner(), 'one')
  assert.deepEqual(await a.list(3), ['one'])
  again()
  assert.deepEqual(await a.list(3), [])
})

test('An instance disposed during authorization disappears from the response', async () => {
  const a = host()
  const remove = a.register('removed')
  const pending = a.list(3)
  remove()
  assert.deepEqual(await pending, [])
})
