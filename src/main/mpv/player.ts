import { mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { log } from '../log.ts'
import { writeMpvControls } from './controls.ts'
import { findMpv, MPV_FLATPAK, MPV_MISSING, type MpvFound, type MpvProgram } from './find.ts'
import { MPV_SOCKET_FOLDER, mpvSocketPath } from './ipc.ts'
import type { PlaybackEnd, PlaybackReporter, WatchItem } from './playback.ts'

/**
 * Watch's player: what the IPC layer asks to play, one item at a time.
 *
 * Two mpv windows at once would fight over the screen, and the second would
 * be a window Galleon maps while something else plays, so a request while one
 * plays is refused rather than queued or swapped in.
 */

/** A playback as the player needs it; `MpvPlayback` is one. */
export interface RunningPlayback {
  readonly ended: Promise<PlaybackEnd>
  stop(): Promise<void>
}

/** What asking to play answers. */
export type PlayAnswer = { kind: 'started' } | { kind: typeof MPV_MISSING } | { kind: 'busy' }

export interface WatchPlayerDeps {
  find: () => Promise<MpvFound>
  /** Where playback `n`'s socket goes, or null when there is nowhere private. */
  socketPath: (playback: number) => string | null
  /** Makes the folder the socket goes in, for this user only. */
  makeSocketFolder: (path: string) => Promise<void>
  /** Writes the pad's controls into the socket's folder; answers mpv's arguments for them. */
  writeControls: (folder: string) => Promise<readonly string[]>
  start: (
    argv: readonly string[],
    item: WatchItem,
    socketPath: string,
    reporter: PlaybackReporter
  ) => RunningPlayback
  /** Told once per playback, after the screen is Galleon's again. */
  ended: (end: PlaybackEnd) => void
}

/** Thrown when there is no private place for the socket; see `mpvSocketPath`. */
export class NoRuntimeFolderError extends Error {
  constructor() {
    super('There is no private runtime folder for the player to listen in.')
    this.name = 'NoRuntimeFolderError'
  }
}

/**
 * The argv to start mpv with. A Flatpak mpv cannot see the host's runtime
 * folder, so it is let into the socket's folder alone, by the name Flatpak
 * gives that folder inside every sandbox.
 */
export function mpvCommand(program: MpvProgram): string[] {
  if (program.kind === 'path') return [...program.argv]
  return ['flatpak', 'run', `--filesystem=xdg-run/${MPV_SOCKET_FOLDER}`, MPV_FLATPAK]
}

export function defaultPlayerDeps(
  start: WatchPlayerDeps['start'],
  ended: WatchPlayerDeps['ended'],
  env: Readonly<Record<string, string | undefined>> = process.env
): WatchPlayerDeps {
  return {
    find: () => findMpv(),
    socketPath: (n) => mpvSocketPath(env, n),
    makeSocketFolder: async (path) => {
      await mkdir(path, { recursive: true, mode: 0o700 })
    },
    writeControls: writeMpvControls,
    start,
    ended
  }
}

export class WatchPlayer {
  private current: RunningPlayback | null = null
  /** Held from the request until the playback has ended, across every await between. */
  private busy = false
  private count = 0
  /** Set when Galleon is going; see `close`. */
  private closed = false

  constructor(private readonly deps: WatchPlayerDeps) {}

  get playing(): boolean {
    return this.busy
  }

  /** `reporter` is told about this playback alone, so each is reported to the session it was asked from. */
  async play(item: WatchItem, reporter: PlaybackReporter): Promise<PlayAnswer> {
    if (this.busy || this.closed) return { kind: 'busy' }
    this.busy = true
    let playback: RunningPlayback
    try {
      const found = await this.deps.find()
      if (found.kind !== 'found') {
        this.busy = false
        return { kind: MPV_MISSING }
      }
      const socket = this.deps.socketPath(++this.count)
      if (socket === null) throw new NoRuntimeFolderError()
      const folder = dirname(socket)
      await this.deps.makeSocketFolder(folder)
      const controls = await this.deps.writeControls(folder)
      // mpv is in a process group of its own and would outlive a Galleon
      // that began closing while it was being looked for.
      if (this.closed) {
        this.busy = false
        return { kind: 'busy' }
      }
      playback = this.deps.start(
        [...mpvCommand(found.program), ...controls],
        item,
        socket,
        reporter
      )
    } catch (cause) {
      this.busy = false
      throw cause
    }
    this.current = playback
    void playback.ended.then((end) => {
      this.current = null
      this.busy = false
      try {
        this.deps.ended(end)
      } catch (cause) {
        log.warn('watch', 'the end of a playback could not be passed on', { cause })
      }
    })
    return { kind: 'started' }
  }

  /** Stops what is playing; its end is told through `ended` as any other. */
  async stop(): Promise<void> {
    await this.current?.stop()
  }

  /** Stops what is playing and starts nothing more, for when Galleon is going. */
  async close(): Promise<void> {
    this.closed = true
    await this.stop()
  }
}
