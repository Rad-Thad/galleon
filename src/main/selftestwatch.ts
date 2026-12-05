import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { spawnEmulator } from './childenv.ts'
import type { JellyfinFetch, JellyfinSession } from './jellyfin/auth.ts'
import { JellyfinPlayback } from './jellyfin/playback.ts'
import { MPV_FLATPAK, MPV_MISSING } from './mpv/find.ts'
import { mpvSocketPath } from './mpv/ipc.ts'
import { defaultPlaybackDeps, MpvPlayback, type PlaybackEnd } from './mpv/playback.ts'
import { defaultPlayerDeps, WatchPlayer } from './mpv/player.ts'
import {
  FAKE_CHANNEL_ID,
  FAKE_ITEM_ID,
  startFakeJellyfin,
  type FakeJellyfin
} from './selftestfakejellyfin.ts'
import type { CheckResult, Scenario } from './selftest.ts'
import { SKIP } from './selftest.ts'
import type { CycleWindows } from './selftestemulators.ts'
import { POLL_MS, REFOCUS_MS, WINDOW_TIMEOUT_MS, type WindowSighting } from './selftestlaunch.ts'
import { jellyfinClientInfo, nodeFetch, requestWatch } from './watch.ts'
import { xdgDataHome } from './xdg.ts'

/**
 * `watch.play`: a clip from a fake Jellyfin on loopback, played through
 * Watch's own path (`requestWatch`, the player, mpv over its socket), seen
 * full screen and focused, stopped as the player stops it, and Galleon's
 * window holding the focus again afterwards.
 *
 * The player is one of the check's own, made as `RomMixApp.watch` is, so the
 * check learns where the playback ended and which mpv it started without the
 * renderer in between. The fake's session is never stored: the owner's own
 * Jellyfin session, if the test home had one, is neither read nor replaced.
 *
 * mpv writes its own folders on every start and reads the owner's config and
 * scripts, which could save a position or change how it shows, so the
 * check's mpv gets a home of its own under the test home, as an emulator's
 * sandbox does, removed when the check ends. The folder the player makes for
 * mpv's socket is removed too, when the check made it.
 *
 * `watch.live` is the same path with the fake's tuner: a live transport
 * stream played for longer, with mpv's own log, kept in its home, read
 * afterwards for any wait on the stream.
 */

export const WATCH_PLAY_CHECK = 'watch.play'
export const WATCH_LIVE_CHECK = 'watch.live'

/**
 * How long the clip plays before it is stopped: long enough that a position
 * past the start shows it played, short beside the run's budget.
 */
export const PLAY_MS = 5000

/** How long the live stream plays: long enough for a slow stream to have fallen behind. */
export const LIVE_PLAY_MS = 30_000

/**
 * The log mpv is told to keep, by its config in its own home; `~~/` is mpv's
 * config folder, which a Flatpak mpv may write to as well.
 */
export const MPV_LOG = 'galleon-selftest.log'

/** mpv's line for a pause while it waits for more of the stream. */
const STALL_LINE = /\]\[cplayer\] Enter buffering/

/**
 * How long a stop has to end the playback, the reports after it included.
 * Past it the player is closed, which stops mpv by its group.
 */
export const END_TIMEOUT_MS = 30_000

/** Below the test home, made fresh for each run of the check. */
export const HOME_PREFIX = 'watch-home-'

/** The player the check plays through; see `deviceWatchPlayer`. */
export type CheckPlayer = Pick<WatchPlayer, 'play' | 'stop' | 'close'>

export interface WatchPlayDeps {
  /**
   * A player whose ends go to `ended`, and which tells `started` the pid of
   * each mpv it starts, the leader of the group its window is looked for in.
   * Each mpv is started with `env` over Galleon's own environment.
   */
  player: (
    ended: (end: PlaybackEnd) => void,
    started: (pid: number) => void,
    env: Readonly<Record<string, string>>
  ) => CheckPlayer
  /** The test home; mpv's own home is made under it. */
  work: string
  /** Where the owner's Flatpaks are installed, so a Flatpak mpv is still found from mpv's home. */
  flatpakUserDir?: string
  /** The folder the player makes for mpv's socket; see `mpvSocketPath`. */
  socketFolder?: string | null
  windows: () => Pick<CycleWindows, 'findWindow' | 'ownFocused' | 'markPresent' | 'close'>
  version: string
  fakeJellyfin?: () => Promise<FakeJellyfin>
  fetch?: JellyfinFetch
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  playMs?: number
}

/** What tells the two checks apart. */
interface WatchCheck {
  id: string
  itemId: string
  playMs: number
  /** Whether mpv keeps a log, read for stalls. */
  live: boolean
}

export function watchPlayScenario(deps: WatchPlayDeps): Scenario {
  return watchScenario(
    { id: WATCH_PLAY_CHECK, itemId: FAKE_ITEM_ID, playMs: PLAY_MS, live: false },
    deps
  )
}

export function watchLiveScenario(deps: WatchPlayDeps): Scenario {
  return watchScenario(
    { id: WATCH_LIVE_CHECK, itemId: FAKE_CHANNEL_ID, playMs: LIVE_PLAY_MS, live: true },
    deps
  )
}

function watchScenario(check: WatchCheck, deps: WatchPlayDeps): Scenario {
  const now = deps.now ?? Date.now
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  const playMs = deps.playMs ?? check.playMs
  const socketFolder = deps.socketFolder === undefined ? defaultSocketFolder() : deps.socketFolder
  const result = (
    outcome: 'pass' | 'skip' | 'fail',
    metrics: CheckResult['metrics'],
    reason: string | null
  ): CheckResult => checkResult(check, outcome, metrics, reason)
  return async ({ signal }) => {
    const madeSocketFolder = socketFolder !== null && !existsSync(socketFolder)
    const home = await mkdtemp(join(deps.work, HOME_PREFIX))
    // Everything made from here on is undone in `finally`, whichever step throws.
    const open: {
      fake?: FakeJellyfin
      player?: CheckPlayer
      windows?: ReturnType<WatchPlayDeps['windows']>
    } = {}
    // Set from the player's callbacks, so read through these rather than narrowed.
    const seen: { end: PlaybackEnd | null; pid: number | null } = { end: null, pid: null }
    try {
      if (check.live) await keepLog(home)
      const fake = (open.fake = await (deps.fakeJellyfin ?? startFakeJellyfin)())
      const player = (open.player = deps.player(
        (e) => void (seen.end ??= e),
        (p) => void (seen.pid ??= p),
        mpvHome(home, deps.flatpakUserDir ?? defaultFlatpakUserDir())
      ))
      const windows = (open.windows = deps.windows())
      await windows.markPresent()
      const session: JellyfinSession = {
        server: fake.server,
        serverId: 'galleon-self-test',
        userId: 'galleon-self-test',
        userName: 'galleon-self-test',
        token: fake.token
      }
      const info = jellyfinClientInfo(
        { deviceId: 'galleon-self-test', deviceName: 'Galleon self-test' },
        deps.version
      )
      const fetch = deps.fetch ?? nodeFetch
      const answer = await requestWatch(
        {
          session: () => session,
          info: () => info,
          reporter: (s, i) => new JellyfinPlayback(s, i, fetch),
          player,
          gameRunning: () => false
        },
        check.itemId,
        0
      )
      if (answer.kind === MPV_MISSING) return result('skip', {}, MPV_MISSING)
      if (answer.kind !== 'started') return result('fail', {}, `answered-${answer.kind}`)

      const askedAt = now()
      let sighting: WindowSighting | null = null
      while (!signal.aborted && seen.end === null && now() - askedAt < WINDOW_TIMEOUT_MS) {
        const group = seen.pid
        if (group !== null) sighting = (await look(() => windows.findWindow(group))) ?? sighting
        if (sighting?.focused) break
        await sleep(POLL_MS)
      }
      const windowMs = sighting?.focused ? now() - askedAt : null
      const early = seen.end !== null

      // Played only once mpv was seen in front; without that there is nothing to watch.
      const playUntil = windowMs === null ? now() : now() + playMs
      while (!signal.aborted && seen.end === null && now() < playUntil) await sleep(POLL_MS)

      const stopAt = now()
      await player.stop()
      while (seen.end === null && now() - stopAt < END_TIMEOUT_MS) await sleep(POLL_MS)
      let refocusMs: number | null = null
      if (seen.end !== null) {
        while (!signal.aborted && now() - stopAt < REFOCUS_MS) {
          if ((await look(() => windows.ownFocused())) === true) {
            refocusMs = now() - stopAt
            break
          }
          await sleep(POLL_MS)
        }
      }
      if (signal.aborted) return result('skip', {}, SKIP.aborted)

      const ended = seen.end
      const reports = fake.seen.reports
      const stalls = check.live ? await countStalls(home) : null
      const metrics: CheckResult['metrics'] = {
        windowMs,
        focused: sighting === null ? null : Number(sighting.focused),
        fullscreen:
          sighting === null || sighting.fullscreen === null ? null : Number(sighting.fullscreen),
        positionSeconds: ended?.positionSeconds ?? null,
        failed: ended === null ? null : Number(ended.failed),
        streams: fake.seen.streams,
        refused: fake.seen.refused,
        tokenInUrl: fake.seen.tokenInUrl,
        startReports: reports.filter((r) => r.route === 'start').length,
        stopReports: reports.filter((r) => r.route === 'stop').length,
        refocusMs,
        ...(check.live ? { stalls } : {})
      }
      const played = check.live ? playMs / 1000 / 2 : 0
      return result(
        'pass',
        metrics,
        failure(early, sighting, ended, fake, refocusMs, played) ??
          (check.live ? stallFailure(stalls) : null)
      )
    } finally {
      await open.player?.close()
      await open.windows?.close()
      await open.fake?.close()
      await rm(home, { recursive: true, force: true })
      if (madeSocketFolder) await rm(socketFolder, { recursive: true, force: true })
    }
  }
}

/** The folder of Galleon's own player's sockets, or null when it has none. */
function defaultSocketFolder(): string | null {
  const socket = mpvSocketPath(process.env, 0)
  return socket === null ? null : dirname(socket)
}

/** mpv's config folders in `home`: its own, and the one its Flatpak is given. */
function mpvConfigFolders(home: string): string[] {
  return [join(home, 'config', 'mpv'), join(home, '.var', 'app', MPV_FLATPAK, 'config', 'mpv')]
}

/** Has mpv keep its log, by a config only the check's mpv reads. */
async function keepLog(home: string): Promise<void> {
  for (const folder of mpvConfigFolders(home)) {
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'mpv.conf'), `log-file=~~/${MPV_LOG}\n`)
  }
}

/** How often mpv waited for the stream, or null when it kept no log. */
async function countStalls(home: string): Promise<number | null> {
  for (const folder of mpvConfigFolders(home)) {
    let text: string
    try {
      text = await readFile(join(folder, MPV_LOG), 'utf8')
    } catch {
      continue
    }
    return text.split('\n').filter((line) => STALL_LINE.test(line)).length
  }
  return null
}

function stallFailure(stalls: number | null): string | null {
  if (stalls === null) return 'no-log'
  return stalls > 0 ? 'stalled' : null
}

/**
 * mpv's environment: every folder it keeps things in under `home`. Flatpak
 * keeps an app's own folders under `HOME` too, so a Flatpak mpv is held there
 * as well, while it is still looked for where the owner installed it.
 */
export function mpvHome(home: string, flatpakUserDir: string): Record<string, string> {
  return {
    HOME: home,
    XDG_CONFIG_HOME: join(home, 'config'),
    XDG_DATA_HOME: join(home, 'data'),
    XDG_STATE_HOME: join(home, 'state'),
    XDG_CACHE_HOME: join(home, 'cache'),
    FLATPAK_USER_DIR: flatpakUserDir
  }
}

function defaultFlatpakUserDir(): string {
  return process.env.FLATPAK_USER_DIR || join(xdgDataHome(), 'flatpak')
}

/** Why the check fails, in the order a player would notice; null when it passes. */
function failure(
  early: boolean,
  sighting: WindowSighting | null,
  end: PlaybackEnd | null,
  fake: FakeJellyfin,
  refocusMs: number | null,
  playedSeconds: number
): string | null {
  if (early) return 'exited-early'
  if (!sighting) return 'no-window'
  if (!sighting.focused) return 'not-focused'
  if (sighting.fullscreen === false) return 'not-fullscreen'
  if (end === null) return 'not-stopped'
  if (end.failed) return 'playback-failed'
  if (fake.seen.tokenInUrl > 0) return 'token-in-url'
  if (fake.seen.streams === 0) return 'not-streamed'
  if (!(end.positionSeconds > playedSeconds)) return 'not-played'
  const routes = new Set(fake.seen.reports.map((r) => r.route))
  if (!routes.has('start') || !routes.has('stop')) return 'not-reported'
  if (refocusMs === null) return 'not-refocused'
  return null
}

/** A window list that cannot be read is the same as one that shows nothing yet. */
async function look<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read()
  } catch {
    return null
  }
}

function checkResult(
  check: WatchCheck,
  outcome: 'pass' | 'skip' | 'fail',
  metrics: CheckResult['metrics'],
  reason: string | null
): CheckResult {
  return {
    id: check.id,
    result: outcome === 'pass' && reason !== null ? 'fail' : outcome,
    metrics,
    thresholds:
      outcome === 'skip'
        ? {}
        : {
            windowMs: WINDOW_TIMEOUT_MS,
            refocusMs: REFOCUS_MS,
            tokenInUrl: 0,
            ...(check.live ? { stalls: 0 } : {})
          },
    reason,
    evidence: []
  }
}

/**
 * `WatchPlayDeps.player` on the device: a player made as `RomMixApp.watch`
 * is, whose mpv is spawned the same way, with its pid passed on.
 */
export function deviceWatchPlayer(reclaim: () => void): WatchPlayDeps['player'] {
  return (ended, started, env) =>
    new WatchPlayer(
      defaultPlayerDeps(
        (argv, item, socket, reporter) =>
          new MpvPlayback(argv, item, socket, {
            ...defaultPlaybackDeps(reporter, reclaim),
            spawn: (command) => {
              const child = spawnEmulator(command, env)
              if (child.pid !== undefined) started(child.pid)
              return child
            }
          }),
        ended
      )
    )
}
