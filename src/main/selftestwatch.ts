import { spawnEmulator } from './childenv.ts'
import type { JellyfinFetch, JellyfinSession } from './jellyfin/auth.ts'
import { JellyfinPlayback } from './jellyfin/playback.ts'
import { MPV_MISSING } from './mpv/find.ts'
import { defaultPlaybackDeps, MpvPlayback, type PlaybackEnd } from './mpv/playback.ts'
import { defaultPlayerDeps, WatchPlayer } from './mpv/player.ts'
import { FAKE_ITEM_ID, startFakeJellyfin, type FakeJellyfin } from './selftestfakejellyfin.ts'
import type { CheckResult, Scenario } from './selftest.ts'
import { SKIP } from './selftest.ts'
import type { CycleWindows } from './selftestemulators.ts'
import { POLL_MS, REFOCUS_MS, WINDOW_TIMEOUT_MS, type WindowSighting } from './selftestlaunch.ts'
import { jellyfinClientInfo, nodeFetch, requestWatch } from './watch.ts'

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
 */

export const WATCH_PLAY_CHECK = 'watch.play'

/**
 * How long the clip plays before it is stopped: long enough that a position
 * past the start shows it played, short beside the run's budget.
 */
export const PLAY_MS = 5000

/**
 * How long a stop has to end the playback, the reports after it included.
 * Past it the player is closed, which stops mpv by its group.
 */
export const END_TIMEOUT_MS = 30_000

/** The player the check plays through; see `deviceWatchPlayer`. */
export type CheckPlayer = Pick<WatchPlayer, 'play' | 'stop' | 'close'>

export interface WatchPlayDeps {
  /**
   * A player whose ends go to `ended`, and which tells `started` the pid of
   * each mpv it starts, the leader of the group its window is looked for in.
   */
  player: (ended: (end: PlaybackEnd) => void, started: (pid: number) => void) => CheckPlayer
  windows: () => Pick<CycleWindows, 'findWindow' | 'ownFocused' | 'markPresent' | 'close'>
  version: string
  fakeJellyfin?: () => Promise<FakeJellyfin>
  fetch?: JellyfinFetch
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  playMs?: number
}

export function watchPlayScenario(deps: WatchPlayDeps): Scenario {
  const now = deps.now ?? Date.now
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  const playMs = deps.playMs ?? PLAY_MS
  return async ({ signal }) => {
    const fake = await (deps.fakeJellyfin ?? startFakeJellyfin)()
    // Set from the player's callbacks, so read through these rather than narrowed.
    const seen: { end: PlaybackEnd | null; pid: number | null } = { end: null, pid: null }
    const player = deps.player(
      (e) => void (seen.end ??= e),
      (p) => void (seen.pid ??= p)
    )
    const windows = deps.windows()
    try {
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
        FAKE_ITEM_ID,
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
        refocusMs
      }
      return result('pass', metrics, failure(early, sighting, ended, fake, refocusMs))
    } finally {
      await player.close()
      await windows.close()
      await fake.close()
    }
  }
}

/** Why the check fails, in the order a player would notice; null when it passes. */
function failure(
  early: boolean,
  sighting: WindowSighting | null,
  end: PlaybackEnd | null,
  fake: FakeJellyfin,
  refocusMs: number | null
): string | null {
  if (early) return 'exited-early'
  if (!sighting) return 'no-window'
  if (!sighting.focused) return 'not-focused'
  if (sighting.fullscreen === false) return 'not-fullscreen'
  if (end === null) return 'not-stopped'
  if (end.failed) return 'playback-failed'
  if (fake.seen.tokenInUrl > 0) return 'token-in-url'
  if (fake.seen.streams === 0) return 'not-streamed'
  if (!(end.positionSeconds > 0)) return 'not-played'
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

function result(
  outcome: 'pass' | 'skip' | 'fail',
  metrics: CheckResult['metrics'],
  reason: string | null
): CheckResult {
  return {
    id: WATCH_PLAY_CHECK,
    result: outcome === 'pass' && reason !== null ? 'fail' : outcome,
    metrics,
    thresholds:
      outcome === 'skip'
        ? {}
        : { windowMs: WINDOW_TIMEOUT_MS, refocusMs: REFOCUS_MS, tokenInUrl: 0 },
    reason,
    evidence: []
  }
}

/**
 * `WatchPlayDeps.player` on the device: a player made as `RomMixApp.watch`
 * is, whose mpv is spawned the same way, with its pid passed on.
 */
export function deviceWatchPlayer(reclaim: () => void): WatchPlayDeps['player'] {
  return (ended, started) =>
    new WatchPlayer(
      defaultPlayerDeps(
        (argv, item, socket, reporter) =>
          new MpvPlayback(argv, item, socket, {
            ...defaultPlaybackDeps(reporter, reclaim),
            spawn: (command) => {
              const child = spawnEmulator(command)
              if (child.pid !== undefined) started(child.pid)
              return child
            }
          }),
        ended
      )
    )
}
