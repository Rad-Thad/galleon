import { EventEmitter } from 'node:events'
import { connect, type Socket } from 'node:net'
import { join } from 'node:path'
import { log } from '../log.ts'

/**
 * mpv's JSON IPC (`--input-ipc-server`): one JSON object per line each way.
 * A command carries a `request_id` its reply repeats, and everything else mpv
 * writes is an event, a property it was asked to observe among them. Replies
 * and events interleave, so a reply is matched by its id, never by order.
 */

/** mpv's answer to a command that did not succeed, with mpv's own reason. */
export class MpvCommandError extends Error {
  constructor(
    readonly command: readonly unknown[],
    readonly reason: string
  ) {
    super(`mpv refused ${String(command[0])}: ${reason}`)
    this.name = 'MpvCommandError'
  }
}

/** An event line from mpv: `end-file`, `property-change`, `shutdown`, and so on. */
export interface MpvEvent {
  event: string
  [key: string]: unknown
}

interface Pending {
  command: readonly unknown[]
  resolve: (data: unknown) => void
  reject: (error: Error) => void
}

export interface MpvIpcEvents {
  event: [MpvEvent]
  /** A property asked for through `observe`, each time it changes. */
  property: [name: string, value: unknown]
  /** The socket is gone: mpv quit, or was killed. */
  close: []
}

/** One connection to one mpv. */
export class MpvIpc extends EventEmitter<MpvIpcEvents> {
  private nextId = 1
  private readonly pending = new Map<number, Pending>()
  private buffered = ''
  private closed = false

  constructor(private readonly socket: Socket) {
    super()
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => this.read(chunk))
    // A socket error is followed by its close, which is what callers wait on.
    socket.on('error', (cause) => log.debug('watch', 'the mpv socket erred', { cause }))
    socket.on('close', () => this.ended())
  }

  /** Sends a command, resolving with mpv's `data` once it answers `success`. */
  command(...command: unknown[]): Promise<unknown> {
    if (this.closed) return Promise.reject(new MpvCommandError(command, 'closed'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { command, resolve, reject })
      this.socket.write(`${JSON.stringify({ command, request_id: id })}\n`)
    })
  }

  /** Asks mpv to report `name` whenever it changes, as `property` events. */
  observe(name: string): Promise<unknown> {
    return this.command('observe_property', this.nextId, name)
  }

  /** Closes this end; mpv itself is left to whoever started it. */
  close(): void {
    this.socket.end()
  }

  private read(chunk: string): void {
    this.buffered += chunk
    let newline = this.buffered.indexOf('\n')
    while (newline !== -1) {
      const line = this.buffered.slice(0, newline).trim()
      this.buffered = this.buffered.slice(newline + 1)
      if (line) this.line(line)
      newline = this.buffered.indexOf('\n')
    }
  }

  private line(line: string): void {
    let message: unknown
    try {
      message = JSON.parse(line)
    } catch {
      log.debug('watch', 'mpv wrote a line that is not JSON', { length: line.length })
      return
    }
    if (typeof message !== 'object' || message === null) return
    const m = message as Record<string, unknown>
    if (typeof m.event === 'string') {
      const event = m as MpvEvent
      this.emit('event', event)
      if (event.event === 'property-change' && typeof event.name === 'string') {
        this.emit('property', event.name, event.data)
      }
      return
    }
    if (typeof m.request_id !== 'number') return
    const pending = this.pending.get(m.request_id)
    if (!pending) return
    this.pending.delete(m.request_id)
    if (m.error === 'success') pending.resolve(m.data)
    else pending.reject(new MpvCommandError(pending.command, String(m.error)))
  }

  private ended(): void {
    if (this.closed) return
    this.closed = true
    for (const pending of this.pending.values()) {
      pending.reject(new MpvCommandError(pending.command, 'closed'))
    }
    this.pending.clear()
    this.emit('close')
  }
}

/**
 * The folder under `XDG_RUNTIME_DIR` that holds the sockets: one folder of
 * Galleon's own, so a Flatpak mpv can be let into it (`xdg-run/<folder>`)
 * without being let into the rest of the user's runtime files.
 */
export const MPV_SOCKET_FOLDER = 'galleon-mpv'

/**
 * Where one playback's socket goes: under `XDG_RUNTIME_DIR`, which only this
 * user can enter and which the session clears, so no other user can drive the
 * player and no socket outlives the login. Null without one, as the sockets
 * would otherwise land somewhere shared.
 */
export function mpvSocketPath(
  env: Readonly<Record<string, string | undefined>>,
  playback: number,
  pid: number = process.pid
): string | null {
  const runtime = env.XDG_RUNTIME_DIR
  if (!runtime || !runtime.startsWith('/')) return null
  return join(runtime, MPV_SOCKET_FOLDER, `${pid}-${playback}.sock`)
}

export interface ConnectOptions {
  /** How many times to try before giving up; at least once. */
  attempts: number
  /** Between tries. */
  delayMs: number
  /** Stops the tries, as when mpv has already exited; rejects with its reason. */
  signal?: AbortSignal
}

/** mpv makes its socket a moment after it starts, so the first tries may find nothing. */
export const CONNECT_DEFAULTS: ConnectOptions = { attempts: 50, delayMs: 100 }

/** Connects to mpv's socket once it is there, or rejects with the last failure. */
export async function connectMpv(
  path: string,
  options: ConnectOptions = CONNECT_DEFAULTS
): Promise<MpvIpc> {
  let last: unknown = null
  for (let attempt = 0; attempt < Math.max(1, options.attempts); attempt++) {
    options.signal?.throwIfAborted()
    try {
      return new MpvIpc(await openSocket(path))
    } catch (cause) {
      last = cause
    }
    await new Promise((resolve) => setTimeout(resolve, options.delayMs))
  }
  throw last
}

function openSocket(path: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect(path)
    socket.once('connect', () => {
      socket.off('error', reject)
      resolve(socket)
    })
    socket.once('error', reject)
  })
}
