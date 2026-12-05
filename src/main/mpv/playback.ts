import type { ChildProcess } from 'node:child_process'
import { spawnEmulator } from '../childenv.ts'
import { signalProcessGroup } from '../host.ts'
import { newPlaySessionId, type PlaybackReport } from '../jellyfin/playback.ts'
import { log } from '../log.ts'
import {
  CONNECT_DEFAULTS,
  connectMpv,
  MpvCommandError,
  type ConnectOptions,
  type MpvIpc
} from './ipc.ts'

/**
 * One Watch playback in mpv, from start to the screen coming back.
 *
 * mpv is started like an emulator: Galleon's own child, in a process group of
 * its own, so gamescope gives it focus and Galleon maps no window while it
 * plays. It is driven only over its IPC socket, and only the pid recorded
 * here is ever signalled.
 */

/** What to play. */
export interface WatchItem {
  itemId: string
  /** The stream mpv opens; it carries no credential, which goes in `headers`. */
  url: string
  /** HTTP header lines mpv sends with every request for the stream. */
  headers: readonly string[]
  /** Where the server says it resumes. */
  resumeSeconds: number
}

/** Where a playback stopped, for the renderer. */
export interface PlaybackEnd {
  itemId: string
  positionSeconds: number
  /** Ended because it broke, not because the player stopped it or it reached the end. */
  failed: boolean
}

/** The server's side of a playback; `JellyfinPlayback` is one. */
export interface PlaybackReporter {
  started(report: PlaybackReport): Promise<void>
  progress(report: PlaybackReport & { paused: boolean }): Promise<void>
  stopped(report: PlaybackReport & { failed?: boolean }): Promise<void>
}

export interface MpvPlaybackDeps {
  /** Starts the program as a child in its own process group. */
  spawn: (argv: readonly string[]) => ChildProcess
  connect: (path: string, options: ConnectOptions) => Promise<MpvIpc>
  reporter: PlaybackReporter
  /** Gives Galleon's window the focus back once mpv has gone. */
  reclaimFocus: () => void
  signalGroup: (pid: number, signal: NodeJS.Signals) => boolean
  /** Between progress reports. */
  progressMs: number
  /** How long mpv has to quit when asked before it is signalled. */
  stopGraceMs: number
  connectOptions: ConnectOptions
}

/** Jellyfin's own clients report progress about this often. */
export const PROGRESS_MS = 10_000

/** mpv quits at once when asked; one that does not is stuck. */
export const STOP_GRACE_MS = 3_000

export function defaultPlaybackDeps(
  reporter: PlaybackReporter,
  reclaimFocus: () => void
): MpvPlaybackDeps {
  return {
    spawn: (argv) => spawnEmulator(argv),
    connect: connectMpv,
    reporter,
    reclaimFocus,
    signalGroup: signalProcessGroup,
    progressMs: PROGRESS_MS,
    stopGraceMs: STOP_GRACE_MS,
    connectOptions: CONNECT_DEFAULTS
  }
}

/**
 * mpv's command line: full screen, at the resume point, listening on the
 * socket, and idle until it is told what to open. The stream and its headers
 * are sent over the socket instead, because a command line can be read by
 * any process on the device, and the headers carry the server's token.
 */
export function mpvArguments(item: WatchItem, socketPath: string): string[] {
  const start = Math.max(0, item.resumeSeconds)
  return [
    '--fullscreen',
    '--no-terminal',
    '--idle=yes',
    // A Jellyfin stream is a plain file; without this mpv may hand a URL it
    // recognises to youtube-dl, a program Galleon neither ships nor vouches for.
    '--ytdl=no',
    `--start=${start}`,
    `--input-ipc-server=${socketPath}`
  ]
}

/**
 * mpv's refusal of a command whose arguments carry a credential. The error
 * mpv's client raises keeps the whole command, and a logged error must never
 * hold the token.
 */
export class MpvLoadError extends Error {
  constructor(readonly reason: string) {
    super(`mpv could not open the stream: ${reason}`)
    this.name = 'MpvLoadError'
  }
}

/**
 * mpv's exit codes for a file that could not be played, or for an error
 * starting or stopping; a quit, a signal and the end of the file are not
 * failures.
 */
const FAILED_EXIT_CODES = new Set([1, 2, 3])

/** The last lines mpv wrote, kept to say why a playback broke. */
const TAIL_LINES = 20

export class MpvPlayback {
  readonly playSessionId = newPlaySessionId()
  /** Resolves once mpv has exited and the screen is Galleon's again; never rejects. */
  readonly ended: Promise<PlaybackEnd>
  private readonly child: ChildProcess
  private readonly pid: number | null
  private ipc: MpvIpc | null = null
  private position: number
  private paused = false
  /** Settles when the process has gone, with whether it broke. */
  private readonly exit: Promise<boolean>
  private exited = false
  private reportedStart = false
  /** The progress report on its way, which the stop report must not overtake. */
  private progressSent: Promise<void> = Promise.resolve()
  private progressing = false
  private readonly tail: string[] = []

  constructor(
    program: readonly string[],
    private readonly item: WatchItem,
    socketPath: string,
    private readonly deps: MpvPlaybackDeps
  ) {
    this.position = Math.max(0, item.resumeSeconds)
    this.child = deps.spawn([...program, ...mpvArguments(item, socketPath)])
    this.pid = this.child.pid ?? null
    this.keepTail(this.child.stdout)
    this.keepTail(this.child.stderr)
    log.info('watch', 'mpv started', { pid: this.pid, itemId: item.itemId })
    this.exit = new Promise<boolean>((resolve) => {
      this.child.once('error', (cause) => {
        log.warn('watch', 'mpv could not be started', { cause })
        resolve(true)
      })
      this.child.once('exit', (code, signal) => {
        log.info('watch', 'mpv exited', { pid: this.pid, code, signal })
        resolve(code !== null && FAILED_EXIT_CODES.has(code))
      })
    }).then((failed) => {
      this.exited = true
      return failed
    })
    this.ended = this.run(socketPath)
  }

  /** Asks mpv to quit, and signals its group if it has not within the grace. */
  async stop(): Promise<void> {
    if (this.exited) return
    // Not awaited: a stuck mpv never answers, and the grace covers that.
    void this.ipc?.command('quit').catch(() => undefined)
    if (await this.goneWithinGrace()) return
    log.warn('watch', 'mpv did not quit when asked', { pid: this.pid })
    await this.terminate()
  }

  /**
   * Signals mpv's group, then kills it if it outlives the grace. The process
   * itself is waited on, never the reports after it, so a slow server cannot
   * make an mpv that has already gone look stuck, and a group whose leader
   * has gone is never signalled.
   */
  private async terminate(): Promise<void> {
    if (this.exited || this.pid === null) return
    this.deps.signalGroup(this.pid, 'SIGTERM')
    if (await this.goneWithinGrace()) return
    if (!this.exited) this.deps.signalGroup(this.pid, 'SIGKILL')
  }

  private goneWithinGrace(): Promise<boolean> {
    return Promise.race([
      this.exit.then(() => true),
      delay(this.deps.stopGraceMs).then(() => false)
    ])
  }

  private async run(socketPath: string): Promise<PlaybackEnd> {
    const exit = this.exit
    const gone = new AbortController()
    void exit.then(() => gone.abort())
    let failed: boolean
    try {
      this.ipc = await this.deps.connect(socketPath, {
        ...this.deps.connectOptions,
        signal: gone.signal
      })
      failed = await this.drive(this.ipc, exit)
    } catch (cause) {
      // mpv that quit before it could be driven ended as its exit says; one
      // still running that cannot be driven is stopped, and has failed.
      const running = !this.exited
      if (cause instanceof MpvLoadError) {
        log.warn('watch', 'mpv refused the stream', { reason: cause.reason, running })
      } else {
        log.warn('watch', 'no IPC with mpv', { cause, running })
      }
      if (running) await this.terminate()
      const exitFailed = await exit
      failed = running || exitFailed
    } finally {
      this.ipc?.close()
    }

    if (failed) log.warn('watch', 'mpv stopped with an error', { lines: this.tail })
    if (this.reportedStart) {
      await this.progressSent
      await this.report(() => this.deps.reporter.stopped({ ...this.snapshot(), failed }))
    }
    try {
      this.deps.reclaimFocus()
    } catch (cause) {
      log.warn('watch', 'the window could not be given the focus back', { cause })
    }
    return { itemId: this.item.itemId, positionSeconds: this.position, failed }
  }

  private async drive(ipc: MpvIpc, exit: Promise<boolean>): Promise<boolean> {
    // mpv is idle, so a file that ends, by its end or by an error, would
    // leave it running with nothing to show; it is told to quit instead.
    let unplayable = false
    ipc.on('event', (event) => {
      if (event.event !== 'end-file') return
      // A redirect is mpv moving on to the file a playlist or redirect named,
      // which is still this playback.
      if (event.reason === 'redirect') return
      if (event.reason === 'error') unplayable = true
      log.info('watch', 'mpv finished the file', { reason: event.reason })
      void this.stop()
    })
    ipc.on('property', (name, value) => {
      if (name === 'time-pos' && typeof value === 'number' && Number.isFinite(value)) {
        this.position = Math.max(0, value)
      } else if (name === 'pause' && typeof value === 'boolean') {
        this.paused = value
      }
    })
    await ipc.observe('time-pos')
    await ipc.observe('pause')
    await this.load(ipc)
    this.reportedStart = true
    await this.report(() => this.deps.reporter.started(this.snapshot()))
    const timer = setInterval(() => {
      // A tick while the last report is still on its way is skipped, so a
      // slow server is never sent a queue of stale positions.
      if (this.progressing) return
      this.progressing = true
      this.progressSent = this.report(() =>
        this.deps.reporter.progress({ ...this.snapshot(), paused: this.paused })
      ).finally(() => (this.progressing = false))
    }, this.deps.progressMs)
    try {
      return (await exit) || unplayable
    } finally {
      clearInterval(timer)
    }
  }

  private async load(ipc: MpvIpc): Promise<void> {
    try {
      await ipc.command('set_property', 'http-header-fields', [...this.item.headers])
      await ipc.command('loadfile', this.item.url, 'replace')
    } catch (cause) {
      const reason = cause instanceof MpvCommandError ? cause.reason : 'closed'
      throw new MpvLoadError(reason)
    }
  }

  private snapshot(): PlaybackReport {
    return {
      itemId: this.item.itemId,
      playSessionId: this.playSessionId,
      positionSeconds: this.position
    }
  }

  /** A server that cannot be told never stops the playback. */
  private async report(send: () => Promise<void>): Promise<void> {
    try {
      await send()
    } catch (cause) {
      log.warn('watch', 'Jellyfin was not told about the playback', { cause })
    }
  }

  private keepTail(stream: NodeJS.ReadableStream | null): void {
    if (!stream) return
    stream.setEncoding('utf8')
    stream.on('data', (chunk: string) => {
      for (const line of chunk.split('\n')) {
        if (!line) continue
        this.tail.push(line)
        if (this.tail.length > TAIL_LINES) this.tail.shift()
      }
    })
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms).unref())
}
