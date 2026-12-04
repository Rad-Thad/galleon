import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JellyfinError, type JellyfinSession } from './auth.ts'
import { signOutAndForget, type SessionKeeper } from './session.ts'

const SESSION: JellyfinSession = {
  server: 'http://127.0.0.1:8096',
  serverId: 'server-1',
  userId: 'user-1',
  userName: 'viewer',
  token: 'jf_token'
}

function keeper(session: JellyfinSession | null): SessionKeeper & { cleared: number } {
  const k = {
    jellyfinSession: session,
    cleared: 0,
    setJellyfinSession: (s: JellyfinSession) => {
      k.jellyfinSession = s
    },
    clearJellyfinSession: () => {
      k.cleared += 1
      k.jellyfinSession = null
    }
  }
  return k
}

test('signing out revokes the token on its own server, then forgets it', async () => {
  const k = keeper(SESSION)
  const asked: [string, JellyfinSession][] = []
  await signOutAndForget(k, (server) => ({
    signOut: async (s) => {
      assert.equal(k.cleared, 0, 'forgotten before the server answered')
      asked.push([server, s])
    }
  }))
  assert.deepEqual(asked, [[SESSION.server, SESSION]])
  assert.equal(k.cleared, 1)
  assert.equal(k.jellyfinSession, null)
})

test('a sign-out the server did not confirm keeps the token, so it can be revoked later', async () => {
  const k = keeper(SESSION)
  await assert.rejects(
    signOutAndForget(k, () => ({
      signOut: async () => {
        throw new JellyfinError('POST /Sessions/Logout answered 500', 500)
      }
    })),
    JellyfinError
  )
  assert.equal(k.cleared, 0)
  assert.deepEqual(k.jellyfinSession, SESSION)
})

test('with no session there is nothing to revoke and nothing is asked', async () => {
  const k = keeper(null)
  await signOutAndForget(k, () => {
    throw new Error('no server should be built')
  })
  assert.equal(k.cleared, 0)
})
