import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'
import {
  JellyfinAuth,
  JellyfinError,
  authorizationHeader,
  serverAddress,
  type JellyfinClientInfo,
  type JellyfinFetch
} from './auth.ts'

const INFO: JellyfinClientInfo = {
  client: 'Galleon',
  device: 'Steam Deck, "living room"',
  deviceId: 'test-device-1',
  version: '0.20.0'
}

interface Sent {
  url: string
  method: string
  headers: Record<string, string>
  body?: string
}

/** A server that answers each route from `routes`, recording what it was sent. */
function fakeServer(routes: Record<string, { status: number; body?: unknown } | (() => never)>): {
  fetch: JellyfinFetch
  sent: Sent[]
} {
  const sent: Sent[] = []
  const fetch: JellyfinFetch = async (url, init) => {
    sent.push({ url, ...init })
    const key = `${init.method} ${new URL(url).pathname}`
    const route = routes[key]
    if (route === undefined) return { status: 404, json: async () => null }
    if (typeof route === 'function') route()
    const { status, body } = route as { status: number; body?: unknown }
    return { status, json: async () => body }
  }
  return { fetch, sent }
}

const SIGNED_IN = {
  status: 200,
  body: {
    User: { Id: 'u1', Name: 'player' },
    AccessToken: 'secret-token',
    ServerId: 's1',
    SessionInfo: {}
  }
}

describe('the server address', () => {
  test('is what the player typed, with http:// when no scheme was given', () => {
    assert.equal(serverAddress('127.0.0.1:8096'), 'http://127.0.0.1:8096')
    assert.equal(serverAddress(' https://localhost:8920/ '), 'https://localhost:8920')
  })

  test("drops the web client's path, keeping a base path the server sits under", () => {
    assert.equal(serverAddress('http://localhost:8096/web/'), 'http://localhost:8096')
    assert.equal(
      serverAddress('http://localhost/jellyfin/web/index.html'),
      'http://localhost/jellyfin'
    )
  })

  test('refuses an empty address, an unreadable one and other schemes', () => {
    assert.throws(() => serverAddress('  '), JellyfinError)
    assert.throws(() => serverAddress('http://'), JellyfinError)
    assert.throws(() => serverAddress('ftp://localhost'), JellyfinError)
  })
})

describe('the Authorization header', () => {
  test('names the client and device, URL-encoding every value', () => {
    assert.equal(
      authorizationHeader(INFO),
      'MediaBrowser Client="Galleon", Device="Steam%20Deck%2C%20%22living%20room%22", DeviceId="test-device-1", Version="0.20.0"'
    )
  })

  test('carries the token once signed in', () => {
    assert.match(authorizationHeader(INFO, 'abc'), /, Token="abc"$/)
  })
})

describe('Quick Connect', () => {
  test('asks for a code, waits for approval and signs in with the secret', async () => {
    let approved = false
    const { fetch, sent } = fakeServer({
      'GET /QuickConnect/Enabled': { status: 200, body: true },
      'POST /QuickConnect/Initiate': {
        status: 200,
        body: { Authenticated: false, Secret: 'sec ret', Code: '123456' }
      },
      'POST /Users/AuthenticateWithQuickConnect': SIGNED_IN
    })
    const connect: JellyfinFetch = async (url, init) => {
      if (new URL(url).pathname === '/QuickConnect/Connect') {
        sent.push({ url, ...init })
        return {
          status: 200,
          json: async () => ({ Authenticated: approved, Secret: 'sec ret', Code: '123456' })
        }
      }
      return fetch(url, init)
    }
    const auth = new JellyfinAuth('127.0.0.1:8096', INFO, connect)
    assert.equal(await auth.quickConnectEnabled(), true)
    const { code, secret } = await auth.startQuickConnect()
    assert.equal(code, '123456')
    assert.equal(await auth.quickConnectApproved(secret), false)
    approved = true
    assert.equal(await auth.quickConnectApproved(secret), true)
    const session = await auth.finishQuickConnect(secret)
    assert.deepEqual(session, {
      server: 'http://127.0.0.1:8096',
      serverId: 's1',
      userId: 'u1',
      userName: 'player',
      token: 'secret-token'
    })
    assert.equal(sent[2].url, 'http://127.0.0.1:8096/QuickConnect/Connect?secret=sec%20ret')
    const last = sent[sent.length - 1]
    assert.deepEqual(JSON.parse(last.body ?? ''), { Secret: 'sec ret' })
    assert.equal(last.headers['Content-Type'], 'application/json')
    assert.ok(sent.every((s) => !s.headers.Authorization.includes('Token=')))
  })

  test('a server with Quick Connect off says so, and refuses to start one', async () => {
    const { fetch } = fakeServer({
      'GET /QuickConnect/Enabled': { status: 200, body: false },
      'POST /QuickConnect/Initiate': { status: 401 }
    })
    const auth = new JellyfinAuth('http://localhost:8096', INFO, fetch)
    assert.equal(await auth.quickConnectEnabled(), false)
    await assert.rejects(auth.startQuickConnect(), { name: 'JellyfinError', status: 401 })
  })

  test('an answer without a code is refused', async () => {
    const { fetch } = fakeServer({ 'POST /QuickConnect/Initiate': { status: 200, body: {} } })
    await assert.rejects(
      new JellyfinAuth('http://localhost:8096', INFO, fetch).startQuickConnect(),
      JellyfinError
    )
  })
})

describe('username and password', () => {
  test('signs in, sending the name and password as Jellyfin names them', async () => {
    const { fetch, sent } = fakeServer({ 'POST /Users/AuthenticateByName': SIGNED_IN })
    const session = await new JellyfinAuth('http://localhost:8096', INFO, fetch).signInByName(
      'player',
      'pass word'
    )
    assert.equal(session.token, 'secret-token')
    assert.deepEqual(JSON.parse(sent[0].body ?? ''), { Username: 'player', Pw: 'pass word' })
  })

  test('a refusal names the route and status and never the password', async () => {
    const { fetch } = fakeServer({ 'POST /Users/AuthenticateByName': { status: 401 } })
    const auth = new JellyfinAuth('http://localhost:8096', INFO, fetch)
    await assert.rejects(auth.signInByName('player', 'hunter2-pw'), (cause: JellyfinError) => {
      assert.equal(cause.status, 401)
      assert.equal(cause.message, 'POST /Users/AuthenticateByName answered 401')
      return true
    })
  })

  test('a sign-in that does not say who, or gives no token, is refused', async () => {
    for (const body of [
      { AccessToken: 't', ServerId: 's' },
      { ...SIGNED_IN.body, AccessToken: '' }
    ]) {
      const { fetch } = fakeServer({ 'POST /Users/AuthenticateByName': { status: 200, body } })
      await assert.rejects(
        new JellyfinAuth('http://localhost:8096', INFO, fetch).signInByName('a', 'b'),
        JellyfinError
      )
    }
  })

  test('a server that is not answering, or answers without JSON, is an error with no token in it', async () => {
    const down: JellyfinFetch = async () => {
      throw new Error('connect ECONNREFUSED with secret-token')
    }
    await assert.rejects(
      new JellyfinAuth('http://localhost:8096', INFO, down).signInByName('a', 'b'),
      (cause: JellyfinError) => cause.status === null && !cause.message.includes('secret-token')
    )
    const garbled: JellyfinFetch = async () => ({
      status: 200,
      json: async () => {
        throw new SyntaxError('not JSON')
      }
    })
    await assert.rejects(
      new JellyfinAuth('http://localhost:8096', INFO, garbled).signInByName('a', 'b'),
      JellyfinError
    )
  })
})

describe('signing out', () => {
  const session = {
    server: 'http://localhost:8096',
    serverId: 's1',
    userId: 'u1',
    userName: 'player',
    token: 'secret-token'
  }

  test('revokes the token on the server, sending it with the request', async () => {
    const { fetch, sent } = fakeServer({ 'POST /Sessions/Logout': { status: 204 } })
    await new JellyfinAuth(session.server, INFO, fetch).signOut(session)
    assert.equal(sent.length, 1)
    assert.match(sent[0].headers.Authorization, /Token="secret-token"/)
  })

  test('a token the server no longer honours counts as signed out', async () => {
    const { fetch } = fakeServer({ 'POST /Sessions/Logout': { status: 401 } })
    await new JellyfinAuth(session.server, INFO, fetch).signOut(session)
  })

  test('any other failure is reported, so the token is not dropped while still valid', async () => {
    const { fetch } = fakeServer({ 'POST /Sessions/Logout': { status: 503 } })
    await assert.rejects(new JellyfinAuth(session.server, INFO, fetch).signOut(session), {
      status: 503
    })
  })
})

/** Every host or IPv4 address in `text` that is not a loopback one. */
function foreignAddresses(text: string): string[] {
  const loopback = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/i
  const found: string[] = []
  // A host written as `${...}` comes from a variable, which is what the
  // player's input arrives in.
  for (const [, host] of text.matchAll(/[a-z][a-z0-9+.-]*:\/\/(\[[^\]]*\]|[^/:"'`\s?#$[]+)/gi)) {
    if (!loopback.test(host)) found.push(host)
  }
  for (const [ip] of text.matchAll(/\b\d{1,3}(\.\d{1,3}){3}\b/g)) {
    if (!ip.startsWith('127.')) found.push(ip)
  }
  return found
}

describe("the client's own files", () => {
  test('the scan finds a LAN address, a hostname and a bare IP, and passes loopback', () => {
    // Built from parts, so this file passes its own scan below.
    const lan = ['192', '168', '1', '5'].join('.')
    const other = ['10', '0', '0', '2'].join('.')
    const sample = [
      `http://${lan}:8096`,
      `https://${'media.example'}.org/web`,
      other,
      'http://localhost:8096 http://127.0.0.1 http://[::1]:8096',
      'http://${host}'
    ].join(' ')
    assert.deepEqual(foreignAddresses(sample), [lan, 'media.example.org', lan, other])
  })

  test('name no address but a loopback one', () => {
    // The client and its fixtures, and the Docker Jellyfin harness that
    // serves them; not the media the harness generates.
    const found: string[] = []
    for (const dir of [
      new URL('./', import.meta.url),
      new URL('../../../test/jellyfin/', import.meta.url)
    ]) {
      for (const name of readdirSync(dir, { recursive: true }) as string[]) {
        if (name.startsWith('media') || !/\.(ts|mts|mjs|json|yml|m3u|xml|md)$/.test(name)) continue
        const text = readFileSync(new URL(name, dir), 'utf8')
        found.push(...foreignAddresses(text).map((host) => `${name}: ${host}`))
      }
    }
    assert.deepEqual(found, [])
  })
})
