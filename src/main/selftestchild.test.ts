import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import {
  CHILD_FILE,
  PLAY_MS,
  PLAYED_FILE,
  RUNNING_POLL_MS,
  parseChildRequest,
  playRequested,
  readChildRequest,
  type ChildRequest,
  type PlayDeps
} from './selftestchild.ts'

const homes: string[] = []
after(() => {
  for (const home of homes) rmSync(home, { recursive: true, force: true })
})

/** A home holding a child request, and a token file beside it. */
function childHome(request: unknown, token: string | null = 'fake-token'): string {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-child-'))
  homes.push(dir)
  if (token !== null) writeFileSync(join(dir, 'token'), `${token}\n`)
  writeFileSync(
    join(dir, CHILD_FILE),
    typeof request === 'string' ? request : JSON.stringify(request)
  )
  return dir
}

const valid = (dir: string): unknown => ({
  schema: 1,
  fakeRomm: { baseUrl: 'http://127.0.0.1:8099', tokenFile: join(dir, 'token') }
})

describe('the self-test child request', () => {
  test('is read with its token, and left in place for the restart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'galleon-child-'))
    homes.push(dir)
    writeFileSync(join(dir, 'token'), 'fake-token\n')
    writeFileSync(join(dir, CHILD_FILE), JSON.stringify(valid(dir)))
    const first = readChildRequest(dir)
    assert.deepEqual(first, {
      kind: 'child',
      request: {
        schema: 1,
        fakeRomm: { baseUrl: 'http://127.0.0.1:8099', tokenFile: join(dir, 'token') }
      },
      token: 'fake-token'
    })
    assert.deepEqual(readChildRequest(dir), first, 'a restart should find the same request')
  })

  test('is not there in an ordinary home, nor without one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'galleon-child-'))
    homes.push(dir)
    assert.equal(readChildRequest(dir), null)
    assert.equal(readChildRequest(undefined), null)
  })

  test('is refused unless the fake is on loopback', () => {
    for (const baseUrl of [
      'https://127.0.0.1:8099',
      'http://192.168.1.2:8099',
      'http://localhost:8099',
      'http://127.0.0.1:8099/api',
      'http://127.0.0.1:70000'
    ]) {
      assert.deepEqual(
        parseChildRequest({ schema: 1, fakeRomm: { baseUrl, tokenFile: '/run/token' } }),
        { kind: 'refused', reason: 'child-fake-romm' },
        baseUrl
      )
    }
    assert.deepEqual(
      parseChildRequest({ schema: 1, fakeRomm: { baseUrl: 'http://127.0.0.1:1', tokenFile: 'x' } }),
      { kind: 'refused', reason: 'child-fake-romm' }
    )
  })

  test('keeps only what it reads, whatever else is written beside it', () => {
    assert.deepEqual(
      parseChildRequest({
        schema: 1,
        extra: 'x',
        fakeRomm: { baseUrl: 'http://127.0.0.1:1', tokenFile: '/t', server: 'elsewhere' }
      }),
      {
        kind: 'request',
        request: { schema: 1, fakeRomm: { baseUrl: 'http://127.0.0.1:1', tokenFile: '/t' } }
      }
    )
  })

  test('is refused when unreadable, of another schema, or without a token', () => {
    assert.deepEqual(readChildRequest(childHome('{')), {
      kind: 'refused',
      reason: 'child-unreadable'
    })
    assert.deepEqual(readChildRequest(childHome({ schema: 2 })), {
      kind: 'refused',
      reason: 'child-schema'
    })
    const noFile = mkdtempSync(join(tmpdir(), 'galleon-child-'))
    homes.push(noFile)
    writeFileSync(join(noFile, CHILD_FILE), JSON.stringify(valid(noFile)))
    assert.deepEqual(readChildRequest(noFile), {
      kind: 'refused',
      reason: 'child-token-unreadable'
    })
    const blank = mkdtempSync(join(tmpdir(), 'galleon-child-'))
    homes.push(blank)
    writeFileSync(join(blank, 'token'), '  \n')
    writeFileSync(join(blank, CHILD_FILE), JSON.stringify(valid(blank)))
    assert.deepEqual(readChildRequest(blank), { kind: 'refused', reason: 'child-no-token' })
  })
})

describe('the child request to play', () => {
  const fakeRomm = { baseUrl: 'http://127.0.0.1:1', tokenFile: '/t' }

  test('is kept with its ROM id', () => {
    assert.deepEqual(parseChildRequest({ schema: 1, fakeRomm, play: { romId: 7, extra: 1 } }), {
      kind: 'request',
      request: { schema: 1, fakeRomm, play: { romId: 7 } }
    })
  })

  test('is refused without a whole positive ROM id', () => {
    for (const play of [null, 7, {}, { romId: 0 }, { romId: -1 }, { romId: 1.5 }, { romId: '7' }]) {
      assert.deepEqual(
        parseChildRequest({ schema: 1, fakeRomm, play }),
        { kind: 'refused', reason: 'child-play' },
        JSON.stringify(play)
      )
    }
  })

  test("keeps the owner's install, only as absolute paths and only its two fields", () => {
    const owner = { home: '/home/deck', flatpakUserDir: '/home/deck/.local/share/flatpak' }
    assert.deepEqual(parseChildRequest({ schema: 1, fakeRomm, owner: { ...owner, extra: 1 } }), {
      kind: 'request',
      request: { schema: 1, fakeRomm, owner }
    })
    for (const bad of [
      null,
      '/home/deck',
      {},
      { home: 'deck', flatpakUserDir: owner.flatpakUserDir },
      { home: owner.home, flatpakUserDir: 7 },
      { home: '/home/\0deck', flatpakUserDir: owner.flatpakUserDir }
    ]) {
      assert.deepEqual(
        parseChildRequest({ schema: 1, fakeRomm, owner: bad }),
        { kind: 'refused', reason: 'child-owner' },
        JSON.stringify(bad)
      )
    }
  })

  /** A home, and deps that note what they were asked in order. */
  function playing(arrives = true): { home: string; calls: string[]; deps: PlayDeps } {
    const home = mkdtempSync(join(tmpdir(), 'galleon-child-'))
    homes.push(home)
    const calls: string[] = []
    let downloaded = false
    return {
      home,
      calls,
      deps: {
        home,
        download: async (romId) => {
          calls.push(`download ${romId}`)
          // The mark is down before anything is fetched.
          assert.ok(existsSync(join(home, PLAYED_FILE)))
          downloaded = arrives
        },
        whenIdle: async () => {
          calls.push('idle')
        },
        installed: () => downloaded,
        launch: async (romId) => {
          calls.push(`launch ${romId}`)
        },
        running: () => false,
        stop: () => calls.push('stop'),
        wait: async () => {}
      }
    }
  }

  const asked: ChildRequest = { schema: 1, fakeRomm, play: { romId: 3 } }

  test('downloads, waits for the queue, then plays, once per home', async () => {
    const { home, calls, deps } = playing()
    assert.equal(await playRequested(asked, deps), 'played')
    assert.deepEqual(calls, ['download 3', 'idle', 'launch 3'])
    assert.equal(readFileSync(join(home, PLAYED_FILE), 'utf8'), '3\n')
    assert.equal(await playRequested(asked, deps), 'already-played')
    assert.deepEqual(calls, ['download 3', 'idle', 'launch 3'], 'a restart should play nothing')
  })

  test('does nothing when no game is asked for', async () => {
    const { home, calls, deps } = playing()
    assert.equal(await playRequested({ schema: 1, fakeRomm }, deps), 'none')
    assert.deepEqual(calls, [])
    assert.ok(!existsSync(join(home, PLAYED_FILE)))
  })

  test('stops the game once it has played for a while, as a player would', async () => {
    const { calls, deps } = playing()
    let running = false
    let quit = (): void => {}
    const waited: number[] = []
    deps.launch = (romId) => {
      calls.push(`launch ${romId}`)
      return new Promise<void>((resolve) => {
        quit = resolve
      })
    }
    deps.running = (romId) => romId === 3 && running
    deps.wait = async (ms) => {
      waited.push(ms)
      // Its emulator comes up while the child is looking for it.
      running = true
    }
    deps.stop = () => {
      calls.push('stop')
      running = false
      quit()
    }
    assert.equal(await playRequested(asked, deps), 'played')
    assert.deepEqual(calls, ['download 3', 'idle', 'launch 3', 'stop'])
    // Counted from the emulator's start, not from the launch before it.
    assert.deepEqual(waited, [RUNNING_POLL_MS, PLAY_MS])
  })

  test('stops nothing when the session ends on its own', async () => {
    const { calls, deps } = playing()
    deps.running = () => true
    let finish = (): void => {}
    deps.launch = (romId) => {
      calls.push(`launch ${romId}`)
      return new Promise<void>((resolve) => {
        finish = resolve
      })
    }
    deps.wait = async () => finish()
    assert.equal(await playRequested(asked, deps), 'played')
    assert.deepEqual(calls, ['download 3', 'idle', 'launch 3'])
  })

  test('plays nothing when the game does not arrive', async () => {
    const { calls, deps } = playing(false)
    assert.equal(await playRequested(asked, deps), 'not-installed')
    assert.deepEqual(calls, ['download 3', 'idle'])
  })

  test('says it failed, rather than throwing, and is not tried again', async () => {
    const { calls, deps } = playing()
    deps.launch = async () => {
      calls.push('launch')
      throw new Error('no emulator')
    }
    assert.equal(await playRequested(asked, deps), 'failed')
    assert.equal(await playRequested(asked, deps), 'already-played')
    assert.deepEqual(calls, ['download 3', 'idle', 'launch'])
  })
})
