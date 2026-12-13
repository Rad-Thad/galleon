import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, describe, test } from 'node:test'
import { startControl } from '../../test/device/fake-romm/control.ts'
import { startFakeRomm, type FakeRommState } from '../../test/device/fake-romm/server.ts'
import { CHILD_FILE, ownerInstall, readChildRequest } from './selftestchild.ts'
import { SKIP, type CheckResult, type SelfTestRequest } from './selftest.ts'
import {
  CHILD_HOME,
  childRequest,
  CHILD_READY_LINE,
  endChildSessions,
  fakeControl,
  JOURNAL_CHECK,
  JOURNAL_GAME_ID,
  journalScenario,
  prepareChildHome,
  RESTART_LINES,
  restartFacts,
  restartTrace,
  TRACE_LINES,
  WITHHELD,
  type ControlAnswer,
  type FakeState,
  type JournalSources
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

describe('saves.journal', () => {
  const TOKEN = 'journal-token'
  const SHA = 'a'.repeat(40)

  /**
   * Stands in for the child Galleon: each start records its Home as waiting,
   * uploads what its journal says is owed, trying again while the fake is
   * away, records 'All saves uploaded' once it went, and keeps running as an
   * app does. `forgets` loses the journal, so a restart owes nothing; `quits`
   * leaves at once; `stubborn` ignores SIGTERM; `silent` records nothing;
   * `boasts` says all is uploaded from the start; `unphotographed` records
   * states without shots; `mute` never records the upload.
   */
  const STAND_IN = `
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
const home = process.env.GALLEON_HOME
const mode = process.argv[2]
import { spawn } from 'node:child_process'
if (mode === 'quits') process.exit(0)
if (mode === 'stubborn') process.on('SIGTERM', () => {})
if (mode === 'plays') {
  // An emulator, as the launcher starts one: leading its own session, noted
  // by pid and start time, and never quitting by itself.
  const game = spawn('sleep', ['600'], { detached: true, stdio: 'ignore' })
  const stat = readFileSync('/proc/' + game.pid + '/stat', 'utf8')
  const started = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19])
  const home = process.env.GALLEON_HOME
  writeFileSync(join(home, 'game-pid'), String(game.pid))
  writeFileSync(join(home, 'config', 'played_this_boot.json'), JSON.stringify({
    bootId: 'b', games: [{ romId: 2, since: 0, settled: false, session: { leader: game.pid, started } }]
  }))
  setInterval(() => {}, 1000)
} else {
const asked = JSON.parse(readFileSync(join(home, 'self-test-child.json'), 'utf8'))
const token = readFileSync(asked.fakeRomm.tokenFile, 'utf8').trim()
const journal = join(home, 'journal')
writeFileSync(join(home, 'pids'), process.pid + '\\n', { flag: 'a' })
const owed = !existsSync(journal) || mode !== 'forgets'
writeFileSync(journal, 'owed')
setInterval(() => {}, 1000)
const record = (state) => {
  if (mode === 'silent') return
  const shot = mode === 'unphotographed' ? null : 'shots/home-' + state + '.png'
  if (shot) {
    mkdirSync(join(home, 'shots'), { recursive: true })
    writeFileSync(join(home, shot), 'png-' + state)
  }
  writeFileSync(join(home, 'self-test-child.state.json'), JSON.stringify({
    schema: 1, pid: process.pid, state, shot, ...(shot ? {} : { reason: 'not-drawn' })
  }))
}
record(mode === 'boasts' ? 'all-uploaded' : 'waiting')
if (owed) {
  for (;;) {
    const form = new FormData()
    form.append('saveFile', new Blob([Buffer.from('the session')]), 'game.srm')
    const sent = await fetch(asked.fakeRomm.baseUrl + '/api/saves?rom_id=' + asked.play.romId, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
      body: form
    }).then((answer) => answer.ok, () => false)
    if (sent) break
    await new Promise((done) => setTimeout(done, 50))
  }
  if (mode !== 'mute') record('all-uploaded')
}
}
`

  async function setup(t: { after: (fn: () => Promise<void>) => void }) {
    const dir = work()
    const fake = await startFakeRomm({ token: TOKEN, romIds: [JOURNAL_GAME_ID], scratch: dir })
    const control = await startControl(fake, TOKEN)
    t.after(async () => {
      await control.close()
      await fake.close()
    })
    writeFileSync(join(dir, 'token'), `${TOKEN}\n`)
    const script = join(dir, 'stand-in.mjs')
    writeFileSync(script, STAND_IN)
    const request = {
      schema: 1,
      sha: SHA,
      resultsDir: join(dir, 'results'),
      fakeRomm: { baseUrl: fake.baseUrl, tokenFile: join(dir, 'token'), controlUrl: control.url }
    } as unknown as SelfTestRequest
    const scenario = (mode: string, extra: Partial<JournalSources> = {}) =>
      journalScenario({
        work: dir,
        command: { file: process.execPath, args: [script, mode] },
        owner: () => OWNER,
        facts: async () => ({}),
        times: {
          held: 10_000,
          waiting: 10_000,
          uploaded: 10_000,
          exit: 5_000,
          drop: 5_000,
          poll: 50
        },
        ...extra
      })
    const pids = (): number[] => {
      const path = join(dir, CHILD_HOME, 'pids')
      return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').map(Number) : []
    }
    const state = async (): Promise<FakeState> => {
      const answer = await fakeControl(control.url, TOKEN).state()
      assert.equal(answer.kind, 'state')
      return (answer as { state: FakeState }).state
    }
    return { dir, request, scenario, pids, state }
  }

  const context = (request: SelfTestRequest, signal = new AbortController().signal) => ({
    request,
    signal,
    safety: {
      serverWritesAttempted: 0,
      deviceIdOnSaveRequests: 0,
      ownerStateChanged: [],
      romsDownloadedBytes: 0,
      romsLeft: 0
    }
  })

  function zombie(pid: number): boolean {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
      return stat.slice(stat.lastIndexOf(')') + 2).startsWith('Z')
    } catch {
      return false
    }
  }

  function alive(pid: number): boolean {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }

  test('passes when a restart finishes the upload a kill cut off', async (t) => {
    const { dir, request, scenario, pids, state } = await setup(t)
    const answer = (await scenario('good')(context(request))) as CheckResult
    assert.equal(answer.id, JOURNAL_CHECK)
    assert.equal(answer.result, 'pass', answer.reason ?? '')
    assert.equal(answer.metrics.stored, 1)
    assert.equal(answer.metrics.dropped, 1, 'the killed start never got its upload stored')
    assert.equal(typeof answer.metrics.resumeMs, 'number')
    // Started twice in its own home, and nothing of either start is left.
    assert.equal(pids().length, 2)
    assert.ok(pids().every((pid) => !alive(pid)))
    assert.ok(existsSync(join(dir, CHILD_HOME, CHILD_FILE)))
    const left = await state()
    assert.equal(left.holding, false, 'the fake is left answering')
    assert.equal(left.listening, true, 'the fake is left listening')
    assert.deepEqual(
      left.uploads.map((upload) => upload.romId),
      [JOURNAL_GAME_ID]
    )
    // Both of the restart's Homes, copied out of the child's home as evidence.
    assert.deepEqual(answer.evidence, [
      'shots/journal-home-waiting.png',
      'shots/journal-home-all-uploaded.png'
    ])
    const results = join(dir, 'results')
    assert.equal(readFileSync(join(results, answer.evidence[0]), 'utf8'), 'png-waiting')
    assert.equal(readFileSync(join(results, answer.evidence[1]), 'utf8'), 'png-all-uploaded')
    assert.equal(typeof answer.metrics.uploadedMs, 'number')
    assert.ok((answer.metrics.uploadedMs as number) >= (answer.metrics.resumeMs as number))
  })

  test("fails on what the restart's Home says, and leaves the fake listening", async (t) => {
    const { request, scenario, state } = await setup(t)
    const quick = {
      held: 10_000,
      waiting: 1_000,
      uploaded: 1_000,
      exit: 5_000,
      drop: 5_000,
      poll: 50
    }
    const cases: [string, string, string[]][] = [
      ['silent', 'waiting-not-shown-timeout', []],
      ['boasts', 'not-waiting', []],
      ['unphotographed', 'waiting-no-shot-not-drawn', []],
      ['mute', 'uploaded-not-shown-timeout', ['shots/journal-home-waiting.png']]
    ]
    for (const [mode, reason, evidence] of cases) {
      const answer = (await scenario(mode, { times: quick })(context(request))) as CheckResult
      assert.deepEqual(
        { result: answer.result, reason: answer.reason, evidence: answer.evidence },
        { result: 'fail', reason, evidence },
        mode
      )
      const left = await state()
      assert.equal(left.listening, true, `${mode}: the fake is started again`)
      assert.equal(left.holding, false, mode)
    }
  })

  test("reads only the restart's own record, never the killed start's", async (t) => {
    const { request, scenario } = await setup(t)
    // The first start records its Home as all uploaded; the restart says nothing.
    let starts = 0
    const answer = (await scenario('silent', {
      times: { held: 10_000, waiting: 1_000, uploaded: 1_000, exit: 5_000, drop: 5_000, poll: 50 },
      spawn: ((file: string, args: string[], options: object) => {
        starts++
        return spawn(file, [args[0], starts === 1 ? 'boasts' : 'silent'], options as never)
      }) as never
    })(context(request))) as CheckResult
    assert.equal(answer.reason, 'waiting-not-shown-timeout')
  })

  test('fails when the restart does not finish the upload', async (t) => {
    const { request, scenario, pids } = await setup(t)
    const looked: string[] = []
    const answer = (await scenario('forgets', {
      times: { held: 10_000, waiting: 10_000, uploaded: 1_000, exit: 5_000, drop: 5_000, poll: 50 },
      facts: async (home) => {
        looked.push(home)
        // Read while the restart still runs, before the check's cleanup.
        return { sessionsLeft: 2, restartAlive: pids().filter(alive).length }
      }
    })(context(request))) as CheckResult
    assert.equal(answer.result, 'fail')
    assert.equal(answer.reason, 'upload-not-resumed-timeout')
    assert.deepEqual(looked, [join(dirname(request.resultsDir), CHILD_HOME)])
    assert.equal(answer.metrics.sessionsLeft, 2)
    assert.equal(answer.metrics.restartAlive, 1)
    assert.ok(
      pids().every((pid) => !alive(pid)),
      'the restart is stopped all the same'
    )
  })

  test('fails when the child goes before any upload is held', async (t) => {
    const { request, scenario, state } = await setup(t)
    const answer = (await scenario('quits')(context(request))) as CheckResult
    assert.deepEqual(
      { result: answer.result, reason: answer.reason },
      { result: 'fail', reason: 'upload-not-held-child-exited' }
    )
    assert.equal((await state()).holding, false)
  })

  test('reports what the first start was left with when no upload is held', async (t) => {
    const { request, scenario } = await setup(t)
    const home = join(dirname(request.resultsDir), CHILD_HOME)
    const looked: string[] = []
    const answer = (await scenario('plays', {
      times: { held: 1_000, waiting: 1_000, uploaded: 1_000, exit: 5_000, drop: 5_000, poll: 50 },
      facts: async (from) => {
        looked.push(from)
        // Read while the first start's game still runs, before the check's cleanup.
        const game = Number(readFileSync(join(home, 'game-pid'), 'utf8'))
        return { sessionsLeft: alive(game) ? 1 : 0 }
      }
    })(context(request))) as CheckResult
    assert.equal(answer.reason, 'upload-not-held-timeout')
    assert.deepEqual(looked, [home])
    assert.deepEqual(answer.metrics, { sessionsLeft: 1 })
    const game = Number(readFileSync(join(home, 'game-pid'), 'utf8'))
    await new Promise((done) => setTimeout(done, 200))
    assert.ok(!alive(game) || zombie(game), 'the game is ended all the same')
  })

  test('kills a restart that will not stop when asked, and says so', async (t) => {
    const { request, scenario, pids } = await setup(t)
    const answer = (await scenario('stubborn', {
      times: { held: 10_000, waiting: 10_000, uploaded: 10_000, exit: 300, drop: 5_000, poll: 50 }
    })(context(request))) as CheckResult
    assert.equal(answer.reason, 'child-not-stopped')
    assert.ok(pids().every((pid) => !alive(pid)))
  })

  test('input stops it as a skip, and the child with it', async (t) => {
    const { request, scenario, pids } = await setup(t)
    const stop = new AbortController()
    const answer = (await scenario('forgets', {
      wait: async (ms) => {
        if (pids().length === 2) stop.abort()
        await new Promise((done) => setTimeout(done, ms))
      }
    })(context(request, stop.signal))) as CheckResult
    assert.deepEqual(
      { result: answer.result, reason: answer.reason },
      { result: 'skip', reason: SKIP.aborted }
    )
    assert.ok(pids().every((pid) => !alive(pid)))
  })

  test("ends the child's emulator when the check ends while the game runs", async (t) => {
    const { dir, request, scenario } = await setup(t)
    const stop = new AbortController()
    const gamePid = join(dir, CHILD_HOME, 'game-pid')
    const answer = (await scenario('plays', {
      wait: async (ms) => {
        if (existsSync(gamePid)) stop.abort()
        await new Promise((done) => setTimeout(done, ms))
      }
    })(context(request, stop.signal))) as CheckResult
    assert.equal(answer.reason, SKIP.aborted)
    const game = Number(readFileSync(gamePid, 'utf8'))
    // SIGKILLed; the stand-in's own exit leaves it to init to reap.
    await new Promise((done) => setTimeout(done, 200))
    assert.ok(!alive(game) || zombie(game), 'the game is not left running')
  })

  test("a reaped child's group is swept once, and never signalled after", async (t) => {
    const { request, scenario } = await setup(t)
    const asked: number[] = []
    const answer = (await scenario('good', {
      members: (group) => {
        asked.push(group)
        return []
      }
    })(context(request))) as CheckResult
    assert.equal(answer.result, 'pass', answer.reason ?? '')
    assert.equal(asked.length, 2, 'one sweep for each start, none again in the cleanup')
    assert.equal(new Set(asked).size, 2)
  })

  test('fails without the fake, its control or its token, starting nothing', async () => {
    const dir = work()
    const spawned: string[] = []
    const scenario = journalScenario({
      work: dir,
      command: { file: '/nowhere', args: [] },
      owner: () => OWNER,
      spawn: ((file: string) => {
        spawned.push(file)
        throw new Error('not here')
      }) as never
    })
    const base = { sha: SHA } as unknown as SelfTestRequest
    const reasons: (string | null)[] = []
    for (const fakeRomm of [
      null,
      { baseUrl: 'http://127.0.0.1:1', tokenFile: join(dir, 'token') },
      {
        baseUrl: 'http://127.0.0.1:1',
        tokenFile: join(dir, 'missing'),
        controlUrl: 'http://127.0.0.1:2'
      }
    ]) {
      const answer = (await scenario(context({ ...base, fakeRomm }))) as CheckResult
      reasons.push(answer.reason)
    }
    assert.deepEqual(reasons, ['no-fake-romm', 'no-fake-control', 'no-token'])
    assert.deepEqual(spawned, [])
  })

  test('ends only the live members of sessions the child noted, by pid and start', () => {
    const dir = work()
    mkdirSync(join(dir, 'config'))
    writeFileSync(
      join(dir, 'config', 'played_this_boot.json'),
      JSON.stringify({
        bootId: 'b',
        games: [
          { romId: 2, session: { leader: 40, started: 7 } },
          { romId: 3 },
          { romId: 4, session: { leader: 1, started: 1 } },
          { romId: 5, session: { leader: 'x', started: 1 } },
          null
        ]
      })
    )
    const asked: unknown[] = []
    const killed: [number, string][] = []
    endChildSessions(
      dir,
      (session) => {
        asked.push(session)
        return [40, 41]
      },
      (pid, signal) => {
        killed.push([pid, signal])
        if (pid === 41) throw new Error('ESRCH')
      }
    )
    assert.deepEqual(asked, [{ leader: 40, started: 7 }])
    assert.deepEqual(killed, [
      [40, 'SIGKILL'],
      [41, 'SIGKILL']
    ])
    // No record, or one that is not a list of games, ends nothing.
    endChildSessions(work(), () => assert.fail('nothing to read'))
    writeFileSync(join(dir, 'config', 'played_this_boot.json'), 'not json')
    endChildSessions(dir, () => assert.fail('nothing to read'))
    writeFileSync(join(dir, 'config', 'played_this_boot.json'), '{"games":{}}')
    endChildSessions(dir, () => assert.fail('nothing to read'))
  })

  test('plays the game run.sh serves the fake as one', () => {
    const runSh = readFileSync(join(import.meta.dirname, '../../test/device/run.sh'), 'utf8')
    assert.match(runSh, new RegExp(`^FAKE_ROMM_GAME_ID=${JOURNAL_GAME_ID}$`, 'm'))
  })
})

describe('what a restart whose upload never came is left with', () => {
  function home(log: string | null, games: unknown[]): string {
    const dir = work()
    mkdirSync(join(dir, 'config'))
    writeFileSync(join(dir, 'config', 'played_this_boot.json'), JSON.stringify({ games }))
    if (log !== null) {
      mkdirSync(join(dir, 'logs'))
      writeFileSync(join(dir, 'logs', 'app.log'), log)
    }
    return dir
  }

  const line = (category: string, text: string): string =>
    `2026-12-05T23:10:04.418Z INFO  ${category.padEnd(10)} ${text} {"romId":2}`

  test("counts the noted sessions' live processes, their running flatpaks and the restart's lines", async () => {
    const log = [
      // The killed start's lines are not the restart's.
      line('app', CHILD_READY_LINE),
      line('app', RESTART_LINES.catchUps),
      line('saves', RESTART_LINES.drains),
      line('app', CHILD_READY_LINE),
      line('app', RESTART_LINES.catchUps),
      line('saves', RESTART_LINES.orphanWaits),
      line('saves', RESTART_LINES.orphanSkips),
      line('server', RESTART_LINES.serverBack),
      line('app', RESTART_LINES.catchUps),
      line('saves', RESTART_LINES.orphanWaits),
      line('saves', RESTART_LINES.orphanSkips),
      ''
    ].join('\n')
    const dir = home(log, [
      { romId: 2, session: { leader: 40, started: 7, flatpak: 'org.example.Emu' } },
      { romId: 3, session: { leader: 50, started: 9 } },
      { romId: 4, session: { leader: 60, started: 9, flatpak: 'org.example.Gone' } },
      { romId: 5 }
    ])
    const asked: string[] = []
    const facts = await restartFacts(dir, {
      members: ({ leader }) => (leader === 40 ? [] : leader === 50 ? [50, 51] : []),
      running: async (appId) => {
        asked.push(appId)
        return appId === 'org.example.Emu'
      }
    })
    assert.deepEqual(asked, ['org.example.Emu', 'org.example.Gone'])
    assert.deepEqual(facts, {
      sessionsLeft: 2,
      flatpakLeft: 1,
      catchUps: 2,
      serverBack: 1,
      orphanWaits: 2,
      orphanSkips: 2,
      drains: 0,
      drainErrors: 0,
      logFound: 1,
      readyLines: 2,
      infoLines: 11,
      restartLog: restartTrace(log.split('\n'))
    })
  })

  test('no record counts no sessions, and no log or no start in it counts nothing', async () => {
    const none = { members: () => assert.fail('no session'), running: async () => true }
    const empty = await restartFacts(home(null, []), none)
    assert.equal(empty.sessionsLeft, 0)
    assert.equal(empty.flatpakLeft, 0)
    for (const metric of Object.keys(RESTART_LINES)) assert.equal(empty[metric], null, metric)
    assert.equal(empty.logFound, 0)
    assert.equal(empty.readyLines, null)
    assert.equal(empty.infoLines, null)
    assert.equal(empty.restartLog, null)
    const unstarted = await restartFacts(home(line('app', RESTART_LINES.catchUps), []), none)
    assert.equal(unstarted.catchUps, null)
    // A log whose starts never said so is told apart from no log at all.
    assert.equal(unstarted.logFound, 1)
    assert.equal(unstarted.readyLines, 0)
    assert.equal(unstarted.infoLines, 1)
    // Warnings alone: written at a level that leaves every info line out.
    const warned = await restartFacts(
      home(
        `2026-12-05T23:10:05.000Z WARN  server     not connected {"baseUrl":"http://127.0.0.1:8099"}`,
        []
      ),
      none
    )
    assert.equal(warned.readyLines, 0)
    assert.equal(warned.infoLines, 0)
    assert.equal(unstarted.restartLog, `INFO app ${RESTART_LINES.catchUps}`)
    assert.deepEqual(await restartFacts(work(), none), { ...empty })
  })

  test("the trace gives the log's last lines without their fields, and words only", () => {
    const lines = [
      ...Array.from({ length: TRACE_LINES }, () => line('app', 'too early to be shown')),
      line('app', CHILD_READY_LINE),
      `2026-12-05T23:10:05.000Z WARN  server     the server is not answering {"baseUrl":"http://127.0.0.1:8099"}`,
      `2026-12-05T23:10:06.000Z ERROR app        could not read /home/deck/.config/x.json`,
      `2026-12-05T23:10:07.000Z INFO  romm       signed in as owner@example.org`,
      `2026-12-05T23:10:08.000Z INFO  romm       token abc123`,
      'a line that is not one of the log',
      ''
    ]
    const trace = restartTrace(lines).split(' | ')
    assert.equal(trace.length, TRACE_LINES)
    assert.deepEqual(trace.slice(-6), [
      `INFO app ${CHILD_READY_LINE}`,
      'WARN server the server is not answering',
      `ERROR app ${WITHHELD}`,
      `INFO romm ${WITHHELD}`,
      `INFO romm ${WITHHELD}`,
      WITHHELD
    ])
    for (const leak of ['127.0.0.1', '8099', '/home', 'example', 'abc123', 'baseUrl']) {
      assert.ok(!trace.join(' | ').includes(leak), leak)
    }
  })

  test('each line it counts is one the app logs', () => {
    const source = ['app.ts', 'index.ts', 'connection.ts']
      .map((file) => readFileSync(join(import.meta.dirname, file), 'utf8'))
      .join('\n')
    for (const text of [CHILD_READY_LINE, ...Object.values(RESTART_LINES)]) {
      assert.ok(source.includes(`'${text}'`), text)
    }
  })
})
