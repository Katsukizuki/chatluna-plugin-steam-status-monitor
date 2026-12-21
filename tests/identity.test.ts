import test from 'node:test'
import assert from 'node:assert/strict'
import { currentUser } from '../packages/chatluna/src/identity'

test('v2 current chat actor must agree with the unique, direct, untainted waking user', () => {
  function call(user: string) {
    const actor = { user, platform: 'mock', selfId: 'bot', isDirect: true }
    return { actor, principal: { subject: actor, source: 'chat', turnId: 't', mixed: false, contextTainted: false,
      wakingPrincipals: [{ ...actor, source: 'chat' }] } }
  }
  for (const user of ['Alice', 'Bob', 'Alice']) assert.equal(currentUser(call(user))?.userId, user)
  const { actor, principal } = call('Alice')
  for (const partial of [{ mixed: true }, { source: 'schedule' }, { contextTainted: true }, { subject: call('Bob').actor },
    { wakingPrincipals: [] }, { wakingPrincipals: [...principal.wakingPrincipals, ...call('Bob').principal.wakingPrincipals] },
    { wakingPrincipals: [{ ...principal.wakingPrincipals[0], isDirect: false }] }]) {
    assert.equal(currentUser({ actor, principal: { ...principal, ...partial } }), undefined)
  }
  assert.equal(currentUser({ principal }), undefined)
  assert.equal(currentUser({ actor: call('Bob').actor, principal }), undefined)
})
