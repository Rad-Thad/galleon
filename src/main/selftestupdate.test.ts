import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  READY_SHOT,
  REHEARSAL_DIR,
  UPDATE_CHECK,
  UPDATE_SOURCE_VARIABLE,
  CAPTURE_TRIES,
  NOTICE_BOX_SCRIPT,
  NOTICE_SCRIPT,
  OPEN_SYSTEM_SCRIPT,
  readyPage,
  updateScenario,
  updateSource,
  type ReadyShown,
  type UpdateDeps
} from './selftestupdate.ts'
import type { CheckResult, SelfTestRequest } from './selftest.ts'
import type { Rehearsal } from './update.ts'

/**
 * `update.verify` on the device: the verdict comes from `Updater.rehearse`,
 * and the scenario adds what it cannot say about itself, that the installed
 * image was left alone and the test home emptied.
 */

const scratches: string[] = []

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-selftest-update-'))
  scratches.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of scratches.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const GOOD: Rehearsal = { failure: null, name: 'Galleon-aarch64.AppImage', bytes: 9 }

async function check(
  deps: Partial<UpdateDeps> = {},
  signal = new AbortController().signal
): Promise<CheckResult> {
  const answered = await updateScenario({
    rehearse: async () => GOOD,
    home: scratch(),
    installed: null,
    ...deps
  })({
    request: {} as SelfTestRequest,
    safety: {} as never,
    signal
  })
  assert.ok(!Array.isArray(answered))
  return answered
}

describe('update.verify', () => {
  test('passes on a good rehearsal, inside the test home, which is emptied after', async () => {
    const home = scratch()
    let given = ''
    const result = await check({
      home,
      rehearse: async (dir) => {
        given = dir
        assert.ok(existsSync(dir))
        writeFileSync(join(dir, 'left-behind'), 'x')
        return GOOD
      }
    })
    assert.equal(result.id, UPDATE_CHECK)
    assert.equal(result.result, 'pass')
    assert.deepEqual(result.metrics, { image: GOOD.name, bytes: 9 })
    assert.equal(given, join(home, REHEARSAL_DIR))
    assert.equal(existsSync(given), false)
  })

  test("the rehearsal's failure is the check's reason", async () => {
    for (const failure of [
      'no-image',
      'no-checksums',
      'no-digest',
      'matching-refused',
      'corrupted-accepted'
    ] as const) {
      const result = await check({ rehearse: async () => ({ ...GOOD, failure }) })
      assert.equal(result.result, 'fail')
      assert.equal(result.reason, failure)
    }
  })

  test('a channel that cannot be read fails, and the folder is still removed', async () => {
    const home = scratch()
    const result = await check({
      home,
      rehearse: async () => {
        throw new Error('GitHub responded 503 at some-host.example')
      }
    })
    assert.equal(result.result, 'fail')
    assert.equal(result.reason, 'channel-unreadable')
    assert.equal(JSON.stringify(result).includes('some-host'), false)
    assert.equal(existsSync(join(home, REHEARSAL_DIR)), false)
  })

  test('an installed image that changed fails, whatever the rehearsal says', async () => {
    const installed = join(scratch(), 'Galleon-aarch64.AppImage')
    writeFileSync(installed, 'the installed version')
    const result = await check({
      installed,
      rehearse: async () => {
        writeFileSync(installed, 'something else entirely')
        return GOOD
      }
    })
    assert.equal(result.result, 'fail')
    assert.equal(result.reason, 'installed-image-changed')
  })

  test('a run stopped by the player ends the rehearsal and is a skip, with the folder gone', async () => {
    const home = scratch()
    const stop = new AbortController()
    let heard = false
    const result = await check(
      {
        home,
        rehearse: (_dir, signal) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => {
              heard = true
              reject(signal.reason)
            })
            stop.abort()
          })
      },
      stop.signal
    )
    assert.ok(heard)
    assert.equal(result.result, 'skip')
    assert.equal(result.reason, 'aborted')
    assert.equal(existsSync(join(home, REHEARSAL_DIR)), false)
  })

  test('a run already stopped does not start the rehearsal', async () => {
    const stop = new AbortController()
    stop.abort()
    let started = false
    const result = await check(
      {
        rehearse: async () => {
          started = true
          return GOOD
        }
      },
      stop.signal
    )
    assert.equal(started, false)
    assert.equal(result.reason, 'aborted')
  })

  test('an installed image left alone passes', async () => {
    const installed = join(scratch(), 'Galleon-aarch64.AppImage')
    writeFileSync(installed, 'the installed version')
    assert.equal((await check({ installed })).result, 'pass')
  })
})

describe('update.verify, the staged update on screen (M3-09)', () => {
  const shown = (over: Partial<ReadyShown> = {}): ReadyShown => ({
    steam: true,
    quitExplained: true,
    restartOffered: false,
    quitOffered: true,
    png: Buffer.from('png'),
    ...over
  })

  test('under Steam it passes once the notice says to quit and press Play, and keeps the shot', async () => {
    const results = scratch()
    const result = await check({ showReady: async () => shown(), resultsDir: results })
    assert.deepEqual([result.result, result.reason], ['pass', null])
    assert.deepEqual(result.evidence, [READY_SHOT])
    assert.ok(existsSync(join(results, READY_SHOT)))
    assert.equal(result.metrics.steam, 1)
    assert.equal(result.metrics.quitExplained, 1)
  })

  test('under Steam a notice that does not say so fails', async () => {
    const result = await check({
      showReady: async () => shown({ quitExplained: false }),
      resultsDir: scratch()
    })
    assert.deepEqual([result.result, result.reason], ['fail', 'quit-not-explained'])
  })

  test('under Steam a restart offered, or no quit, fails', async () => {
    const offered = await check({
      showReady: async () => shown({ restartOffered: true }),
      resultsDir: scratch()
    })
    assert.deepEqual([offered.result, offered.reason], ['fail', 'restart-offered'])
    const noQuit = await check({
      showReady: async () => shown({ quitOffered: false }),
      resultsDir: scratch()
    })
    assert.deepEqual([noQuit.result, noQuit.reason], ['fail', 'quit-not-offered'])
  })

  test('outside Steam a restart is offered instead, recorded and not judged', async () => {
    const result = await check({
      showReady: async () =>
        shown({ steam: false, quitExplained: false, restartOffered: true, quitOffered: false }),
      resultsDir: scratch()
    })
    assert.deepEqual([result.result, result.reason], ['pass', null])
    assert.equal(result.metrics.steam, 0)
    assert.equal(result.metrics.restartOffered, 1)
    assert.equal(result.metrics.quitOffered, 0)
  })

  test('a notice never drawn, or not captured, fails', async () => {
    assert.equal((await check({ showReady: async () => null })).reason, 'ready-not-shown')
    assert.equal(
      (await check({ showReady: async () => shown({ png: null }), resultsDir: scratch() })).reason,
      'ready-not-captured'
    )
  })

  test('a rehearsal that failed never stages anything', async () => {
    let asked = false
    const result = await check({
      rehearse: async () => ({ ...GOOD, failure: 'no-image' }),
      showReady: async () => {
        asked = true
        return shown()
      }
    })
    assert.equal(result.reason, 'no-image')
    assert.equal(asked, false)
  })
})

describe('the release a self-test rehearses', () => {
  const env = { [UPDATE_SOURCE_VARIABLE]: ' http://127.0.0.1:8080/canary.json ' }

  test('is the one named in a self-test', () => {
    assert.equal(updateSource(env, true), 'http://127.0.0.1:8080/canary.json')
  })

  test('is ignored outside a self-test, and the canary is read', () => {
    assert.equal(updateSource(env, false), null)
  })

  test('is the canary when none is named', () => {
    assert.equal(updateSource({}, true), null)
    assert.equal(updateSource({ [UPDATE_SOURCE_VARIABLE]: '  ' }, true), null)
  })
})

describe('the staged notice in the page', () => {
  const QUIT = 'Quit Galleon and press Play again'
  const RECT = { x: 1, y: 2, width: 30, height: 40 }
  // The page draws Quit beside the sentence and Restart without it.
  const quitless = (notice: string) => !notice.includes(QUIT)

  /** A page whose notice, when `moved` says so for a capture, is elsewhere by the time it is measured again. */
  function page(
    opened: boolean,
    notice: string | null,
    moved: (capture: number) => boolean = () => false
  ) {
    const done: string[] = []
    let captures = 0
    const contents = {
      send: (channel: string, status: unknown) => {
        done.push(`${channel}:${(status as { state: string }).state}`)
      },
      executeJavaScript: async (script: string) => {
        if (script === OPEN_SYSTEM_SCRIPT) {
          done.push('open')
          return opened
        }
        if (script === NOTICE_BOX_SCRIPT) {
          done.push('measure')
          return moved(captures) ? { ...RECT, y: RECT.y + 100 } : RECT
        }
        assert.equal(script, NOTICE_SCRIPT)
        done.push('notice')
        return notice === null
          ? null
          : { ...RECT, text: notice, restart: quitless(notice), quit: !quitless(notice) }
      },
      capturePage: async (area: unknown) => {
        assert.deepEqual(area, RECT)
        captures += 1
        done.push('capture')
        return { toPNG: () => Buffer.from('png') }
      }
    }
    return { contents: contents as never, done }
  }

  const staged = () => ({ state: 'ready' })
  const real = () => ({ state: 'idle' })

  test('stages the status only once Settings is open, and puts the real one back', async () => {
    const { contents, done } = page(true, `Galleon is ready. ${QUIT}.`)
    const shown = await readyPage(contents, staged, real, QUIT)()
    assert.deepEqual(done, [
      'open',
      'update:status:ready',
      'notice',
      'capture',
      'measure',
      'update:status:idle'
    ])
    assert.deepEqual(shown, {
      steam: true,
      quitExplained: true,
      restartOffered: false,
      quitOffered: true,
      png: Buffer.from('png')
    })
  })

  test('under Steam, a notice without the sentence is not explained', async () => {
    const { contents } = page(true, 'Galleon is ready. Restart now.')
    const shown = await readyPage(contents, staged, real, QUIT)()
    assert.equal(shown?.quitExplained, false)
  })

  test('outside Steam, the sentence is not looked for', async () => {
    const { contents } = page(true, 'Galleon is ready. Restart now.')
    assert.deepEqual(await readyPage(contents, staged, real, null)(), {
      steam: false,
      quitExplained: false,
      restartOffered: true,
      quitOffered: false,
      png: Buffer.from('png')
    })
  })

  test('a notice that moved during the capture is captured again', async () => {
    const { contents, done } = page(true, QUIT, (capture) => capture === 1)
    const shown = await readyPage(contents, staged, real, QUIT)()
    assert.deepEqual(shown?.png, Buffer.from('png'))
    assert.equal(done.filter((step) => step === 'capture').length, 2)
  })

  test('a notice that never holds still through a capture is not captured', async () => {
    const { contents, done } = page(true, QUIT, () => true)
    const shown = await readyPage(contents, staged, real, QUIT)()
    assert.equal(shown?.png, null)
    assert.equal(done.filter((step) => step === 'capture').length, CAPTURE_TRIES)
    assert.equal(done.at(-1), 'update:status:idle')
  })

  test('Settings that never opened stages nothing', async () => {
    const { contents, done } = page(false, null)
    assert.equal(await readyPage(contents, staged, real, QUIT)(), null)
    assert.deepEqual(done, ['open'])
  })

  test('a notice that never drew is null, and the real status is put back', async () => {
    const { contents, done } = page(true, null)
    assert.equal(await readyPage(contents, staged, real, QUIT)(), null)
    assert.deepEqual(done, ['open', 'update:status:ready', 'notice', 'update:status:idle'])
  })
})
