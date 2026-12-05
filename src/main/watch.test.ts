import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { JellyfinSession } from './jellyfin/auth.ts'
import type { PlaybackReporter, WatchItem } from './mpv/playback.ts'
import { jellyfinClientInfo, requestWatch, type WatchRequestDeps } from './watch.ts'

const TOKEN = 'tok3n-only-in-a-header'
const SESSION: JellyfinSession = {
  server: 'http://127.0.0.1:8096',
  serverId: 's',
  userId: 'u',
  userName: 'viewer',
  token: TOKEN
}
const INFO = jellyfinClientInfo({ deviceId: 'dev-1', deviceName: 'Galleon @ deck' }, '1.2.3')
const ITEM_ID = '0123456789abcdef0123456789abcdef'

function deps(overrides: Partial<WatchRequestDeps> = {}): WatchRequestDeps & {
  plays: { item: WatchItem; reporter: PlaybackReporter }[]
  reporters: { session: JellyfinSession }[]
} {
  const plays: { item: WatchItem; reporter: PlaybackReporter }[] = []
  const reporters: { session: JellyfinSession }[] = []
  return {
    plays,
    reporters,
    session: () => SESSION,
    info: () => INFO,
    reporter: (session) => {
      reporters.push({ session })
      return { started: async () => {}, progress: async () => {}, stopped: async () => {} }
    },
    player: {
      play: async (item, reporter) => {
        plays.push({ item, reporter })
        return { kind: 'started' }
      }
    },
    gameRunning: () => false,
    ...overrides
  }
}

test('Galleon is known to Jellyfin by this install’s id and name', () => {
  assert.deepEqual(INFO, {
    client: 'Galleon',
    device: 'Galleon @ deck',
    deviceId: 'dev-1',
    version: '1.2.3'
  })
})

test('an item is played from the signed-in server, at its resume point, with the token in a header only', async () => {
  const d = deps()
  assert.deepEqual(await requestWatch(d, ITEM_ID, 754.5), { kind: 'started' })
  assert.equal(d.plays.length, 1)
  const { item } = d.plays[0]
  assert.equal(item.itemId, ITEM_ID)
  assert.equal(item.resumeSeconds, 754.5)
  assert.equal(item.url, `http://127.0.0.1:8096/Videos/${ITEM_ID}/stream?static=true`)
  assert.ok(!item.url.includes(TOKEN))
  assert.ok(item.headers.some((h) => h.startsWith('Authorization: ') && h.includes(TOKEN)))
  assert.deepEqual(d.reporters, [{ session: SESSION }], 'reported to the session it was asked from')
})

test('with no Jellyfin session, nothing is played and the answer says so', async () => {
  const d = deps({ session: () => null })
  assert.deepEqual(await requestWatch(d, ITEM_ID, 0), { kind: 'signed-out' })
  assert.equal(d.plays.length, 0)
})

test('while a game or a Steam game has the screen, nothing is played', async () => {
  const d = deps({ gameRunning: () => true })
  assert.deepEqual(await requestWatch(d, ITEM_ID, 0), { kind: 'busy' })
  assert.equal(d.plays.length, 0)
})

test('the player’s own answers are passed on as they are', async () => {
  for (const answer of [{ kind: 'mpv-missing' }, { kind: 'busy' }] as const) {
    const d = deps({ player: { play: async () => answer } })
    assert.deepEqual(await requestWatch(d, ITEM_ID, 0), answer)
  }
})

test('a resume point that is not a time from the start plays from the start', async () => {
  for (const resume of [-3, Number.NaN, Number.POSITIVE_INFINITY, '90', undefined, null]) {
    const d = deps()
    await requestWatch(d, ITEM_ID, resume)
    assert.equal(d.plays[0].item.resumeSeconds, 0, String(resume))
  }
})

test('anything but a Jellyfin item id is refused before the server or mpv hears of it', async () => {
  for (const id of ['', '../Users', 'a/b', 'x?api_key=1', 'a'.repeat(65), 42, null, undefined]) {
    const d = deps()
    await assert.rejects(requestWatch(d, id, 0), TypeError, String(id))
    assert.equal(d.plays.length, 0)
    assert.equal(d.reporters.length, 0)
  }
})
