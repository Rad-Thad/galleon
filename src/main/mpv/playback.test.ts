import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { signalProcessGroup } from '../host.ts'
import { connectMpv } from './ipc.ts'
import {
  mpvArguments,
  MpvPlayback,
  type MpvPlaybackDeps,
  type PlaybackEnd,
  type PlaybackReporter,
  type WatchItem
} from './playback.ts'

const FAKE_MPV = join(import.meta.dirname, 'fixtures', 'fake-mpv.mjs')

const made: string[] = []
const started: number[] = []
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
  // A test that failed part way must not leave its stand-in running.
  for (const pid of started) {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      // Already gone.
    }
  }
})

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-mpv-play-'))
  made.push(dir)
  return dir
}

interface Calls {
  reports: { kind: string; positionSeconds: number; paused?: boolean; failed?: boolean }[]
  focused: number
  signals: { pid: number; signal: string }[]
  spawned: number[]
}

function harness(
  mode: string,
  overrides: Partial<MpvPlaybackDeps> = {},
  reporter?: PlaybackReporter
): { deps: MpvPlaybackDeps; calls: Calls; argsFile: string; commandsFile: string } {
  const argsFile = join(scratch(), 'args.json')
  const commandsFile = join(scratch(), 'commands.jsonl')
  const calls: Calls = { reports: [], focused: 0, signals: [], spawned: [] }
  const deps: MpvPlaybackDeps = {
    // The stand-in in place of the program, started as mpv would be: its own
    // process group, its output piped.
    spawn: (argv) => {
      const child = spawn(process.execPath, [FAKE_MPV, ...argv.slice(1)], {
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          FAKE_MPV: mode,
          FAKE_MPV_ARGS: argsFile,
          FAKE_MPV_COMMANDS: commandsFile
        }
      })
      if (child.pid) {
        calls.spawned.push(child.pid)
        started.push(child.pid)
      }
      return child
    },
    connect: connectMpv,
    reporter: reporter ?? {
      started: async (r) => void calls.reports.push({ kind: 'started', ...r }),
      progress: async (r) => void calls.reports.push({ kind: 'progress', ...r }),
      stopped: async (r) => void calls.reports.push({ kind: 'stopped', ...r })
    },
    reclaimFocus: () => void calls.focused++,
    signalGroup: (pid, signal) => {
      calls.signals.push({ pid, signal })
      return signalProcessGroup(pid, signal)
    },
    progressMs: 20,
    stopGraceMs: 300,
    connectOptions: { attempts: 50, delayMs: 20 },
    ...overrides
  }
  return { deps, calls, argsFile, commandsFile }
}

/** Stands in for the server's token wherever it could leak. */
const TOKEN = 'tok3n-never-on-a-command-line'

const ITEM: WatchItem = {
  itemId: 'abc123',
  url: 'http://127.0.0.1:1/Videos/abc123/stream?static=true',
  headers: [`Authorization: MediaBrowser Client="Galleon", Token="${TOKEN}"`],
  resumeSeconds: 90
}

function commandsSent(file: string): unknown[][] {
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as unknown[])
}

/**
 * The warnings and errors the log wrote while `run` ran: those are the lines
 * that carry a cause, and stdout is the test runner's own channel.
 */
async function warned(run: () => Promise<void>): Promise<string> {
  const lines: string[] = []
  const err = process.stderr.write.bind(process.stderr)
  process.stderr.write = ((chunk: unknown): boolean => {
    lines.push(String(chunk))
    return true
  }) as typeof process.stderr.write
  try {
    await run()
  } finally {
    process.stderr.write = err
  }
  return lines.join('')
}

/** Polls until `done`, which the playback's callbacks make true. */
async function until(done: () => boolean): Promise<void> {
  while (!done()) await new Promise((resolve) => setTimeout(resolve, 10))
}

describe('a playback in mpv', () => {
  test('mpv starts full screen at the resume point, is reported, and stopping says where it stopped', async () => {
    const { deps, calls, argsFile, commandsFile } = harness('play')
    const playback = new MpvPlayback(['mpv'], ITEM, join(scratch(), 'mpv.sock'), deps)
    await until(() => calls.reports.some((r) => r.kind === 'progress'))
    await playback.stop()
    const end = await playback.ended

    assert.deepEqual(end, { itemId: 'abc123', positionSeconds: 102.5, failed: false })
    const args = JSON.parse(readFileSync(argsFile, 'utf8')) as string[]
    assert.ok(args.includes('--fullscreen'))
    assert.ok(args.includes('--start=90'))
    assert.ok(args.some((a) => a.startsWith('--input-ipc-server=')))
    assert.ok(args.includes('--idle=yes'))
    assert.ok(
      !args.some((a) => a.includes(TOKEN) || a.includes(ITEM.url)),
      'nothing to read off ps'
    )
    const sent = commandsSent(commandsFile)
    const headers = sent.findIndex((c) => c[0] === 'set_property')
    const load = sent.findIndex((c) => c[0] === 'loadfile')
    assert.deepEqual(sent[headers], ['set_property', 'http-header-fields', ITEM.headers])
    assert.deepEqual(sent[load], ['loadfile', ITEM.url, 'replace'])
    assert.ok(headers < load, 'the headers are in place before the stream is asked for')

    assert.equal(calls.reports[0].kind, 'started')
    const progress = calls.reports.find((r) => r.kind === 'progress')
    assert.equal(progress?.paused, true)
    assert.equal(progress?.positionSeconds, 102.5)
    assert.deepEqual(calls.reports.at(-1), {
      kind: 'stopped',
      itemId: 'abc123',
      playSessionId: playback.playSessionId,
      positionSeconds: 102.5,
      failed: false
    })
    assert.equal(calls.focused, 1)
    assert.deepEqual(calls.signals, [], 'a quit over IPC needs no signal')
  })

  test('a file mpv cannot play ends as failed at the resume point, with the screen given back', async () => {
    const { deps, calls } = harness('fail')
    const playback = new MpvPlayback(['mpv'], ITEM, join(scratch(), 'mpv.sock'), deps)
    const end = await playback.ended
    assert.deepEqual(end, { itemId: 'abc123', positionSeconds: 90, failed: true })
    assert.deepEqual(calls.reports, [], 'nothing started, so nothing is reported')
    assert.equal(calls.focused, 1)
    await playback.stop()
    assert.deepEqual(calls.signals, [], 'nothing to signal once it has gone')
  })

  test('an mpv that never opens its socket is signalled through its own recorded pid, and fails', async () => {
    const { deps, calls } = harness('nosocket', { connectOptions: { attempts: 3, delayMs: 20 } })
    const playback = new MpvPlayback(['mpv'], ITEM, join(scratch(), 'mpv.sock'), deps)
    const end = await playback.ended
    assert.equal(end.failed, true)
    assert.deepEqual(calls.signals, [{ pid: calls.spawned[0], signal: 'SIGTERM' }])
    assert.equal(calls.focused, 1)
  })

  test('an mpv that cannot be driven and ignores SIGTERM is killed, so the screen still comes back', async () => {
    const { deps, calls, argsFile } = harness('deaf')
    deps.connect = async () => {
      await until(() => existsSync(argsFile))
      throw new Error('no socket')
    }
    const playback = new MpvPlayback(['mpv'], ITEM, join(scratch(), 'mpv.sock'), deps)
    const end = await playback.ended
    assert.equal(end.failed, true)
    assert.deepEqual(calls.signals, [
      { pid: calls.spawned[0], signal: 'SIGTERM' },
      { pid: calls.spawned[0], signal: 'SIGKILL' }
    ])
    assert.equal(calls.focused, 1)
  })

  test('an mpv that quits at once is never signalled, however slow Jellyfin is to hear of it', async () => {
    const { deps, calls } = harness('play', { stopGraceMs: 100 })
    const reporter = deps.reporter
    const stopped = { at: 0 }
    deps.reporter = {
      ...reporter,
      // Slower than the grace twice over.
      stopped: async (r) => {
        await new Promise((resolve) => setTimeout(resolve, 300))
        stopped.at = Date.now()
        await reporter.stopped(r)
      }
    }
    const playback = new MpvPlayback(['mpv'], ITEM, join(scratch(), 'mpv.sock'), deps)
    await until(() => calls.reports.some((r) => r.kind === 'started'))
    await playback.stop()
    const end = await playback.ended
    assert.equal(end.failed, false)
    assert.deepEqual(calls.signals, [])
    assert.equal(calls.reports.at(-1)?.kind, 'stopped')
  })

  test('a progress report on its way is not overtaken by the stop report, and ticks behind it are skipped', async () => {
    const { deps, calls } = harness('play')
    const reporter = deps.reporter
    let progressCalls = 0
    deps.reporter = {
      ...reporter,
      progress: async (r) => {
        progressCalls++
        // Held across many ticks and past the quit.
        await new Promise((resolve) => setTimeout(resolve, 200))
        await reporter.progress(r)
      }
    }
    const playback = new MpvPlayback(['mpv'], ITEM, join(scratch(), 'mpv.sock'), deps)
    await until(() => progressCalls > 0)
    await playback.stop()
    await playback.ended
    assert.equal(progressCalls, 1)
    assert.deepEqual(
      calls.reports.map((r) => r.kind),
      ['started', 'progress', 'stopped']
    )
  })

  test('a window that cannot be focused still ends the playback', async () => {
    const { deps } = harness('fail', {
      reclaimFocus: () => {
        throw new Error('window destroyed')
      }
    })
    const playback = new MpvPlayback(['mpv'], ITEM, join(scratch(), 'mpv.sock'), deps)
    const end = await playback.ended
    assert.equal(end.failed, true)
  })

  test('an mpv that ignores quit is signalled after the grace, and that is not a failure', async () => {
    const { deps, calls } = harness('stuck')
    const playback = new MpvPlayback(['mpv'], ITEM, join(scratch(), 'mpv.sock'), deps)
    await until(() => calls.reports.some((r) => r.kind === 'started'))
    await playback.stop()
    const end = await playback.ended
    assert.equal(end.failed, false)
    assert.deepEqual(calls.signals, [{ pid: calls.spawned[0], signal: 'SIGTERM' }])
    assert.equal(calls.reports.at(-1)?.kind, 'stopped')
    assert.equal(calls.focused, 1)
  })

  test('a Jellyfin that cannot be told never stops the playback', async () => {
    const refuse = async (): Promise<void> => {
      throw new Error('server unreachable')
    }
    let tries = 0
    const { deps, calls } = harness(
      'play',
      {},
      {
        started: async () => {
          tries++
          await refuse()
        },
        progress: async () => {
          tries++
          await refuse()
        },
        stopped: refuse
      }
    )
    const playback = new MpvPlayback(['mpv'], ITEM, join(scratch(), 'mpv.sock'), deps)
    await until(() => tries >= 3)
    await playback.stop()
    const end = await playback.ended
    assert.deepEqual(end, { itemId: 'abc123', positionSeconds: 102.5, failed: false })
    assert.equal(calls.focused, 1)
  })

  test('a program that cannot be started fails and gives the screen back', async () => {
    const { deps, calls } = harness('play', {
      spawn: () =>
        spawn(join(scratch(), 'no-such-mpv'), [], {
          detached: true,
          stdio: ['ignore', 'pipe', 'pipe']
        })
    })
    const playback = new MpvPlayback(['mpv'], ITEM, join(scratch(), 'mpv.sock'), deps)
    const end = await playback.ended
    assert.deepEqual(end, { itemId: 'abc123', positionSeconds: 90, failed: true })
    assert.deepEqual(calls.signals, [])
    assert.equal(calls.focused, 1)
  })
})

describe("mpv's command line", () => {
  test('a resume point before the start is the start, and neither the URL nor a header is on it', () => {
    const args = mpvArguments(
      { itemId: 'x', url: '--script=evil.lua', headers: ['X-Secret: 1'], resumeSeconds: -5 },
      '/run/s'
    )
    assert.ok(args.includes('--start=0'))
    assert.ok(args.includes('--input-ipc-server=/run/s'))
    assert.ok(args.includes('--ytdl=no'), 'no URL is handed to youtube-dl')
    assert.ok(!args.some((a) => a.includes('evil') || a.includes('Secret')))
  })
})

describe('a stream mpv is sent over its socket', () => {
  test('a file that ends with an error is quit, ends as failed, and gives the screen back', async () => {
    const { deps, calls } = harness('unplayable')
    const playback = new MpvPlayback(['mpv'], ITEM, join(scratch(), 'mpv.sock'), deps)
    const end = await playback.ended
    assert.equal(end.failed, true)
    assert.deepEqual(calls.signals, [], 'mpv quit when told, with no signal')
    assert.equal(calls.reports.at(-1)?.kind, 'stopped')
    assert.equal(calls.reports.at(-1)?.failed, true)
    assert.equal(calls.focused, 1)
  })

  test('a redirect is part of the playback, which goes on until it is stopped', async () => {
    const { deps, calls } = harness('redirects')
    const playback = new MpvPlayback(['mpv'], ITEM, join(scratch(), 'mpv.sock'), deps)
    await until(() => calls.reports.some((r) => r.kind === 'progress'))
    assert.equal(calls.focused, 0, 'mpv is still playing')
    await playback.stop()
    const end = await playback.ended
    assert.equal(end.failed, false)
    assert.deepEqual(calls.signals, [])
    assert.equal(calls.focused, 1)
  })

  test('a file played to its end is quit, and that is not a failure', async () => {
    const { deps, calls } = harness('ends')
    const playback = new MpvPlayback(['mpv'], ITEM, join(scratch(), 'mpv.sock'), deps)
    const end = await playback.ended
    assert.equal(end.failed, false)
    assert.deepEqual(calls.signals, [])
    assert.equal(calls.focused, 1)
  })

  test('headers mpv refuses end the playback as failed, and the token reaches no log line', async () => {
    const { deps, calls } = harness('refuses')
    let end: PlaybackEnd | undefined
    const output = await warned(async () => {
      const playback = new MpvPlayback(['mpv'], ITEM, join(scratch(), 'mpv.sock'), deps)
      end = await playback.ended
    })
    assert.equal(end?.failed, true)
    assert.match(output, /mpv refused the stream/)
    assert.doesNotMatch(output, /no IPC with mpv/)
    assert.match(output, /property unavailable/)
    assert.ok(!output.includes(TOKEN), 'the token is in the log')
    assert.deepEqual(calls.reports, [], 'nothing played, so nothing is reported')
    assert.equal(calls.focused, 1)
  })
})
