/**
 * The fake RomM's control (`control.ts`), which `saves.journal` drives: an
 * upload held in flight, the API stopped and started on the same address,
 * and what was stored read back.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { startControl } from '../device/fake-romm/control.ts'
import { startFakeRomm, type FakeRommState } from '../device/fake-romm/server.ts'

const TOKEN = 'secret'

async function started(t: { after: (fn: () => Promise<void>) => void }) {
  const fake = await startFakeRomm({ token: TOKEN, romIds: [1], scratch: tmpdir() })
  const control = await startControl(fake, TOKEN)
  t.after(async () => {
    await control.close()
    await fake.close()
  })
  const steer = async (
    path: string,
    body?: unknown,
    token = TOKEN
  ): Promise<{ status: number; state: FakeRommState }> => {
    const res = await fetch(`${control.url}${path}`, {
      method: body === undefined && path === '/state' ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    return { status: res.status, state: (await res.json()) as FakeRommState }
  }
  const upload = (bytes: string, signal?: AbortSignal): Promise<Response> => {
    const form = new FormData()
    form.append('saveFile', new Blob([Buffer.from(bytes)]), 'game.srm')
    return fetch(`${fake.baseUrl}/api/saves?rom_id=1&slot=autosave`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${TOKEN}` },
      body: form,
      signal
    })
  }
  const until = async (done: (state: FakeRommState) => boolean): Promise<FakeRommState> => {
    const by = Date.now() + 5000
    for (;;) {
      const { state } = await steer('/state')
      if (done(state)) return state
      assert.ok(Date.now() < by, 'the fake reached the state in time')
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
  return { fake, control, steer, upload, until }
}

test('the control wants the token and answers only its own calls', async (t) => {
  const { control, steer } = await started(t)
  assert.match(control.url, /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.equal((await steer('/state', undefined, 'wrong')).status, 401)
  assert.equal((await steer('/hold', { hold: 'yes' })).status, 400)
  assert.equal((await steer('/hold', 'not json')).status, 400)
  assert.equal((await steer('/nothing', {})).status, 404)
  const get = await fetch(`${control.url}/hold`, { headers: { Authorization: `Bearer ${TOKEN}` } })
  assert.equal(get.status, 404)
  const big = await steer('/hold', { hold: true, pad: 'x'.repeat(2048) }).catch(() => null)
  assert.ok(big === null || big.status === 413, 'a body past the limit is refused')
  const { state } = await steer('/state')
  assert.deepEqual(state, { listening: true, holding: false, held: 0, dropped: 0, uploads: [] })
})

test('a held upload is answered and stored once released', async (t) => {
  const { steer, upload, until } = await started(t)
  await steer('/hold', { hold: true })
  const answered = upload('first')
  await until((state) => state.held === 1)
  assert.deepEqual((await steer('/state')).state.uploads, [], 'nothing stored while held')
  const { state } = await steer('/hold', { hold: false })
  assert.equal(state.holding, false)
  assert.equal((await answered).status, 200)
  const after = await until((s) => s.uploads.length === 1)
  assert.equal(after.held, 0)
  assert.equal(after.uploads[0].fileName, 'game.srm')
  assert.equal(after.uploads[0].romId, 1)
  assert.equal(after.uploads[0].slot, 'autosave')
  assert.match(after.uploads[0].contentHash ?? '', /^[0-9a-f]{32}$/)
})

test('a held upload whose client went is dropped unstored, as a killed app leaves it', async (t) => {
  const { steer, upload, until } = await started(t)
  await steer('/hold', { hold: true })
  const gone = new AbortController()
  const answered = upload('first', gone.signal)
  await until((state) => state.held === 1)
  gone.abort()
  await assert.rejects(answered)
  // The hold lets go of an upload as soon as its client has gone.
  await until((state) => state.held === 0)
  await steer('/hold', { hold: false })
  const state = await until((s) => s.dropped + s.uploads.length === 1)
  assert.equal(state.dropped, 1)
  assert.deepEqual(state.uploads, [])
})

test('stopped, the API takes no connection and drops what it held; started, it is back', async (t) => {
  const { fake, steer, upload, until } = await started(t)
  await steer('/hold', { hold: true })
  const answered = upload('first')
  await until((state) => state.held === 1)
  const stopped = await steer('/stop', {})
  assert.equal(stopped.state.listening, false)
  assert.equal(stopped.state.held, 0)
  await assert.rejects(answered)
  assert.equal((await until((s) => s.dropped === 1)).uploads.length, 0)
  await assert.rejects(fetch(`${fake.baseUrl}/api/heartbeat`))
  // Stopping twice is no error, and the control itself stays up.
  assert.equal((await steer('/stop', {})).status, 200)

  const back = await steer('/start', {})
  assert.equal(back.state.listening, true)
  assert.equal((await steer('/start', {})).status, 200)
  assert.equal((await fetch(`${fake.baseUrl}/api/heartbeat`)).status, 200)
  await steer('/hold', { hold: false })
  assert.equal((await upload('second')).status, 200)
  const { state } = await steer('/state')
  assert.equal(state.uploads.length, 1, 'the upload dropped on stop was never stored')
})

test('a stop closes a keep-alive connection rather than waiting on it', async (t) => {
  const { fake } = await started(t)
  // A keep-alive connection left open is closed by the stop, not waited on.
  const agentless = new Promise<void>((resolve) => {
    const req = request(`${fake.baseUrl}/api/heartbeat`, { headers: { Connection: 'keep-alive' } })
    req.on('response', (res) => {
      res.resume()
      res.on('end', resolve)
    })
    req.end()
  })
  await agentless
  await fake.stop()
  assert.equal(fake.state().listening, false)
})
