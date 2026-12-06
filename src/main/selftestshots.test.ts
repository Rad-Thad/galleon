import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Window } from 'happy-dom'
import { WAITS_ON_SERVER } from '@shared/spinner'
import {
  LIBRARY_SCREENS,
  NOT_REACHED,
  SCREENS,
  SHOTS_DIR,
  SHOT_MISSING,
  WAITING_ON_SERVER,
  screenProbe,
  takeScreenshots,
  type ShotsOptions
} from './selftestshots.ts'

/**
 * The self-test's screenshots, against a page that answers as scripted: which
 * screens are captured, which are never, and that a screen that will not draw
 * costs only its own shot.
 */

const scratches: string[] = []

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-selftest-shots-'))
  scratches.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of scratches.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

/** A page where every screen draws, unless `answers` says otherwise. */
function page(
  answers: Record<string, unknown> = {},
  png = PNG
): ShotsOptions['contents'] & { opened: string[] } {
  const opened: string[] = []
  return {
    opened,
    executeJavaScript: async (script: string) => {
      const screen = /data-screen=\\"([^"\\]+)\\"/.exec(script)?.[1] ?? ''
      opened.push(screen)
      return screen in answers ? answers[screen] : null
    },
    capturePage: (async () => ({
      toPNG: () => png
    })) as unknown as ShotsOptions['contents']['capturePage']
  }
}

const live = new AbortController().signal

describe('screenProbe', () => {
  test('is a script the page can parse, naming the screen and the time', () => {
    const script = screenProbe('settings', 4321)
    assert.doesNotThrow(() => new Function(`return ${script}`))
    assert.match(script, /\[data-route=\\"settings\\"\]/)
    assert.match(script, /\[data-screen=\\"settings\\"\]/)
    assert.match(script, /4321/)
  })
})

/**
 * The probe run against a page: a menu item whose click draws the screen, a
 * spinner inside it for `spinnerMs` (forever when null), or no screen at all.
 * `onServer` marks spinners as the server's: the first `onServer` of them,
 * after the screen's own spinner when `spinnerMs` is given.
 */
async function probe(
  screen: string,
  options: {
    menu?: boolean
    draws?: boolean
    spinnerMs?: number | null
    onServer?: number
    serverMs?: number | null
    timeoutMs?: number
  }
): Promise<unknown> {
  const {
    menu = true,
    draws = true,
    spinnerMs = null,
    onServer = 0,
    serverMs = null,
    timeoutMs = 300
  } = options
  const window = new Window({ url: 'http://localhost/' })
  const document = window.document
  try {
    if (menu) {
      const nav = document.createElement('nav')
      nav.className = 'topbar__nav'
      const item = document.createElement('button')
      item.setAttribute('data-route', screen)
      item.addEventListener('click', () => {
        if (!draws) return
        const here = document.createElement('div')
        here.setAttribute('data-screen', screen)
        for (let n = 0; n < onServer; n += 1) {
          const server = document.createElement('div')
          server.className = 'spinner'
          server.setAttribute(WAITS_ON_SERVER, '')
          here.appendChild(server)
          if (serverMs !== null) setTimeout(() => server.remove(), serverMs)
        }
        const spinner = document.createElement('div')
        spinner.className = 'spinner'
        here.appendChild(spinner)
        document.body.appendChild(here)
        if (spinnerMs !== null) setTimeout(() => spinner.remove(), spinnerMs)
      })
      nav.appendChild(item)
      document.body.appendChild(nav)
    }
    const run = new Function(
      'document',
      'requestAnimationFrame',
      `return ${screenProbe(screen, timeoutMs)}`
    ) as (doc: unknown, raf: (done: () => void) => void) => Promise<unknown>
    const doc = Object.assign(document, { getAnimations: () => [] })
    return await run(doc, (done) => setTimeout(done, 1))
  } finally {
    await window.happyDOM.close()
  }
}

describe('screenProbe in a page', () => {
  test('a screen that draws once its spinner goes is reached', async () => {
    assert.equal(await probe('emulators', { spinnerMs: 20 }), null)
  })

  test('a spinner that outlasts the wait is still loading, not undrawn', async () => {
    assert.equal(await probe('emulators', { spinnerMs: null }), NOT_REACHED.stillLoading)
  })

  test("with only the server's spinner left when the wait ends, the screen is reached and says so", async () => {
    assert.equal(
      await probe('emulators', { spinnerMs: 20, onServer: 1, serverMs: null }),
      WAITING_ON_SERVER
    )
  })

  test("the server's spinner is still waited for, and gone in time it is a plain reach", async () => {
    assert.equal(await probe('emulators', { spinnerMs: 20, onServer: 2, serverMs: 60 }), null)
  })

  test("the screen's own spinner beside the server's is still loading", async () => {
    assert.equal(
      await probe('emulators', { spinnerMs: null, onServer: 1, serverMs: null }),
      NOT_REACHED.stillLoading
    )
  })

  test('a screen that never appears is not drawn', async () => {
    assert.equal(await probe('emulators', { draws: false }), NOT_REACHED.notDrawn)
  })

  test('a menu without the item says so', async () => {
    assert.equal(await probe('emulators', { menu: false }), NOT_REACHED.noMenuItem)
  })
})

describe('takeScreenshots', () => {
  test('each screen is opened and captured once, in the order asked for', async () => {
    const results = scratch()
    const contents = page()
    const outcome = await takeScreenshots({
      contents,
      resultsDir: results,
      screens: ['settings', 'bios', 'settings'],
      signal: live
    })
    assert.deepEqual(outcome, {
      evidence: [`${SHOTS_DIR}/settings.png`, `${SHOTS_DIR}/bios.png`],
      missing: [],
      withheld: [],
      waiting: []
    })
    assert.deepEqual(contents.opened, ['settings', 'bios'])
    assert.deepEqual(readFileSync(join(results, SHOTS_DIR, 'bios.png')), PNG)
    // Written whole: nothing half-written is left for the bridge to publish.
    assert.deepEqual(readdirSync(join(results, SHOTS_DIR)).sort(), ['bios.png', 'settings.png'])
  })

  test('screens that draw the library are never opened or captured', async () => {
    const results = scratch()
    const contents = page()
    const outcome = await takeScreenshots({
      contents,
      resultsDir: results,
      screens: [...LIBRARY_SCREENS],
      signal: live
    })
    assert.deepEqual(outcome.withheld, [...LIBRARY_SCREENS])
    assert.deepEqual(outcome.evidence, [])
    assert.deepEqual(outcome.missing, [])
    assert.deepEqual(contents.opened, [])
    assert.ok(!existsSync(join(results, SHOTS_DIR)))
  })

  test('no screen is both captured and withheld', () => {
    for (const screen of SCREENS) assert.ok(!LIBRARY_SCREENS.has(screen), screen)
  })

  test('a screen this build does not know is missing, and never reaches the page or a file name', async () => {
    const results = scratch()
    const contents = page()
    const outcome = await takeScreenshots({
      contents,
      resultsDir: results,
      screens: ['../../escape', 'settings"]'],
      signal: live
    })
    assert.deepEqual(outcome.missing, [
      `../../escape:${SHOT_MISSING.unknown}`,
      `settings"]:${SHOT_MISSING.unknown}`
    ])
    assert.deepEqual(contents.opened, [])
  })

  test('a screen that does not draw, or a capture that fails, costs only its own shot', async () => {
    const results = scratch()
    const outcome = await takeScreenshots({
      contents: page({ bios: 'not-drawn' }),
      resultsDir: results,
      screens: ['bios', 'settings'],
      signal: live
    })
    assert.deepEqual(outcome.missing, [`bios:${SHOT_MISSING.notReached}:${NOT_REACHED.notDrawn}`])
    assert.deepEqual(outcome.evidence, [`${SHOTS_DIR}/settings.png`])

    const loading = await takeScreenshots({
      contents: page({ emulators: NOT_REACHED.stillLoading }),
      resultsDir: results,
      screens: ['emulators'],
      signal: live
    })
    assert.deepEqual(loading.missing, [
      `emulators:${SHOT_MISSING.notReached}:${NOT_REACHED.stillLoading}`
    ])

    const stranger = await takeScreenshots({
      contents: page({ emulators: 'something else <b>' }),
      resultsDir: results,
      screens: ['emulators'],
      signal: live
    })
    assert.deepEqual(stranger.missing, [
      `emulators:${SHOT_MISSING.notReached}:${NOT_REACHED.probeFailed}`
    ])

    const broken = page()
    broken.executeJavaScript = async () => Promise.reject(new Error('gone'))
    const threw = await takeScreenshots({
      contents: broken,
      resultsDir: results,
      screens: ['emulators'],
      signal: live
    })
    assert.deepEqual(threw.missing, [
      `emulators:${SHOT_MISSING.notReached}:${NOT_REACHED.probeFailed}`
    ])

    const empty = await takeScreenshots({
      contents: page({}, Buffer.alloc(0)),
      resultsDir: results,
      screens: ['emulators'],
      signal: live
    })
    assert.deepEqual(empty.missing, [`emulators:${SHOT_MISSING.captureFailed}`])

    const refused = page()
    refused.capturePage = (async () =>
      Promise.reject(new Error('no frame'))) as unknown as ShotsOptions['contents']['capturePage']
    const failed = await takeScreenshots({
      contents: refused,
      resultsDir: results,
      screens: ['emulators'],
      signal: live
    })
    assert.deepEqual(failed.missing, [`emulators:${SHOT_MISSING.captureFailed}`])
    assert.ok(!existsSync(join(results, SHOTS_DIR, 'emulators.png')))
  })

  test("a screen reached with the server's answer still out is captured and listed as waiting", async () => {
    const results = scratch()
    const outcome = await takeScreenshots({
      contents: page({ emulators: WAITING_ON_SERVER }),
      resultsDir: results,
      screens: ['emulators', 'settings'],
      signal: live
    })
    assert.deepEqual(outcome, {
      evidence: [`${SHOTS_DIR}/emulators.png`, `${SHOTS_DIR}/settings.png`],
      missing: [],
      withheld: [],
      waiting: ['emulators']
    })

    // Not captured is missing, not waiting.
    const refused = page({ emulators: WAITING_ON_SERVER })
    refused.capturePage = (async () =>
      Promise.reject(new Error('no frame'))) as unknown as ShotsOptions['contents']['capturePage']
    const failed = await takeScreenshots({
      contents: refused,
      resultsDir: scratch(),
      screens: ['emulators'],
      signal: live
    })
    assert.deepEqual(failed.missing, [`emulators:${SHOT_MISSING.captureFailed}`])
    assert.deepEqual(failed.waiting, [])
  })

  test('a page that never answers is given up on', async () => {
    const stalled = page()
    stalled.executeJavaScript = () => new Promise(() => {})
    const outcome = await takeScreenshots({
      contents: stalled,
      resultsDir: scratch(),
      screens: ['settings'],
      signal: live,
      timeoutMs: 5
    })
    assert.deepEqual(outcome.missing, [
      `settings:${SHOT_MISSING.notReached}:${NOT_REACHED.pageStopped}`
    ])
  })

  test('an abort ends the wait for a screen, and nothing after it is opened', async () => {
    const stop = new AbortController()
    const stalled = page()
    let calls = 0
    stalled.executeJavaScript = () => {
      calls += 1
      return new Promise(() => {})
    }
    const pending = takeScreenshots({
      contents: stalled,
      resultsDir: scratch(),
      screens: ['settings', 'bios'],
      signal: stop.signal
    })
    stop.abort()
    const outcome = await pending
    assert.deepEqual(outcome.missing, [
      `settings:${SHOT_MISSING.aborted}`,
      `bios:${SHOT_MISSING.aborted}`
    ])
    assert.equal(calls, 1)
  })
})
