import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  READY_SHOT,
  REHEARSAL_DIR,
  UPDATE_CHECK,
  updateScenario,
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

  test('outside Steam a restart is offered instead, recorded and not judged', async () => {
    const result = await check({
      showReady: async () => shown({ steam: false, quitExplained: false }),
      resultsDir: scratch()
    })
    assert.deepEqual([result.result, result.reason], ['pass', null])
    assert.equal(result.metrics.steam, 0)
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
