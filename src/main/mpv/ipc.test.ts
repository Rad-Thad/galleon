import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { connectMpv, MpvCommandError, mpvSocketPath, type MpvEvent } from './ipc.ts'

const made: string[] = []
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

function socketPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-mpv-ipc-'))
  made.push(dir)
  return join(dir, 'mpv.sock')
}

/**
 * A stand-in for mpv's side of the socket: it records each command, and
 * `answer` decides each reply, which may come in pieces, after events, or
 * not at all.
 */
interface FakeMpv {
  server: Server
  commands: unknown[][]
  peer: Promise<Socket>
  close: () => Promise<void>
}

function fakeMpv(
  path: string,
  answer: (command: unknown[], id: number, peer: Socket) => void
): Promise<FakeMpv> {
  const commands: unknown[][] = []
  let gotPeer: (socket: Socket) => void = () => {}
  const peer = new Promise<Socket>((resolve) => (gotPeer = resolve))
  const server = createServer((socket) => {
    gotPeer(socket)
    let buffered = ''
    socket.setEncoding('utf8')
    socket.on('data', (chunk: string) => {
      buffered += chunk
      let newline = buffered.indexOf('\n')
      while (newline !== -1) {
        const message = JSON.parse(buffered.slice(0, newline)) as {
          command: unknown[]
          request_id: number
        }
        buffered = buffered.slice(newline + 1)
        commands.push(message.command)
        answer(message.command, message.request_id, socket)
        newline = buffered.indexOf('\n')
      }
    })
  })
  return new Promise((resolve) => {
    server.listen(path, () =>
      resolve({
        server,
        commands,
        peer,
        close: () =>
          new Promise<void>((done) => {
            void peer.then((socket) => socket.destroy())
            server.close(() => done())
          })
      })
    )
  })
}

const success = (id: number, data?: unknown): string =>
  `${JSON.stringify({ request_id: id, error: 'success', ...(data === undefined ? {} : { data }) })}\n`

describe('the mpv IPC client', () => {
  test('a reply is matched to its command by request_id, whatever order mpv answers in', async () => {
    const path = socketPath()
    const held: { id: number; peer: Socket }[] = []
    const mpv = await fakeMpv(path, (command, id, peer) => {
      if (command[0] === 'get_property' && command[1] === 'time-pos') held.push({ id, peer })
      else peer.write(success(id, 'paused-answer'))
      if (held.length === 1 && command[1] === 'pause') {
        const first = held[0]
        first.peer.write(success(first.id, 42.5))
      }
    })
    const ipc = await connectMpv(path, { attempts: 1, delayMs: 0 })
    const position = ipc.command('get_property', 'time-pos')
    const pause = ipc.command('get_property', 'pause')
    assert.equal(await pause, 'paused-answer')
    assert.equal(await position, 42.5)
    assert.deepEqual(mpv.commands, [
      ['get_property', 'time-pos'],
      ['get_property', 'pause']
    ])
    ipc.close()
    await mpv.close()
  })

  test("a refused command rejects with mpv's reason", async () => {
    const path = socketPath()
    const mpv = await fakeMpv(path, (_command, id, peer) =>
      peer.write(`${JSON.stringify({ request_id: id, error: 'property unavailable' })}\n`)
    )
    const ipc = await connectMpv(path, { attempts: 1, delayMs: 0 })
    await assert.rejects(ipc.command('get_property', 'duration'), (error: unknown) => {
      assert.ok(error instanceof MpvCommandError)
      assert.equal(error.reason, 'property unavailable')
      return true
    })
    ipc.close()
    await mpv.close()
  })

  test('events and observed properties arrive between replies, split across writes or joined in one', async () => {
    const path = socketPath()
    const mpv = await fakeMpv(path, (command, id, peer) => {
      if (command[0] !== 'observe_property') return
      const lines =
        JSON.stringify({ event: 'file-loaded' }) +
        '\n' +
        JSON.stringify({ event: 'property-change', id: command[1], name: 'time-pos', data: 3.25 }) +
        '\nnot json\n' +
        success(id)
      peer.write(lines.slice(0, 17))
      setTimeout(() => peer.write(lines.slice(17)), 5)
    })
    const ipc = await connectMpv(path, { attempts: 1, delayMs: 0 })
    const events: string[] = []
    const properties: [string, unknown][] = []
    ipc.on('event', (event: MpvEvent) => events.push(event.event))
    ipc.on('property', (name, value) => properties.push([name, value]))
    await ipc.observe('time-pos')
    assert.deepEqual(events, ['file-loaded', 'property-change'])
    assert.deepEqual(properties, [['time-pos', 3.25]])
    ipc.close()
    await mpv.close()
  })

  test('when mpv goes, a command still waiting rejects and close is told once', async () => {
    const path = socketPath()
    const mpv = await fakeMpv(path, () => {})
    const ipc = await connectMpv(path, { attempts: 1, delayMs: 0 })
    let closes = 0
    ipc.on('close', () => (closes += 1))
    const waiting = ipc.command('get_property', 'time-pos')
    await mpv.close()
    await assert.rejects(waiting, /closed/)
    await assert.rejects(ipc.command('quit'), /closed/)
    assert.equal(closes, 1)
  })

  test('connecting waits for the socket mpv makes a moment after it starts', async () => {
    const path = socketPath()
    let mpv: FakeMpv | null = null
    setTimeout(() => {
      void fakeMpv(path, (_command, id, peer) => peer.write(success(id))).then((m) => (mpv = m))
    }, 30)
    const ipc = await connectMpv(path, { attempts: 40, delayMs: 10 })
    await ipc.command('set_property', 'pause', true)
    ipc.close()
    await (mpv as FakeMpv | null)?.close()
  })

  test('connecting gives up after its attempts, or as soon as it is told to stop', async () => {
    await assert.rejects(connectMpv(socketPath(), { attempts: 3, delayMs: 1 }), /ENOENT/)
    const stop = new AbortController()
    stop.abort()
    await assert.rejects(
      connectMpv(socketPath(), { attempts: 3, delayMs: 1, signal: stop.signal }),
      { name: 'AbortError' }
    )
    await assert.rejects(connectMpv(socketPath(), { attempts: 0, delayMs: 1 }), /ENOENT/)
  })
})

describe('mpvSocketPath', () => {
  test("one socket per playback, under the user's runtime folder", () => {
    assert.equal(
      mpvSocketPath({ XDG_RUNTIME_DIR: '/run/user/1000' }, 3, 4242),
      '/run/user/1000/galleon-mpv/4242-3.sock'
    )
  })

  test('none without a runtime folder, or with one that is not absolute', () => {
    assert.equal(mpvSocketPath({}, 1), null)
    assert.equal(mpvSocketPath({ XDG_RUNTIME_DIR: '' }, 1), null)
    assert.equal(mpvSocketPath({ XDG_RUNTIME_DIR: 'run/user/1000' }, 1), null)
  })
})
