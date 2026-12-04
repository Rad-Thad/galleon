/**
 * How a check steers the fake RomM while it runs (M2-17's `saves.journal`):
 * hold uploads in flight, stop answering and start again, and read back what
 * was stored.
 *
 * A server of its own, on 127.0.0.1 and a port the system picks, so stopping
 * the fake's API never takes the way to start it again with it. It wants the
 * fake's token, as the API does; the heartbeat's exception does not apply.
 *
 *   GET  /state          `FakeRommState`
 *   POST /hold           body `{"hold": true|false}`
 *   POST /stop, /start   the API's listening
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { FakeRomm } from './server.ts'

export interface FakeRommControl {
  url: string
  close(): Promise<void>
}

/** A control body is a flag; anything longer is not one. */
const MAX_BODY = 1024

function read(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    let text = ''
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => {
      text += chunk
      if (text.length > MAX_BODY) {
        resolve(null)
        req.destroy()
      }
    })
    req.on('end', () => resolve(text))
    req.on('error', () => resolve(null))
  })
}

function json(res: ServerResponse, value: unknown, status = 200): void {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(value))
}

export async function startControl(fake: FakeRomm, token: string): Promise<FakeRommControl> {
  async function answer(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const sent = await read(req)
    if (req.headers.authorization !== `Bearer ${token}`) {
      return json(res, { detail: 'Not authenticated' }, 401)
    }
    if (sent === null) return json(res, { detail: 'Body too large' }, 413)
    const path = new URL(req.url ?? '/', 'http://control').pathname
    if (path === '/state' && req.method === 'GET') return json(res, fake.state())
    if (req.method !== 'POST') return json(res, { detail: 'Not Found' }, 404)
    if (path === '/hold') {
      let hold: unknown
      try {
        hold = (JSON.parse(sent) as { hold?: unknown }).hold
      } catch {
        hold = undefined
      }
      if (typeof hold !== 'boolean') return json(res, { detail: 'hold must be a boolean' }, 400)
      fake.holdUploads(hold)
      return json(res, fake.state())
    }
    if (path === '/stop') {
      await fake.stop()
      return json(res, fake.state())
    }
    if (path === '/start') {
      await fake.start()
      return json(res, fake.state())
    }
    return json(res, { detail: 'Not Found' }, 404)
  }

  const server = createServer((req, res) => {
    answer(req, res).catch((cause: unknown) => {
      json(res, { detail: (cause as Error).message }, 500)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      })
  }
}
