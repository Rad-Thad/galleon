/**
 * The Watch client against a provisioned Docker Jellyfin (compose.yml): sign
 * in both ways and out again, the libraries and Live TV as the server lists
 * them, and the playback reports read back from what the server then says.
 *
 *   npm run test:jellyfin
 *
 * Only ever against that disposable server, never a player's own.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  JellyfinAuth,
  authorizationHeader,
  type JellyfinClientInfo,
  type JellyfinFetch,
  type JellyfinSession
} from '../../src/main/jellyfin/auth.ts'
import { JellyfinLibrary, type WatchItem } from '../../src/main/jellyfin/library.ts'
import { JellyfinPlayback, newPlaySessionId } from '../../src/main/jellyfin/playback.ts'
import { ADMIN, BASE_URL, CLIP_SECONDS, GUIDE, MOVIE, SHOW } from './lib.mjs'

const INFO: JellyfinClientInfo = {
  client: 'Galleon',
  device: 'CI',
  deviceId: 'galleon-real-suite',
  version: '0.0.0-test'
}

const realFetch: JellyfinFetch = async (url, init) => {
  const response = await fetch(url, init)
  return { status: response.status, json: () => response.json() }
}

const auth = new JellyfinAuth(BASE_URL, INFO, realFetch)

async function signIn(): Promise<JellyfinSession> {
  return auth.signInByName(ADMIN.username, ADMIN.password)
}

/** Whether the server still honours `token`. */
async function tokenWorks(token: string): Promise<boolean> {
  const response = await fetch(`${BASE_URL}/Users/Me`, {
    headers: { Authorization: authorizationHeader(INFO, token) }
  })
  return response.status === 200
}

async function libraryOf(kind: 'movies' | 'tvshows', library: JellyfinLibrary): Promise<string> {
  const found = (await library.libraries()).find((l) => l.kind === kind)
  assert.ok(found, `the server lists a ${kind} library`)
  return found.id
}

async function episodes(library: JellyfinLibrary): Promise<WatchItem[]> {
  const [show] = await library.shows(await libraryOf('tvshows', library))
  const [season] = await library.seasons(show.id)
  return library.episodes(show.id, season.id)
}

async function play(session: JellyfinSession, itemId: string, stopAt: number): Promise<void> {
  const playback = new JellyfinPlayback(session, INFO, realFetch)
  const playSessionId = newPlaySessionId()
  await playback.started({ itemId, playSessionId, positionSeconds: 0 })
  await playback.progress({ itemId, playSessionId, positionSeconds: stopAt, paused: true })
  await playback.stopped({ itemId, playSessionId, positionSeconds: stopAt })
}

test('signing in by name works, and signing out revokes the token on the server', async () => {
  const session = await signIn()
  assert.equal(session.userName, ADMIN.username)
  assert.equal(await tokenWorks(session.token), true)
  await auth.signOut(session)
  assert.equal(await tokenWorks(session.token), false)
})

test('a Quick Connect code approved in Jellyfin signs the device in', async () => {
  assert.equal(await auth.quickConnectEnabled(), true)
  const { code, secret } = await auth.startQuickConnect()
  assert.equal(await auth.quickConnectApproved(secret), false)

  // What the player does in Jellyfin's own app, signed in there.
  const approver = await signIn()
  const approved = await fetch(
    `${BASE_URL}/QuickConnect/Authorize?code=${encodeURIComponent(code)}`,
    {
      method: 'POST',
      headers: { Authorization: authorizationHeader(INFO, approver.token) }
    }
  )
  assert.equal(approved.status, 200)

  assert.equal(await auth.quickConnectApproved(secret), true)
  const session = await auth.finishQuickConnect(secret)
  assert.equal(session.userId, approver.userId)
  assert.equal(await tokenWorks(session.token), true)
  await auth.signOut(session)
  assert.equal(await tokenWorks(session.token), false)
  await auth.signOut(approver)
})

test('the libraries hold the movie, and the show with its season and episodes in order', async () => {
  const library = new JellyfinLibrary(await signIn(), INFO, realFetch)
  const movies = await library.movies(await libraryOf('movies', library))
  assert.deepEqual(
    movies.map((m) => [m.name, m.kind, m.runtimeSeconds]),
    [[MOVIE.name, 'movie', CLIP_SECONDS]]
  )

  const shows = await library.shows(await libraryOf('tvshows', library))
  assert.deepEqual(
    shows.map((s) => [s.name, s.kind]),
    [[SHOW.name, 'series']]
  )
  const seasons = await library.seasons(shows[0].id)
  assert.deepEqual(
    seasons.map((s) => [s.kind, s.number]),
    [['season', 1]]
  )
  const list = await library.episodes(shows[0].id, seasons[0].id)
  assert.deepEqual(
    list.map((e) => [e.kind, e.seasonNumber, e.number, e.seriesName]),
    Array.from({ length: SHOW.episodes }, (_, i) => ['episode', 1, i + 1, SHOW.name])
  )
})

test('Live TV lists the tuner channels with the guide on now and next', async () => {
  const library = new JellyfinLibrary(await signIn(), INFO, realFetch)
  const channels = await library.liveTv()
  // Each channel's programmes in the fixture, in order: the suite runs within
  // the first of them, so it is on now and the second is next.
  const expected = ['galleon.one', 'galleon.two'].map((id, i) => {
    const titles = GUIDE.filter((p) => p.channel === id).map((p) => p.title)
    return [String(i + 1), titles[0], titles[1]]
  })
  assert.deepEqual(
    channels.map((c) => [c.number, c.now?.name, c.next?.name]),
    expected
  )
})

test('a stopped playback leaves a resume point in Continue watching, and a finished one marks it watched', async () => {
  const session = await signIn()
  const library = new JellyfinLibrary(session, INFO, realFetch)
  const moviesId = await libraryOf('movies', library)
  const [movie] = await library.movies(moviesId)
  assert.equal(movie.played, false)

  const stoppedAt = Math.round(CLIP_SECONDS / 3)
  await play(session, movie.id, stoppedAt)
  const resumed = (await library.continueWatching()).find((i) => i.id === movie.id)
  assert.ok(resumed, 'the movie is in Continue watching')
  assert.equal(resumed.resumeSeconds, stoppedAt)
  assert.equal(resumed.played, false)

  await play(session, movie.id, CLIP_SECONDS - 1)
  assert.equal(
    (await library.continueWatching()).some((i) => i.id === movie.id),
    false,
    'a finished movie leaves Continue watching'
  )
  const [after] = await library.movies(moviesId)
  assert.equal(after.played, true)
  assert.equal(after.resumeSeconds, null)
})

test('a finished episode puts the next one in Next up, from its start', async () => {
  const session = await signIn()
  const library = new JellyfinLibrary(session, INFO, realFetch)
  const [first, second] = await episodes(library)
  await play(session, first.id, CLIP_SECONDS - 1)

  const next = await library.nextUp()
  assert.deepEqual(
    next.map((e) => [e.id, e.resumeSeconds, e.played]),
    [[second.id, null, false]]
  )
})
