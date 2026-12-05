import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { signalProcessGroup } from './host.ts'
import { MPV_MISSING, MPV_PATH } from './mpv/find.ts'
import { connectMpv, MPV_SOCKET_FOLDER } from './mpv/ipc.ts'
import { MpvPlayback, type PlaybackEnd, type PlaybackReporter } from './mpv/playback.ts'
import { defaultPlayerDeps, WatchPlayer } from './mpv/player.ts'
import { SKIP, type ScenarioContext } from './selftest.ts'
import { FAKE_CHANNEL_ID, startFakeJellyfin, type FakeJellyfin } from './selftestfakejellyfin.ts'
import { REFOCUS_MS, WINDOW_TIMEOUT_MS, type WindowSighting } from './selftestlaunch.ts'
import {
  END_TIMEOUT_MS,
  HOME_PREFIX,
  LIVE_PLAY_MS,
  MPV_LOG,
  mpvHome,
  watchLiveScenario,
  watchPlayScenario,
  WATCH_LIVE_CHECK,
  WATCH_PLAY_CHECK,
  type CheckPlayer,
  type WatchPlayDeps
} from './selftestwatch.ts'

const FAKE_MPV = join(import.meta.dirname, 'mpv', 'fixtures', 'fake-mpv.mjs')

const made: string[] = []
const spawned: number[] = []
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
  for (const pid of spawned) {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      // Already gone.
    }
  }
})

function context(signal = new AbortController().signal): ScenarioContext {
  return { signal } as ScenarioContext
}

const SHOWN: WindowSighting = { focused: true, fullscreen: true }

/** A window list where mpv's group shows `mpv`, and Galleon is focused once the playback ended. */
function windows(
  mpv: WindowSighting | null = SHOWN,
  own: () => boolean | null = () => true
): ReturnType<WatchPlayDeps['windows']> & { closed: number } {
  const looks = {
    closed: 0,
    findWindow: async () => mpv,
    ownFocused: async () => own(),
    markPresent: async () => {},
    close: async () => void looks.closed++
  }
  return looks
}

/**
 * A player standing in for mpv: it reports the playback to the reporter as
 * `MpvPlayback` would, and fetches the stream as mpv would, with what
 * `fetchStream` gives it.
 */
function fakePlayer(
  options: {
    answer?: Awaited<ReturnType<CheckPlayer['play']>>
    failed?: boolean
    position?: number
    endsAlone?: boolean
    fetchStream?: (url: string, headers: readonly string[]) => Promise<unknown>
  } = {}
): WatchPlayDeps['player'] & { stops: number; closes: number } {
  const counts = { stops: 0, closes: 0 }
  const make: WatchPlayDeps['player'] = (ended, started) => {
    let reporter: PlaybackReporter | null = null
    let itemId = ''
    let done = false
    const finish = async (): Promise<void> => {
      if (done || reporter === null) return
      done = true
      const report = { itemId, playSessionId: 'p', positionSeconds: options.position ?? 4 }
      await reporter.stopped({ ...report, failed: options.failed })
      ended({ itemId, positionSeconds: report.positionSeconds, failed: options.failed === true })
    }
    return {
      play: async (item, r) => {
        if (options.answer) return options.answer
        reporter = r
        itemId = item.itemId
        started(4242)
        await (options.fetchStream ?? headerFetch)(item.url, item.headers)
        await r.started({ itemId, playSessionId: 'p', positionSeconds: 0 })
        if (options.endsAlone) void finish()
        return { kind: 'started' }
      },
      stop: async () => {
        counts.stops++
        await finish()
      },
      close: async () => {
        counts.closes++
        await finish()
      }
    }
  }
  return Object.defineProperties(make, {
    stops: { get: () => counts.stops },
    closes: { get: () => counts.closes }
  }) as WatchPlayDeps['player'] & { stops: number; closes: number }
}

async function headerFetch(url: string, headers: readonly string[]): Promise<void> {
  const init = Object.fromEntries(
    headers.map((h) => [h.slice(0, h.indexOf(':')), h.slice(h.indexOf(':') + 2)])
  )
  const response = await fetch(url, { headers: init })
  await response.body?.cancel()
}

/** A fake Jellyfin the test can look at after the check closed it. */
function keptFake(): {
  start: () => Promise<FakeJellyfin>
  fake: () => FakeJellyfin
  closed: () => boolean
} {
  let started: FakeJellyfin | null = null
  let closed = false
  return {
    start: async () => {
      const fake = await startFakeJellyfin()
      started = fake
      return {
        ...fake,
        seen: fake.seen,
        close: async () => void ((closed = true), await fake.close())
      }
    },
    fake: () => started!,
    closed: () => closed
  }
}

/** A clock that moves only when the check sleeps, and lets the loop turn. */
function clock(): { now: () => number; sleep: (ms: number) => Promise<void> } {
  let t = 0
  return {
    now: () => t,
    sleep: async (ms) => {
      t += ms
      await new Promise((r) => setTimeout(r, 1))
    }
  }
}

function work(): string {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-watch-work-'))
  made.push(dir)
  return dir
}

function deps(overrides: Partial<WatchPlayDeps> = {}): WatchPlayDeps {
  return {
    work: work(),
    flatpakUserDir: '/owner/.local/share/flatpak',
    player: fakePlayer(),
    windows: () => windows(),
    version: '0.20.0',
    playMs: 50,
    socketFolder: null,
    ...clock(),
    ...overrides
  }
}

/**
 * Watch's own player with the mpv stand-in in place of mpv, started as the
 * device starts it, its sockets under `runtime`; `ended` is told when a
 * playback has ended, and `mpvEnv` adds to the stand-in's environment.
 */
function standInPlayer(
  runtime: string,
  options: {
    mpvEnv?: Record<string, string>
    homes?: string[]
    focused?: number[]
    ended?: () => void
  } = {}
): WatchPlayDeps['player'] {
  return (onEnd, started, mpvEnv) =>
    new WatchPlayer({
      ...defaultPlayerDeps(
        (argv, item, socket, reporter) =>
          new MpvPlayback(argv, item, socket, {
            spawn: (command) => {
              assert.deepEqual(command.slice(0, 1), [MPV_PATH])
              const child = spawn(process.execPath, [FAKE_MPV, ...command.slice(1)], {
                detached: true,
                stdio: ['ignore', 'pipe', 'pipe'],
                env: {
                  ...process.env,
                  ...mpvEnv,
                  FAKE_MPV: 'play',
                  FAKE_MPV_FETCH: '1',
                  ...options.mpvEnv
                }
              })
              options.homes?.push(mpvEnv.HOME)
              assert.ok(existsSync(mpvEnv.HOME), 'mpv’s home is there while it plays')
              if (child.pid) {
                spawned.push(child.pid)
                started(child.pid)
              }
              return child
            },
            connect: connectMpv,
            reporter,
            reclaimFocus: () => void options.focused?.push(Date.now()),
            signalGroup: signalProcessGroup,
            progressMs: 20,
            stopGraceMs: 300,
            connectOptions: { attempts: 50, delayMs: 20 }
          }),
        (end) => {
          options.ended?.()
          onEnd(end)
        },
        { XDG_RUNTIME_DIR: runtime }
      ),
      find: async () => ({ kind: 'found', program: { kind: 'path', argv: [MPV_PATH] } })
    })
}

describe('watch.play', () => {
  test('the mpv stand-in, started through Watch’s own path, plays the fake’s clip and gives the screen back', async () => {
    const runtime = mkdtempSync(join(tmpdir(), 'galleon-watch-play-'))
    made.push(runtime)
    const focused: number[] = []
    let ended = false
    const homes: string[] = []
    const player = standInPlayer(runtime, { homes, focused, ended: () => (ended = true) })
    let group: number | null = null
    const testHome = work()
    const looks = windows(SHOWN, () => ended)
    const kept = keptFake()
    const result = await watchPlayScenario({
      player: (onEnd, started, mpvEnv) => player(onEnd, (pid) => started((group = pid)), mpvEnv),
      windows: () => ({ ...looks, findWindow: async (g) => (g === group ? SHOWN : null) }),
      work: testHome,
      version: '0.20.0',
      fakeJellyfin: kept.start,
      socketFolder: join(runtime, MPV_SOCKET_FOLDER),
      playMs: 300
    })(context())

    assert.ok(!Array.isArray(result))
    assert.equal(result.id, WATCH_PLAY_CHECK)
    assert.deepEqual(readdirSync(runtime), [], 'the socket folder the check made is removed')
    assert.equal(result.reason, null, JSON.stringify(result.metrics))
    assert.equal(result.result, 'pass')
    assert.equal(result.metrics.positionSeconds, 12.5)
    assert.equal(result.metrics.failed, 0)
    assert.equal(result.metrics.fullscreen, 1)
    assert.equal(result.metrics.tokenInUrl, 0)
    assert.equal(result.metrics.refused, 0)
    assert.ok((result.metrics.streams as number) >= 1)
    assert.equal(result.metrics.startReports, 1)
    assert.equal(result.metrics.stopReports, 1)
    assert.ok((result.metrics.refocusMs as number) <= REFOCUS_MS)
    assert.deepEqual(result.thresholds, {
      windowMs: WINDOW_TIMEOUT_MS,
      refocusMs: REFOCUS_MS,
      tokenInUrl: 0
    })
    assert.equal(focused.length, 1)
    assert.ok(kept.closed(), 'the fake Jellyfin is closed')
    // mpv was started in a home of its own under the test home, gone afterwards.
    assert.equal(homes.length, 1)
    assert.ok(homes[0].startsWith(join(testHome, HOME_PREFIX)))
    assert.deepEqual(readdirSync(testHome), [])
    // The stop report says where the clip was stopped.
    const stop = kept.fake().seen.reports.find((r) => r.route === 'stop')
    assert.equal(stop?.positionSeconds, 12.5)
    assert.equal(stop?.failed, false)
  })

  test('with no mpv the check is a skip, never a pass, and the fake and display are closed', async () => {
    const kept = keptFake()
    const looks = windows()
    const result = await watchPlayScenario(
      deps({
        player: fakePlayer({ answer: { kind: MPV_MISSING } }),
        fakeJellyfin: kept.start,
        windows: () => looks
      })
    )(context())
    assert.ok(!Array.isArray(result))
    assert.equal(result.result, 'skip')
    assert.equal(result.reason, MPV_MISSING)
    assert.ok(kept.closed())
    assert.equal(looks.closed, 1)
  })

  test('a player that says it is busy fails the check', async () => {
    const result = await watchPlayScenario(
      deps({ player: fakePlayer({ answer: { kind: 'busy' } }) })
    )(context())
    assert.ok(!Array.isArray(result))
    assert.deepEqual([result.result, result.reason], ['fail', 'answered-busy'])
  })

  test('a stand-in player that plays and stops passes', async () => {
    const player = fakePlayer()
    const result = await watchPlayScenario(deps({ player }))(context())
    assert.ok(!Array.isArray(result))
    assert.equal(result.reason, null, JSON.stringify(result.metrics))
    assert.equal(result.result, 'pass')
    assert.equal(player.stops, 1)
    assert.equal(player.closes, 1)
  })

  test('no window for mpv within the time fails as no-window, and mpv is still stopped', async () => {
    const player = fakePlayer()
    const result = await watchPlayScenario(deps({ player, windows: () => windows(null) }))(
      context()
    )
    assert.ok(!Array.isArray(result))
    assert.deepEqual([result.result, result.reason], ['fail', 'no-window'])
    assert.equal(result.metrics.windowMs, null)
    assert.equal(player.stops, 1)
  })

  test('an unfocused window fails as not-focused, one not full screen as not-fullscreen', async () => {
    const unfocused = await watchPlayScenario(
      deps({ windows: () => windows({ focused: false, fullscreen: true }) })
    )(context())
    const windowed = await watchPlayScenario(
      deps({ windows: () => windows({ focused: true, fullscreen: false }) })
    )(context())
    assert.ok(!Array.isArray(unfocused) && !Array.isArray(windowed))
    assert.equal(unfocused.reason, 'not-focused')
    assert.equal(windowed.reason, 'not-fullscreen')
    assert.equal(windowed.metrics.fullscreen, 0)
  })

  test('a window list that cannot tell full screen does not fail the check', async () => {
    const result = await watchPlayScenario(
      deps({ windows: () => windows({ focused: true, fullscreen: null }) })
    )(context())
    assert.ok(!Array.isArray(result))
    assert.equal(result.result, 'pass')
    assert.equal(result.metrics.fullscreen, null)
  })

  test('a playback that ends before its window is seen fails as exited-early', async () => {
    const result = await watchPlayScenario(
      deps({ player: fakePlayer({ endsAlone: true, failed: true }), windows: () => windows(null) })
    )(context())
    assert.ok(!Array.isArray(result))
    assert.equal(result.reason, 'exited-early')
  })

  test('a playback that broke fails as playback-failed', async () => {
    const result = await watchPlayScenario(deps({ player: fakePlayer({ failed: true }) }))(
      context()
    )
    assert.ok(!Array.isArray(result))
    assert.equal(result.reason, 'playback-failed')
    assert.equal(result.metrics.failed, 1)
  })

  test('a playback still at the start fails as not-played', async () => {
    const result = await watchPlayScenario(deps({ player: fakePlayer({ position: 0 }) }))(context())
    assert.ok(!Array.isArray(result))
    assert.equal(result.reason, 'not-played')
  })

  test('a stream asked for without the token is refused and fails as not-streamed', async () => {
    const player = fakePlayer({ fetchStream: (url) => fetch(url).then((r) => r.body?.cancel()) })
    const result = await watchPlayScenario(deps({ player }))(context())
    assert.ok(!Array.isArray(result))
    assert.equal(result.reason, 'not-streamed')
    assert.equal(result.metrics.refused, 1)
  })

  test('a token sent in the address fails the check whatever else went well', async () => {
    const kept = keptFake()
    const player = fakePlayer({
      fetchStream: async (url, headers) => {
        await headerFetch(`${url}&api_key=${kept.fake().token}`, headers)
      }
    })
    const result = await watchPlayScenario(deps({ player, fakeJellyfin: kept.start }))(context())
    assert.ok(!Array.isArray(result))
    assert.equal(result.reason, 'token-in-url')
  })

  test('a playback that is never reported to Jellyfin fails as not-reported', async () => {
    const quiet: WatchPlayDeps['player'] = (ended, started) => ({
      play: async (item) => {
        started(1)
        await headerFetch(item.url, item.headers)
        return { kind: 'started' }
      },
      stop: async () => ended({ itemId: 'x', positionSeconds: 2, failed: false }),
      close: async () => {}
    })
    const result = await watchPlayScenario(deps({ player: quiet }))(context())
    assert.ok(!Array.isArray(result))
    assert.equal(result.reason, 'not-reported')
  })

  test('a playback that never ends after the stop fails as not-stopped, and the player is closed', async () => {
    let closes = 0
    const stuck: WatchPlayDeps['player'] = (_ended, started) => ({
      play: async () => (started(1), { kind: 'started' }),
      stop: async () => {},
      close: async () => void closes++
    })
    const c = clock()
    const result = await watchPlayScenario(deps({ player: stuck, ...c }))(context())
    assert.ok(!Array.isArray(result))
    assert.equal(result.reason, 'not-stopped')
    assert.ok(c.now() >= END_TIMEOUT_MS)
    assert.equal(closes, 1)
  })

  test('Galleon not focused again within the time fails as not-refocused', async () => {
    const result = await watchPlayScenario(deps({ windows: () => windows(SHOWN, () => false) }))(
      context()
    )
    assert.ok(!Array.isArray(result))
    assert.deepEqual([result.result, result.reason], ['fail', 'not-refocused'])
    assert.equal(result.metrics.refocusMs, null)
  })

  test('input from the player makes it a skip, and mpv is stopped', async () => {
    const stop = new AbortController()
    const player = fakePlayer()
    const looks = windows()
    const result = await watchPlayScenario(
      deps({
        player,
        windows: () => ({ ...looks, findWindow: async () => (stop.abort(), SHOWN) })
      })
    )(context(stop.signal))
    assert.ok(!Array.isArray(result))
    assert.deepEqual([result.result, result.reason], ['skip', SKIP.aborted])
    assert.equal(player.stops, 1)
  })

  test('a window list that throws counts as nothing seen yet', async () => {
    const result = await watchPlayScenario(
      deps({
        windows: () => ({
          ...windows(),
          findWindow: async () => {
            throw new Error('no display')
          }
        })
      })
    )(context())
    assert.ok(!Array.isArray(result))
    assert.equal(result.reason, 'no-window')
  })

  test('the ended playback is the one the stand-in player reported', async () => {
    const ends: PlaybackEnd[] = []
    const player = fakePlayer({ position: 7 })
    const result = await watchPlayScenario(
      deps({ player: (e, s, env) => player((end) => (ends.push(end), e(end)), s, env) })
    )(context())
    assert.ok(!Array.isArray(result))
    assert.equal(result.metrics.positionSeconds, 7)
    assert.equal(ends.length, 1)
  })

  test('mpv’s every folder is under its own home, and a Flatpak mpv is still found where the owner installed it', async () => {
    const testHome = work()
    const given: Record<string, string>[] = []
    const player = fakePlayer()
    const result = await watchPlayScenario(
      deps({ work: testHome, player: (e, s, env) => (given.push({ ...env }), player(e, s, env)) })
    )(context())
    assert.ok(!Array.isArray(result))
    assert.equal(result.result, 'pass')
    assert.equal(given.length, 1)
    const home = given[0].HOME
    assert.ok(home.startsWith(join(testHome, HOME_PREFIX)))
    assert.deepEqual(given[0], mpvHome(home, '/owner/.local/share/flatpak'))
    for (const key of ['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME']) {
      assert.ok(given[0][key].startsWith(`${home}/`), key)
    }
    assert.deepEqual(readdirSync(testHome), [], 'mpv’s home is removed when the check ends')
  })

  test('mpv’s home is removed even when the check is a skip or the fake cannot start', async () => {
    const skipped = work()
    await watchPlayScenario(
      deps({ work: skipped, player: fakePlayer({ answer: { kind: MPV_MISSING } }) })
    )(context())
    assert.deepEqual(readdirSync(skipped), [])
    const broken = work()
    await assert.rejects(
      watchPlayScenario(
        deps({
          work: broken,
          fakeJellyfin: async () => {
            throw new Error('no port')
          }
        })
      )(context())
    )
    assert.deepEqual(readdirSync(broken), [])
  })

  test('mpv’s home is removed when making the player or looking at the windows throws', async () => {
    const noPlayer = work()
    await assert.rejects(
      watchPlayScenario(
        deps({
          work: noPlayer,
          player: () => {
            throw new Error('no player')
          }
        })
      )(context())
    )
    assert.deepEqual(readdirSync(noPlayer), [])
    const noDisplay = work()
    const player = fakePlayer()
    await assert.rejects(
      watchPlayScenario(
        deps({
          work: noDisplay,
          player,
          windows: () => {
            throw new Error('no display')
          }
        })
      )(context())
    )
    assert.deepEqual(readdirSync(noDisplay), [])
    assert.equal(player.closes, 1, 'the player made before the throw is closed')
  })
})

describe('watch.live', () => {
  async function liveThroughStandIn(mpvEnv: Record<string, string> = {}): Promise<{
    result: Awaited<ReturnType<ReturnType<typeof watchLiveScenario>>>
    runtime: string
    testHome: string
    fake: FakeJellyfin
  }> {
    const runtime = mkdtempSync(join(tmpdir(), 'galleon-watch-live-'))
    made.push(runtime)
    let ended = false
    let group: number | null = null
    const testHome = work()
    const kept = keptFake()
    const player = standInPlayer(runtime, { mpvEnv, ended: () => (ended = true) })
    const result = await watchLiveScenario({
      player: (onEnd, started, env) => player(onEnd, (pid) => started((group = pid)), env),
      windows: () => ({
        ...windows(SHOWN, () => ended),
        findWindow: async (g) => (g === group ? SHOWN : null)
      }),
      work: testHome,
      version: '0.20.0',
      fakeJellyfin: kept.start,
      socketFolder: join(runtime, MPV_SOCKET_FOLDER),
      playMs: 300
    })(context())
    return { result, runtime, testHome, fake: kept.fake() }
  }

  test('the mpv stand-in, started through Watch’s own path, plays the fake’s live channel with no stall in its log', async () => {
    const { result, runtime, testHome, fake } = await liveThroughStandIn()
    assert.ok(!Array.isArray(result))
    assert.equal(result.id, WATCH_LIVE_CHECK)
    assert.equal(result.reason, null, JSON.stringify(result.metrics))
    assert.equal(result.result, 'pass')
    assert.equal(result.metrics.stalls, 0)
    assert.equal(fake.seen.liveStreams, 1)
    assert.equal(result.metrics.tokenInUrl, 0)
    assert.deepEqual(result.thresholds, {
      windowMs: WINDOW_TIMEOUT_MS,
      refocusMs: REFOCUS_MS,
      tokenInUrl: 0,
      stalls: 0
    })
    assert.deepEqual(readdirSync(testHome), [], 'mpv’s home and its log are removed')
    assert.deepEqual(readdirSync(runtime), [], 'the socket folder the check made is removed')
  })

  test('a stall in mpv’s log fails the check as stalled', async () => {
    const { result } = await liveThroughStandIn({ FAKE_MPV_STALL: '1' })
    assert.ok(!Array.isArray(result))
    assert.deepEqual([result.result, result.reason], ['fail', 'stalled'])
    assert.equal(result.metrics.stalls, 1)
  })

  test('an mpv that kept no log fails the check as no-log, never a pass', async () => {
    const result = await watchLiveScenario(deps())(context())
    assert.ok(!Array.isArray(result))
    assert.deepEqual([result.result, result.reason], ['fail', 'no-log'])
    assert.equal(result.metrics.stalls, null)
  })

  test('mpv is told to keep its log in its own config folder, a Flatpak mpv’s too', async () => {
    const seen: string[][] = []
    const player = fakePlayer()
    const result = await watchLiveScenario(
      deps({
        player: (e, s, env) => {
          const folders = [
            join(env.XDG_CONFIG_HOME, 'mpv'),
            join(env.HOME, '.var', 'app', 'io.mpv.Mpv', 'config', 'mpv')
          ]
          seen.push(folders.map((f) => readFileSync(join(f, 'mpv.conf'), 'utf8')))
          // The Flatpak's folder is the one mpv wrote to.
          writeFileSync(join(folders[1], MPV_LOG), '[   1.000][v][cplayer] Starting playback...\n')
          return player(e, s, env)
        }
      })
    )(context())
    assert.deepEqual(seen, [[`log-file=~~/${MPV_LOG}\n`, `log-file=~~/${MPV_LOG}\n`]])
    assert.ok(!Array.isArray(result))
    assert.equal(result.reason, null, JSON.stringify(result.metrics))
    assert.equal(result.metrics.stalls, 0)
  })

  test('the channel is what is asked for, and it must play past half the time it was given', async () => {
    const asked: string[] = []
    const player = fakePlayer({ position: 1 })
    const result = await watchLiveScenario(
      deps({
        playMs: 4000,
        player: (e, s, env) => {
          writeLog(env)
          const inner = player(e, s, env)
          return { ...inner, play: (item, r) => (asked.push(item.itemId), inner.play(item, r)) }
        }
      })
    )(context())
    assert.deepEqual(asked, [FAKE_CHANNEL_ID])
    assert.ok(!Array.isArray(result))
    assert.equal(result.reason, 'not-played')
  })

  test('it plays for its own time when none is given', async () => {
    const c = clock()
    const player = fakePlayer()
    const { playMs: _unused, ...rest } = deps({ ...c })
    const result = await watchLiveScenario({
      ...rest,
      player: (e, s, env) => (writeLog(env), player(e, s, env))
    })(context())
    assert.ok(!Array.isArray(result))
    assert.equal(result.reason, 'not-played', 'the stand-in’s 4 s is short of half of it')
    assert.ok(c.now() >= LIVE_PLAY_MS)
  })

  test('a socket folder that was there before the check is left', async () => {
    const runtime = mkdtempSync(join(tmpdir(), 'galleon-watch-kept-'))
    made.push(runtime)
    const folder = join(runtime, MPV_SOCKET_FOLDER)
    mkdirSync(folder)
    await watchLiveScenario(deps({ socketFolder: folder }))(context())
    assert.ok(existsSync(folder))
  })
})

/** Writes an mpv log with no stall where the check told mpv to keep it. */
function writeLog(env: Readonly<Record<string, string>>): void {
  writeFileSync(join(env.XDG_CONFIG_HOME, 'mpv', MPV_LOG), '[   1.000][v][cplayer] playing\n')
}
