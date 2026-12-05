import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { startControl } from '../../test/device/fake-romm/control.ts'
import { startFakeRomm, type FakeRommState } from '../../test/device/fake-romm/server.ts'
import { CHILD_FILE, ownerInstall, readChildRequest } from './selftestchild.ts'
import {
  CHILD_HOME,
  childRequest,
  fakeControl,
  prepareChildHome,
  type ControlAnswer,
  type FakeState
} from './selftestjournal.ts'
import { Store } from './store.ts'

const dirs: string[] = []
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function work(): string {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-journal-'))
  dirs.push(dir)
  return dir
}

const OWNER = { home: '/home/deck', flatpakUserDir: '/home/deck/.local/share/flatpak' }

describe("the journal check's child", () => {
  test('its request names the fake, the game and the owner, never the control', () => {
    const request = childRequest(
      {
        baseUrl: 'http://127.0.0.1:8099',
        tokenFile: '/tmp/t/token',
        controlUrl: 'http://127.0.0.1:8100'
      },
      2,
      OWNER
    )
    assert.deepEqual(request, {
      schema: 1,
      fakeRomm: { baseUrl: 'http://127.0.0.1:8099', tokenFile: '/tmp/t/token' },
      play: { romId: 2 },
      owner: OWNER
    })
  })

  test('its home holds a request the child reads back, and settings past setup', () => {
    const dir = work()
    writeFileSync(join(dir, 'token'), 'fake-token\n')
    const request = childRequest(
      { baseUrl: 'http://127.0.0.1:8099', tokenFile: join(dir, 'token') },
      2,
      OWNER
    )
    const home = prepareChildHome(dir, request)
    assert.equal(home, join(dir, CHILD_HOME))
    assert.deepEqual(readChildRequest(home), { kind: 'child', request, token: 'fake-token' })
    // Read as the app reads it, so a field the store refuses would show here.
    const settings = new Store(join(home, 'config')).settings
    assert.equal(settings.setupComplete, true)
    assert.equal(settings.updates, 'off')
    assert.equal(settings.navigationSounds, false)
  })

  test('its home starts empty, whatever an earlier run left there', () => {
    const dir = work()
    const stale = join(dir, CHILD_HOME, 'journal')
    mkdirSync(stale, { recursive: true })
    writeFileSync(join(stale, 'left.json'), '{}')
    const home = prepareChildHome(
      dir,
      childRequest({ baseUrl: 'http://127.0.0.1:1', tokenFile: '/t' }, 2, OWNER)
    )
    assert.equal(existsSync(stale), false)
    assert.ok(JSON.parse(readFileSync(join(home, CHILD_FILE), 'utf8')).play)
  })

  test("the owner is the one every launch check's sandbox reads", () => {
    const before = { HOME: process.env.HOME, XDG_DATA_HOME: process.env.XDG_DATA_HOME }
    try {
      process.env.HOME = '/home/deck'
      delete process.env.XDG_DATA_HOME
      assert.deepEqual(ownerInstall({}), OWNER)
      assert.deepEqual(ownerInstall({ FLATPAK_USER_DIR: '/var/fp' }), {
        home: '/home/deck',
        flatpakUserDir: '/var/fp'
      })
      process.env.XDG_DATA_HOME = '/data'
      assert.equal(ownerInstall({}).flatpakUserDir, '/data/flatpak')
    } finally {
      for (const [key, value] of Object.entries(before)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
  })
})

describe("the fake's control, as the journal check steers it", () => {
  const TOKEN = 'control-token'

  async function started(t: { after: (fn: () => Promise<void>) => void }) {
    const fake = await startFakeRomm({ token: TOKEN, romIds: [2], scratch: tmpdir() })
    const control = await startControl(fake, TOKEN)
    t.after(async () => {
      await control.close()
      await fake.close()
    })
    return { fake, control }
  }

  /** The state in an answer, failing the test on a reason. */
  function stateOf(answer: ControlAnswer): FakeState {
    assert.equal(answer.kind, 'state', answer.kind === 'failed' ? answer.reason : '')
    return (answer as { state: FakeState }).state
  }

  test('holds, stops, starts and reads the real fake', async (t) => {
    const { fake, control } = await started(t)
    const steer = fakeControl(control.url, TOKEN)
    const first = stateOf(await steer.state())
    // The fake's own type is what this one reads.
    const same: FakeState = first satisfies FakeRommState
    assert.deepEqual(same, { listening: true, holding: false, held: 0, dropped: 0, uploads: [] })
    assert.equal(stateOf(await steer.hold(true)).holding, true)
    assert.equal(stateOf(await steer.hold(false)).holding, false)
    assert.equal(stateOf(await steer.stop()).listening, false)
    await assert.rejects(fetch(`${fake.baseUrl}/api/heartbeat`))
    assert.equal(stateOf(await steer.start()).listening, true)
  })

  test('a refused token is a reason, not a state', async (t) => {
    const { control } = await started(t)
    assert.deepEqual(await fakeControl(control.url, 'wrong').state(), {
      kind: 'failed',
      reason: 'fake-control-401'
    })
  })

  test('a control that does not answer is a reason', async (t) => {
    const { control } = await started(t)
    const url = control.url
    await control.close()
    assert.deepEqual(await fakeControl(url, TOKEN).state(), {
      kind: 'failed',
      reason: 'fake-control-unreachable'
    })
  })

  test('an answer that is not a state is a reason', async () => {
    const answer = (body: string): typeof fetch =>
      (async () => new Response(body, { status: 200 })) as typeof fetch
    for (const body of [
      'null',
      'not json',
      '{"listening":true}',
      '{"listening":true,"holding":false,"held":0,"dropped":0,"uploads":[{}]}',
      '{"listening":true,"holding":false,"held":0,"dropped":0,"uploads":"x"}'
    ]) {
      const got = await fakeControl('http://127.0.0.1:1', TOKEN, answer(body)).state()
      assert.deepEqual(got, { kind: 'failed', reason: 'fake-control-not-a-state' }, body)
    }
  })

  test('sends the token, and a body only with a flag', async () => {
    const sent: { url: string; init: RequestInit }[] = []
    const record = (async (url: URL, init: RequestInit) => {
      sent.push({ url: String(url), init })
      return new Response(
        JSON.stringify({ listening: true, holding: true, held: 0, dropped: 0, uploads: [] })
      )
    }) as unknown as typeof fetch
    const steer = fakeControl('http://127.0.0.1:9/', TOKEN, record)
    await steer.hold(true)
    await steer.stop()
    assert.equal(sent[0].url, 'http://127.0.0.1:9/hold')
    assert.equal(sent[0].init.body, '{"hold":true}')
    assert.deepEqual(sent[0].init.headers, {
      Authorization: `Bearer ${TOKEN}`,
      'Content-Type': 'application/json'
    })
    assert.equal(sent[1].url, 'http://127.0.0.1:9/stop')
    assert.equal(sent[1].init.body, undefined)
    assert.equal(sent[1].init.method, 'POST')
  })
})
