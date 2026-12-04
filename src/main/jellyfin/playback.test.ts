import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { JellyfinError, type JellyfinClientInfo, type JellyfinFetch } from './auth.ts'
import { JellyfinLibrary, TICKS_PER_SECOND } from './library.ts'
import { JellyfinPlayback, newPlaySessionId } from './playback.ts'

const INFO: JellyfinClientInfo = {
  client: 'Galleon',
  device: 'Steam Deck',
  deviceId: 'test-device-1',
  version: '0.20.0'
}

const SESSION = {
  server: 'http://127.0.0.1:8096',
  serverId: 's1',
  userId: 'u1',
  userName: 'player',
  token: 'secret-token'
}

const RUNTIME_SECONDS = 600

/**
 * A server that keeps what it is told about one movie, and answers Continue
 * watching from it. It counts a playback stopped near the end as watched,
 * as Jellyfin does past its resume limit; the real rule is the server's, and
 * the Docker Jellyfin of part 5 is where it is read back for real.
 */
function rememberingServer(): {
  fetch: JellyfinFetch
  posted: { path: string; body: Record<string, unknown>; headers: Record<string, string> }[]
} {
  const posted: { path: string; body: Record<string, unknown>; headers: Record<string, string> }[] =
    []
  let position = 0
  let played = false
  const fetch: JellyfinFetch = async (url, init) => {
    const { pathname } = new URL(url)
    if (init.method === 'POST') {
      const body = JSON.parse(init.body ?? '{}') as Record<string, unknown>
      posted.push({ path: pathname, body, headers: init.headers })
      if (pathname === '/Sessions/Playing/Stopped') {
        const ticks = body.PositionTicks as number
        played = ticks >= 0.9 * RUNTIME_SECONDS * TICKS_PER_SECOND
        position = played ? 0 : ticks
      }
      return { status: 204, json: async () => null }
    }
    const items =
      pathname === '/UserItems/Resume' && position > 0
        ? [
            {
              Id: 'mv1',
              Name: 'A Trip to the Moon',
              Type: 'Movie',
              RunTimeTicks: RUNTIME_SECONDS * TICKS_PER_SECOND,
              UserData: { PlaybackPositionTicks: position, Played: played }
            }
          ]
        : []
    return { status: 200, json: async () => ({ Items: items, TotalRecordCount: items.length }) }
  }
  return { fetch, posted }
}

describe('playback reports', () => {
  test('start, progress and stop carry the item, the playback and the position in ticks', async () => {
    const server = rememberingServer()
    const playback = new JellyfinPlayback(SESSION, INFO, server.fetch)
    const playSessionId = 'play1'
    await playback.started({ itemId: 'mv1', playSessionId, positionSeconds: 0 })
    await playback.progress({ itemId: 'mv1', playSessionId, positionSeconds: 12.5, paused: true })
    await playback.stopped({ itemId: 'mv1', playSessionId, positionSeconds: 30 })
    assert.deepEqual(
      server.posted.map((p) => [p.path, p.body]),
      [
        [
          '/Sessions/Playing',
          {
            ItemId: 'mv1',
            MediaSourceId: 'mv1',
            PlaySessionId: 'play1',
            PositionTicks: 0,
            IsPaused: false,
            CanSeek: true,
            PlayMethod: 'DirectPlay'
          }
        ],
        [
          '/Sessions/Playing/Progress',
          {
            ItemId: 'mv1',
            MediaSourceId: 'mv1',
            PlaySessionId: 'play1',
            PositionTicks: 12.5 * TICKS_PER_SECOND,
            IsPaused: true,
            CanSeek: true,
            PlayMethod: 'DirectPlay'
          }
        ],
        [
          '/Sessions/Playing/Stopped',
          {
            ItemId: 'mv1',
            MediaSourceId: 'mv1',
            PlaySessionId: 'play1',
            PositionTicks: 30 * TICKS_PER_SECOND,
            Failed: false
          }
        ]
      ]
    )
    for (const { headers } of server.posted) {
      assert.match(headers.Authorization, /Token="secret-token"/)
      assert.equal(headers['Content-Type'], 'application/json')
    }
  })

  test('a playback that broke is reported as failed, and a position is never negative', async () => {
    const server = rememberingServer()
    const playback = new JellyfinPlayback(SESSION, INFO, server.fetch)
    await playback.stopped({ itemId: 'mv1', playSessionId: 'p', positionSeconds: -1, failed: true })
    assert.equal(server.posted[0].body.Failed, true)
    assert.equal(server.posted[0].body.PositionTicks, 0)
  })

  test('Continue watching and the watched mark follow what was played', async () => {
    const server = rememberingServer()
    const playback = new JellyfinPlayback(SESSION, INFO, server.fetch)
    const library = new JellyfinLibrary(SESSION, INFO, server.fetch)
    assert.deepEqual(await library.continueWatching(), [])

    const first = newPlaySessionId()
    await playback.started({ itemId: 'mv1', playSessionId: first, positionSeconds: 0 })
    await playback.progress({
      itemId: 'mv1',
      playSessionId: first,
      positionSeconds: 200,
      paused: false
    })
    await playback.stopped({ itemId: 'mv1', playSessionId: first, positionSeconds: 300 })
    const resumed = await library.continueWatching()
    assert.deepEqual(
      resumed.map((i) => [i.id, i.resumeSeconds, i.played]),
      [['mv1', 300, false]]
    )

    const second = newPlaySessionId()
    assert.notEqual(second, first)
    await playback.started({ itemId: 'mv1', playSessionId: second, positionSeconds: 300 })
    await playback.stopped({
      itemId: 'mv1',
      playSessionId: second,
      positionSeconds: RUNTIME_SECONDS
    })
    assert.deepEqual(await library.continueWatching(), [])
  })

  test('a report the server refuses is a JellyfinError naming the route, not the token', async () => {
    const refused: JellyfinFetch = async () => ({ status: 401, json: async () => null })
    await assert.rejects(
      new JellyfinPlayback(SESSION, INFO, refused).started({
        itemId: 'mv1',
        playSessionId: 'p',
        positionSeconds: 0
      }),
      (e) => {
        assert.ok(e instanceof JellyfinError)
        assert.equal(e.message, 'POST /Sessions/Playing answered 401')
        return true
      }
    )
  })

  test('a play session id is new each time and fits in a header or a query', () => {
    const ids = new Set(Array.from({ length: 50 }, () => newPlaySessionId()))
    assert.equal(ids.size, 50)
    for (const id of ids) assert.match(id, /^[0-9a-f]{32}$/)
  })
})
