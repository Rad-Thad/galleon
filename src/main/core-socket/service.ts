/**
 * The core socket as the main process runs it: what each command does, and the
 * state file kept beside it.
 *
 * Everything is read through one `observe`, so `status`, `quit-app` and the
 * state file answer from the same picture and cannot disagree about whether
 * Galleon is idle. See `busyReason` for the rule itself.
 */

import {
  isInProgress,
  type CoreDownload,
  type CorePauseResult,
  type CoreQuitEmulatorResult,
  type CoreResumeResult,
  type CoreStatus,
  type QuitRefusal,
  type SavesUploadState
} from '@shared/types'
import { log } from '../log.ts'
import {
  busyReason,
  idleState,
  removeIdleState,
  runtimeDir,
  writeIdleState,
  type ActivitySnapshot
} from './idlestate.ts'
import { startCoreSocket, type CoreHandler } from './server.ts'

/** What the main process can see, gathered fresh for every answer. */
export interface CoreObservation {
  connected: boolean
  /** The game being played, by RomM id, or null. */
  playing: number | null
  /** Its name, when `playing` names one. */
  playingName: string | null
  downloads: CoreDownload[]
  /** Games whose saves are waiting to go up. */
  pendingUploads: number[]
  /** Home's answer to whether every save this boot produced is on RomM. */
  savesUploaded: SavesUploadState
}

export function activityOf(observed: CoreObservation): ActivitySnapshot {
  return {
    gameRunning: observed.playing !== null,
    activeDownloads: observed.downloads.filter((row) => isInProgress(row.state)).length,
    pendingUploads: observed.pendingUploads.length
  }
}

export function coreStatus(observed: CoreObservation): CoreStatus {
  const busy = busyReason(activityOf(observed))
  return {
    connected: observed.connected,
    playing:
      observed.playing === null
        ? null
        : { romId: observed.playing, name: observed.playingName ?? '' },
    downloads: observed.downloads,
    pendingUploads: observed.pendingUploads,
    savesUploaded: observed.savesUploaded,
    idle: busy === null,
    busy
  }
}

export interface CoreHandlerDeps {
  observe: () => CoreObservation
  /** Start quitting Galleon. Called only once the answer has been given. */
  quitApp: () => void
  /**
   * Ask the running emulator to quit, the way holding Start does, and say
   * whether anything was running. See `Launcher.stop`.
   */
  quitEmulator: () => boolean
  /** Pause every transfer still moving; how many. See `DownloadManager.pauseAll`. */
  pauseDownloads: () => number
  /** Start every paused transfer again; how many. See `DownloadManager.resumePaused`. */
  resumeDownloads: () => Promise<number>
}

/**
 * Answer every command the socket knows.
 *
 * `quit-app` is refused with the reason whenever Galleon is not idle: the
 * device tests ask it to hand the screen over, and a game, a transfer or a save
 * still on its way up is never theirs to end. The quit itself waits a turn so
 * the client hears yes before the socket closes under it.
 *
 * `quit-emulator` is never forced: an emulator writes its save as it closes,
 * and a panel asking from outside cannot see whether it has finished. The
 * overlay's force button stays the person's to press. Nothing running is an
 * answer rather than an error, so a panel can ask without checking first.
 */
export function coreHandler(deps: CoreHandlerDeps): CoreHandler {
  return (request) => {
    switch (request.cmd) {
      case 'status':
        return { ok: true, result: coreStatus(deps.observe()) }
      case 'quit-app': {
        const busy: QuitRefusal | null = busyReason(activityOf(deps.observe()))
        if (busy) return { ok: false, error: busy }
        setImmediate(deps.quitApp)
        return { ok: true, result: { quitting: true } }
      }
      case 'quit-emulator': {
        const result: CoreQuitEmulatorResult = { stopping: deps.quitEmulator() }
        return { ok: true, result }
      }
      case 'pause-downloads': {
        const result: CorePauseResult = { paused: deps.pauseDownloads() }
        return { ok: true, result }
      }
      case 'resume-downloads':
        return deps.resumeDownloads().then((resumed): { ok: true; result: CoreResumeResult } => ({
          ok: true,
          result: { resumed }
        }))
    }
  }
}

/**
 * How often the state file is written again while nothing changes.
 *
 * The bridge judges the file by its age, so a quiet Galleon has to keep
 * touching it; well inside the bridge's limit so a slow tick is not read as a
 * Galleon that has gone.
 */
export const STATE_REFRESH_MS = 10_000

/** The id Steam started Galleon under, in the order armada's launcher reads them. */
export function steamAppIdOf(env: NodeJS.ProcessEnv): string | null {
  return env.STEAM_COMPAT_APP_ID || env.SteamAppId || env.SteamGameId || null
}

export interface CoreService {
  /** Write the state file now if whether Galleon is idle has changed. */
  refresh: () => void
  /** Stop the socket and the refresh, and remove both files. */
  close: () => Promise<void>
}

export interface CoreServiceOptions extends CoreHandlerDeps {
  env: NodeJS.ProcessEnv
  now?: () => Date
}

/**
 * Start the socket and the state file, or return null without a runtime
 * directory to put them in.
 *
 * The socket first: a second Galleon in the same session (another home, so the
 * single-instance lock does not catch it) finds the socket taken and gives up
 * before it can overwrite the first one's state file. That case throws
 * `CoreSocketInUseError`.
 */
export async function startCoreService(options: CoreServiceOptions): Promise<CoreService | null> {
  const dir = runtimeDir(options.env)
  if (!dir) return null
  const now = options.now ?? (() => new Date())
  const steamAppId = steamAppIdOf(options.env)
  const socket = await startCoreSocket(dir, coreHandler(options))

  let lastIdle: boolean | null = null
  // A download can finish after the close, and a file written then would say
  // idle about a Galleon that is no longer there to be asked to quit.
  let closed = false
  const write = (): void => {
    if (closed) return
    try {
      const state = idleState(activityOf(options.observe()), steamAppId, now())
      writeIdleState(dir, state)
      lastIdle = state.idle
    } catch (cause) {
      // The next tick tries again; until then the file ages, and an old file
      // is one the bridge already reads as not idle.
      log.warn('core', 'could not write the idle state file', {
        reason: (cause as Error).message
      })
    }
  }
  write()
  const timer = setInterval(write, STATE_REFRESH_MS)
  timer.unref()

  return {
    refresh: () => {
      const idle = busyReason(activityOf(options.observe())) === null
      if (idle !== lastIdle) write()
    },
    close: async () => {
      closed = true
      clearInterval(timer)
      await socket.close()
      removeIdleState(dir)
    }
  }
}
