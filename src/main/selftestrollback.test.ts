import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import { app } from 'electron'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Build, UpdateStatus } from '@shared/types'
import {
  ROLLBACK_CHECK,
  ROLLBACK_DIR,
  rollbackScenario,
  type RollbackDeps
} from './selftestrollback.ts'
import type { CheckResult, PreviousBuild, SelfTestRequest } from './selftest.ts'
import { Store } from './store.ts'
import { Updater } from './update.ts'

/**
 * `update.rollback` on the device (M6-11): a real updater offers going back
 * after two crashes of this build and goes back to the build tested before,
 * all on copies in the test home, while both real images are only read.
 */

const RUNNING = 'b'.repeat(40)
const BEFORE = 'a'.repeat(40)
const IMAGE = 'Galleon-x86_64.AppImage'

const scratches: string[] = []
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-selftest-rollback-'))
  scratches.push(dir)
  return dir
}

const heldExit = app.exit
const heldRelaunch = app.relaunch
// The one Electron call an updater makes as it is made: the version it runs.
app.getVersion = () => '1.0.0'
afterEach(() => {
  for (const dir of scratches.splice(0)) rmSync(dir, { recursive: true, force: true })
  app.exit = heldExit
  app.relaunch = heldRelaunch
})

interface Setup {
  home: string
  installed: string
  previous: PreviousBuild
}

/** A test home, this build's image and the build before's, each elsewhere. */
function setup(): Setup {
  const home = scratch()
  const installed = join(scratch(), IMAGE)
  writeFileSync(installed, 'this build', { mode: 0o755 })
  const image = join(scratch(), IMAGE)
  writeFileSync(image, 'the build before', { mode: 0o755 })
  ;(globalThis as { BUILD_COMMIT?: string }).BUILD_COMMIT = RUNNING
  ;(globalThis as { BUILD_DATE?: string }).BUILD_DATE = '2026-12-08T10:00:00+00:00'
  return { home, installed, previous: { commit: BEFORE, image, builtAt: '2026-12-07T02:00:00Z' } }
}

function realUpdater(): Updater {
  return new Updater(new Store(join(scratch(), 'config')), () => undefined)
}

function request(previous: PreviousBuild | null): SelfTestRequest {
  return { previousBuild: previous } as SelfTestRequest
}

async function check(
  s: Setup,
  deps: Partial<RollbackDeps> = {},
  previous: PreviousBuild | null = s.previous,
  signal = new AbortController().signal
): Promise<CheckResult> {
  const answered = await rollbackScenario({
    home: s.home,
    installed: s.installed,
    commit: RUNNING,
    updater: realUpdater,
    ...deps
  })({ request: request(previous), signal } as Parameters<ReturnType<typeof rollbackScenario>>[0])
  assert.ok(!Array.isArray(answered))
  assert.equal(answered.id, ROLLBACK_CHECK)
  return answered
}

/** An updater that offers what it is told and goes back however it is told. */
function fakeUpdater(
  offer: UpdateStatus['rollback'],
  goBack: (image: string | undefined, leave: (image: string) => void) => Promise<void> = async (
    image,
    leave
  ) => leave(image ?? '')
): { updater: () => Updater; quits: number[] } {
  const quits: number[] = []
  const fake = {
    status: { rollback: null } as unknown as UpdateStatus,
    async watchStart() {
      fake.status = { rollback: offer } as unknown as UpdateStatus
    },
    goBack: (_: unknown, image: string | undefined, leave: (image: string) => void) =>
      goBack(image, leave),
    async quitting() {
      quits.push(1)
    }
  }
  return { updater: () => fake as unknown as Updater, quits }
}

const offering = (running: string, previous: string): UpdateStatus['rollback'] => ({
  running: { commit: running, builtAt: '' } as Build,
  previous: { commit: previous, builtAt: '' } as Build
})

describe('update.rollback', () => {
  test('two crashes offer the build before, and going back restores it by commit', async () => {
    const s = setup()
    const ended: unknown[] = []
    app.exit = ((code?: number) => ended.push(code)) as typeof app.exit
    app.relaunch = (() => ended.push('relaunch')) as typeof app.relaunch

    const result = await check(s)

    assert.deepEqual([result.result, result.reason], ['pass', null], JSON.stringify(result))
    assert.deepEqual(result.metrics, {
      runningCommit: RUNNING,
      previousCommit: BEFORE,
      offered: 1,
      restored: 1,
      declined: 1
    })
    // The run carries on: the rehearsal's going back neither quits nor relaunches.
    assert.deepEqual(ended, [])
    assert.equal(existsSync(join(s.home, ROLLBACK_DIR)), false)
    assert.equal(readFileSync(s.installed, 'utf8'), 'this build')
    assert.equal(readFileSync(s.previous.image, 'utf8'), 'the build before')
  })

  test('nothing to go back to, or no image to start from, is a skip', async () => {
    const s = setup()
    assert.deepEqual(pick(await check(s, {}, null)), ['skip', 'no-previous-build'])
    assert.deepEqual(pick(await check(s, { installed: null })), ['skip', 'not-appimage'])
    assert.deepEqual(pick(await check(s, {}, { ...s.previous, commit: RUNNING })), [
      'skip',
      'previous-is-this-build'
    ])
    rmSync(s.previous.image)
    assert.deepEqual(pick(await check(s)), ['skip', 'previous-image-gone'])
  })

  test('a build without its commit stamped fails', async () => {
    assert.deepEqual(pick(await check(setup(), { commit: '' })), ['fail', 'commit-unstamped'])
  })

  test('no offer, or an offer naming other builds, fails', async () => {
    const s = setup()
    const none = fakeUpdater(null)
    assert.deepEqual(pick(await check(s, { updater: none.updater })), ['fail', 'not-offered'])
    assert.deepEqual(none.quits, [1])
    const other = fakeUpdater(offering(RUNNING, 'c'.repeat(40)))
    assert.deepEqual(pick(await check(s, { updater: other.updater })), [
      'fail',
      'offer-names-other-builds'
    ])
  })

  test('going back that leaves this build in place, or never ends the run, fails', async () => {
    const s = setup()
    const stays = fakeUpdater(offering(RUNNING, BEFORE))
    const result = await check(s, { updater: stays.updater })
    assert.deepEqual(pick(result), ['fail', 'not-restored'])
    assert.equal(result.metrics.restored, 0)
    const silent = fakeUpdater(offering(RUNNING, BEFORE), async () => undefined)
    assert.deepEqual(pick(await check(s, { updater: silent.updater })), ['fail', 'not-ended'])
  })

  test('a real image changed fails above all, and only reading is allowed', async () => {
    const s = setup()
    const writes = fakeUpdater(offering(RUNNING, BEFORE), async (image, leave) => {
      writeFileSync(s.installed, 'written over')
      leave(image ?? '')
    })
    assert.deepEqual(pick(await check(s, { updater: writes.updater })), [
      'fail',
      'installed-image-changed'
    ])
    const s2 = setup()
    const touches = fakeUpdater(null, async () => undefined)
    const touching = touches.updater
    touches.updater = () => {
      writeFileSync(s2.previous.image, 'written over')
      return touching()
    }
    assert.deepEqual(pick(await check(s2, { updater: touches.updater })), [
      'fail',
      'previous-image-changed'
    ])
  })

  test('a rehearsal that cannot be made fails, and the test home is emptied', async () => {
    const s = setup()
    rmSync(s.previous.image)
    mkdirSync(s.previous.image)
    assert.deepEqual(pick(await check(s)), ['fail', 'rehearsal-failed'])
    assert.equal(existsSync(join(s.home, ROLLBACK_DIR)), false)
  })

  test('a stopped run is a skip, before or during the rehearsal', async () => {
    const s = setup()
    const stop = new AbortController()
    stop.abort()
    assert.deepEqual(pick(await check(s, {}, s.previous, stop.signal)), ['skip', 'aborted'])
    const during = new AbortController()
    const offers = fakeUpdater(offering(RUNNING, BEFORE))
    const makeOffer = offers.updater
    const stopping = (): Updater => {
      const made = makeOffer()
      const watch = made.watchStart.bind(made)
      ;(made as { watchStart: typeof made.watchStart }).watchStart = async (...args) => {
        await watch(...args)
        during.abort()
      }
      return made
    }
    assert.deepEqual(pick(await check(s, { updater: stopping }, s.previous, during.signal)), [
      'skip',
      'aborted'
    ])
    assert.equal(readFileSync(s.installed, 'utf8'), 'this build')
  })
})

function pick(result: CheckResult): [string, string | null] {
  return [result.result, result.reason]
}
