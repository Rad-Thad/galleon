import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { signalProcessGroup } from '../host.ts'
import { controlArguments, INPUT_FILE, inputConf } from './controls.ts'
import { MPV_FLATPAK, MPV_MISSING, MPV_PATH, type MpvFound } from './find.ts'
import { connectMpv, MPV_SOCKET_FOLDER } from './ipc.ts'
import { MpvPlayback, type PlaybackEnd, type PlaybackReporter, type WatchItem } from './playback.ts'
import {
  defaultPlayerDeps,
  mpvCommand,
  NoRuntimeFolderError,
  WatchPlayer,
  type RunningPlayback,
  type WatchPlayerDeps
} from './player.ts'

const FAKE_MPV = join(import.meta.dirname, 'fixtures', 'fake-mpv.mjs')

const made: string[] = []
const started: number[] = []
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
  for (const pid of started) {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      // Already gone.
    }
  }
})

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-mpv-player-'))
  made.push(dir)
  return dir
}

const ITEM: WatchItem = {
  itemId: 'abc123',
  url: 'http://127.0.0.1:1/clip.mkv',
  headers: [],
  resumeSeconds: 90
}
const SILENT: PlaybackReporter = {
  started: async () => {},
  progress: async () => {},
  stopped: async () => {}
}
const AT_PATH: MpvFound = { kind: 'found', program: { kind: 'path', argv: [MPV_PATH] } }

/** A playback the test ends by hand. */
function manual(): RunningPlayback & { finish: (end: PlaybackEnd) => void; stops: number } {
  let finish!: (end: PlaybackEnd) => void
  const ended = new Promise<PlaybackEnd>((resolve) => (finish = resolve))
  const playback = {
    ended,
    finish,
    stops: 0,
    stop: async () => {
      playback.stops++
    }
  }
  return playback
}

function deps(overrides: Partial<WatchPlayerDeps> = {}): WatchPlayerDeps & {
  starts: { argv: readonly string[]; socket: string }[]
  folders: string[]
  ends: PlaybackEnd[]
} {
  const starts: { argv: readonly string[]; socket: string }[] = []
  const folders: string[] = []
  const ends: PlaybackEnd[] = []
  return {
    starts,
    folders,
    ends,
    find: async () => AT_PATH,
    socketPath: (n) => `/run/user/1000/${MPV_SOCKET_FOLDER}/1-${n}.sock`,
    makeSocketFolder: async (path) => void folders.push(path),
    writeControls: async (folder) => [`--controls-in=${folder}`],
    start: (argv, _item, socket) => {
      starts.push({ argv, socket })
      return manual()
    },
    ended: (end) => void ends.push(end),
    ...overrides
  }
}

async function until(done: () => boolean): Promise<void> {
  while (!done()) await new Promise((resolve) => setTimeout(resolve, 10))
}

describe('Watch player', () => {
  test('with no mpv, nothing is started, no folder is made, and the answer is mpv-missing', async () => {
    const d = deps({ find: async () => ({ kind: MPV_MISSING }) })
    const player = new WatchPlayer(d)
    assert.deepEqual(await player.play(ITEM, SILENT), { kind: MPV_MISSING })
    assert.deepEqual(d.starts, [])
    assert.deepEqual(d.folders, [])
    assert.equal(player.playing, false)
  })

  test('the mpv in /usr/bin is started on a socket in its own folder', async () => {
    const d = deps()
    const player = new WatchPlayer(d)
    assert.deepEqual(await player.play(ITEM, SILENT), { kind: 'started' })
    assert.deepEqual(d.starts, [
      {
        argv: [MPV_PATH, `--controls-in=/run/user/1000/${MPV_SOCKET_FOLDER}`],
        socket: `/run/user/1000/${MPV_SOCKET_FOLDER}/1-1.sock`
      }
    ])
    assert.deepEqual(d.folders, [`/run/user/1000/${MPV_SOCKET_FOLDER}`])
  })

  test('the Flatpak mpv is let into the socket folder and nothing else', () => {
    assert.deepEqual(mpvCommand({ kind: 'flatpak', argv: ['flatpak', 'run', MPV_FLATPAK] }), [
      'flatpak',
      'run',
      `--filesystem=xdg-run/${MPV_SOCKET_FOLDER}`,
      MPV_FLATPAK
    ])
  })

  test('a second request while one plays is refused, and one after it ends is started', async () => {
    const playbacks: ReturnType<typeof manual>[] = []
    const sockets: string[] = []
    const d = deps({
      start: (_argv, _item, socket) => {
        const p = manual()
        playbacks.push(p)
        sockets.push(socket)
        return p
      }
    })
    const player = new WatchPlayer(d)
    assert.deepEqual(await player.play(ITEM, SILENT), { kind: 'started' })
    assert.deepEqual(await player.play({ ...ITEM, itemId: 'other' }, SILENT), { kind: 'busy' })
    assert.equal(playbacks.length, 1)

    playbacks[0].finish({ itemId: 'abc123', positionSeconds: 95, failed: false })
    await until(() => d.ends.length === 1)
    assert.deepEqual(d.ends, [{ itemId: 'abc123', positionSeconds: 95, failed: false }])
    assert.equal(player.playing, false)

    assert.deepEqual(await player.play({ ...ITEM, itemId: 'other' }, SILENT), { kind: 'started' })
    assert.equal(sockets[1], `/run/user/1000/${MPV_SOCKET_FOLDER}/1-2.sock`)
  })

  test('two requests at once start one player, even while mpv is still being looked for', async () => {
    let release!: () => void
    const looked = new Promise<void>((resolve) => (release = resolve))
    const d = deps({
      find: async () => {
        await looked
        return AT_PATH
      }
    })
    const player = new WatchPlayer(d)
    const first = player.play(ITEM, SILENT)
    const second = player.play(ITEM, SILENT)
    release()
    assert.deepEqual(await second, { kind: 'busy' })
    assert.deepEqual(await first, { kind: 'started' })
    assert.equal(d.starts.length, 1)
  })

  test('without a private runtime folder nothing is started, and the player is free again', async () => {
    let socket: string | null = null
    const d = deps({ socketPath: () => socket })
    const player = new WatchPlayer(d)
    await assert.rejects(player.play(ITEM, SILENT), NoRuntimeFolderError)
    assert.deepEqual(d.starts, [])
    assert.equal(player.playing, false)

    socket = '/run/user/1000/galleon-mpv/1-2.sock'
    assert.deepEqual(await player.play(ITEM, SILENT), { kind: 'started' })
  })

  test('each playback is reported to the reporter it was asked with', async () => {
    const given: PlaybackReporter[] = []
    const d = deps({
      start: (_argv, _item, _socket, reporter) => {
        given.push(reporter)
        return manual()
      }
    })
    const player = new WatchPlayer(d)
    const mine: PlaybackReporter = { ...SILENT }
    await player.play(ITEM, mine)
    assert.equal(given.length, 1)
    assert.equal(given[0], mine)
  })

  test('closing while mpv is still being looked for starts nothing, then or after', async () => {
    let found!: (value: MpvFound) => void
    const d = deps({ find: () => new Promise<MpvFound>((resolve) => (found = resolve)) })
    const player = new WatchPlayer(d)
    const asked = player.play(ITEM, SILENT)
    await player.close()
    found(AT_PATH)
    assert.deepEqual(await asked, { kind: 'busy' })
    assert.deepEqual(await player.play(ITEM, SILENT), { kind: 'busy' })
    assert.equal(d.starts.length, 0)
    assert.equal(player.playing, false)
  })

  test('closing stops what is playing', async () => {
    const playback = manual()
    const player = new WatchPlayer(deps({ start: () => playback }))
    await player.play(ITEM, SILENT)
    await player.close()
    assert.equal(playback.stops, 1)
  })

  test('a start that throws leaves the player free again', async () => {
    let fail = true
    const d = deps({
      start: () => {
        if (fail) throw new Error('spawn broke')
        return manual()
      }
    })
    const player = new WatchPlayer(d)
    await assert.rejects(player.play(ITEM, SILENT), /spawn broke/)
    fail = false
    assert.deepEqual(await player.play(ITEM, SILENT), { kind: 'started' })
  })

  test('stop asks the playing one to stop, and with nothing playing does nothing', async () => {
    const playbacks: ReturnType<typeof manual>[] = []
    const d = deps({
      start: () => {
        const p = manual()
        playbacks.push(p)
        return p
      }
    })
    const player = new WatchPlayer(d)
    await player.stop()
    await player.play(ITEM, SILENT)
    await player.stop()
    assert.equal(playbacks[0].stops, 1)
  })

  test('an end that cannot be passed on still frees the player', async () => {
    const playbacks: ReturnType<typeof manual>[] = []
    const d = deps({
      start: () => {
        const p = manual()
        playbacks.push(p)
        return p
      },
      ended: () => {
        throw new Error('window gone')
      }
    })
    const player = new WatchPlayer(d)
    await player.play(ITEM, SILENT)
    playbacks[0].finish({ itemId: 'abc123', positionSeconds: 90, failed: true })
    await until(() => !player.playing)
    assert.deepEqual(await player.play(ITEM, SILENT), { kind: 'started' })
  })

  test('controls that cannot be written start nothing and leave the player free', async () => {
    let fail = true
    const d = deps({
      writeControls: async (folder) => {
        if (fail) throw new Error('read-only')
        return [`--controls-in=${folder}`]
      }
    })
    const player = new WatchPlayer(d)
    await assert.rejects(player.play(ITEM, SILENT), /read-only/)
    assert.deepEqual(d.starts, [])
    assert.equal(player.playing, false)
    fail = false
    assert.deepEqual(await player.play(ITEM, SILENT), { kind: 'started' })
  })

  test('the socket folder is made for this user only, under the runtime folder', async () => {
    const runtime = scratch()
    const d = defaultPlayerDeps(
      () => manual(),
      () => undefined,
      { XDG_RUNTIME_DIR: runtime }
    )
    const socket = d.socketPath(1)
    assert.equal(socket, join(runtime, MPV_SOCKET_FOLDER, `${process.pid}-1.sock`))
    await d.makeSocketFolder(join(runtime, MPV_SOCKET_FOLDER))
    assert.equal(statSync(join(runtime, MPV_SOCKET_FOLDER)).mode & 0o777, 0o700)
  })

  test('the mpv stand-in, started through the main process, plays, stops and says where it stopped', async () => {
    const runtime = scratch()
    const argsFile = join(scratch(), 'args.json')
    const focused: number[] = []
    const ends: PlaybackEnd[] = []
    let progressed = 0
    const base = defaultPlayerDeps(
      (argv, item, socket, reporter) =>
        new MpvPlayback(argv, item, socket, {
          spawn: (command) => {
            // The stand-in in mpv's place, with the arguments mpv would get.
            assert.deepEqual(command.slice(0, 1), [MPV_PATH])
            const child = spawn(process.execPath, [FAKE_MPV, ...command.slice(1)], {
              detached: true,
              stdio: ['ignore', 'pipe', 'pipe'],
              env: { ...process.env, FAKE_MPV: 'play', FAKE_MPV_ARGS: argsFile }
            })
            if (child.pid) started.push(child.pid)
            return child
          },
          connect: connectMpv,
          reporter,
          reclaimFocus: () => void focused.push(Date.now()),
          signalGroup: signalProcessGroup,
          progressMs: 20,
          stopGraceMs: 300,
          connectOptions: { attempts: 50, delayMs: 20 }
        }),
      (end) => void ends.push(end),
      { XDG_RUNTIME_DIR: runtime }
    )
    const player = new WatchPlayer({ ...base, find: async () => AT_PATH })
    const counting: PlaybackReporter = { ...SILENT, progress: async () => void progressed++ }

    assert.deepEqual(await player.play(ITEM, counting), { kind: 'started' })
    // Stopped once progress has been reported, so the stand-in's position has arrived.
    await until(() => progressed > 0)
    await player.stop()
    await until(() => ends.length === 1)

    assert.deepEqual(ends, [{ itemId: 'abc123', positionSeconds: 102.5, failed: false }])
    assert.equal(focused.length, 1)
    // mpv was pointed at the pad's controls, written where it can read them.
    const args: string[] = JSON.parse(readFileSync(argsFile, 'utf8'))
    const folder = join(runtime, MPV_SOCKET_FOLDER)
    for (const arg of controlArguments(folder)) assert.ok(args.includes(arg), arg)
    assert.equal(readFileSync(join(folder, INPUT_FILE), 'utf8'), inputConf())
    assert.equal(player.playing, false)
  })
})
