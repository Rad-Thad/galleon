import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { atHome, startApp, type App, type Pad } from './driver.ts'
import { startFakeRomm, type FakeRomm } from './server.ts'
import { FOCUS_POLL_MS, FOCUSED_APP_ATOM } from '../../src/main/focusstate.ts'
import { openDisplay, type X11 } from '../../src/main/x11.ts'

/**
 * M3-03: Galleon sleeps while another app has the screen, and wakes when it
 * is back, through the same path as under gamescope. The test stands in for
 * gamescope on the run's own display: it writes `GAMESCOPE_FOCUSED_APP` on the
 * root window, and the app, started with a `SteamAppId` and a shortcut's
 * `SteamGameId` of its own, reads it as it would in Game Mode.
 *
 * What sleeps is counted at the page's globals rather than inside Galleon:
 * every frame loop asks for its next frame through `requestAnimationFrame`,
 * and every interval is armed again through `setInterval` when it wakes, so
 * after one sleep and wake both counts take in every loop without naming one.
 */

const OWN_APP = 3141592653
const OTHER_APP = 1145360
/** The shortcut's app id that Steam's `SteamGameId` carries in its high bits. */
const SHORTCUT_APP = 2847193715
const SHORTCUT_GAME_ID = String((BigInt(SHORTCUT_APP) << 32n) | 0x02000000n)
/** CARDINAL, the type gamescope writes the property in. */
const CARDINAL = 6
/** How long callbacks are counted for, each time. */
const WINDOW_MS = 2000
/** Ample for the watch to have asked gamescope and the page to have heard. */
const SETTLE_MS = FOCUS_POLL_MS * 2 + 500

/** Counts frame callbacks and interval callbacks armed from here on. */
const COUNT = `(() => {
  if (window.__frames !== undefined) return true
  window.__frames = 0
  window.__ticks = 0
  const ask = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = (callback) =>
    ask((timestamp) => { window.__frames += 1; callback(timestamp) })
  const every = window.setInterval.bind(window)
  window.setInterval = (callback, ms, ...rest) =>
    every((...args) => { window.__ticks += 1; callback(...args) }, ms, ...rest)
  return true
})()`

/** Frame and interval callbacks the page ran over one window. */
async function countOver(app: App): Promise<{ frames: number; ticks: number }> {
  const read = (): Promise<{ frames: number; ticks: number }> =>
    app.read('({ frames: window.__frames, ticks: window.__ticks })')
  const first = await read()
  await new Promise((done) => setTimeout(done, WINDOW_MS))
  const last = await read()
  return { frames: last.frames - first.frames, ticks: last.ticks - first.ticks }
}

const settle = (): Promise<void> => new Promise((done) => setTimeout(done, SETTLE_MS))

let server: FakeRomm
let app: App
let display: X11
let atom: number
let pad: Pad

/** Standard mapping: the D-pad's down. */
const DOWN = 13

/** Says, as gamescope does, which Steam app is in front. */
async function inFront(appId: number): Promise<void> {
  assert.equal(await display.setProperty32(display.root, atom, CARDINAL, [appId]), true)
}

before(async () => {
  const opened = await openDisplay(process.env)
  assert.ok(opened, 'the test display should open')
  display = opened
  const interned = await display.internAtom(FOCUSED_APP_ATOM)
  assert.ok(interned)
  atom = interned
  // Before the app starts: its reader gives up for good on a display where
  // gamescope never set the property.
  await inFront(OWN_APP)
  server = await startFakeRomm()
  app = await startApp({
    env: { SteamAppId: String(OWN_APP), SteamGameId: SHORTCUT_GAME_ID },
    baseUrl: server.baseUrl,
    token: server.token,
    // On, so the overlay's frame loop and its power read are among those
    // that must stop.
    settings: { perfOverlay: true }
  })
})

after(async () => {
  await pad?.unplug()
  await app?.stop()
  await server?.close().catch(() => undefined)
  // Nothing in front, which says nothing, for whatever the display runs next.
  if (display) {
    await display.setProperty32(display.root, atom, CARDINAL, [0])
    display.close()
  }
})

describe('sleeping while another app has the screen', () => {
  test('awake at Home, it draws and its timers run', async () => {
    await atHome(app)
    await app.waitFor(`document.querySelector('[data-perf-overlay]')`, 'the perf overlay')
    await app.read(COUNT)
    pad = await app.plugInPad()
    // One sleep and wake, so every interval is armed again where it is counted.
    await inFront(OTHER_APP)
    await settle()
    await inFront(OWN_APP)
    await settle()
    const awake = await countOver(app)
    assert.ok(awake.frames > 0, 'frames while it has the screen')
    assert.ok(awake.ticks > 0, 'interval callbacks while it has the screen')
  })

  test('with another app in front, no frame and no timer runs', async () => {
    await inFront(OTHER_APP)
    await settle()
    assert.deepEqual(await countOver(app), { frames: 0, ticks: 0 })
    // Nothing reads the pad either: a press meant for the other app moves nothing.
    const highlighted = await app.focused()
    await pad.tap(DOWN)
    await new Promise((done) => setTimeout(done, WINDOW_MS))
    assert.equal(await app.focused(), highlighted)
  })

  test('back in front, it draws and its timers run again', async () => {
    await inFront(OWN_APP)
    await settle()
    const back = await countOver(app)
    assert.ok(back.frames > 0, 'frames again once it is back')
    assert.ok(back.ticks > 0, 'interval callbacks again once it is back')
    // And the pad is read again: a press moves the highlight.
    const highlighted = await app.focused()
    await pad.tap(DOWN)
    let now = highlighted
    for (let i = 0; i < 50 && now === highlighted; i += 1) {
      await new Promise((done) => setTimeout(done, 100))
      now = await app.focused()
    }
    assert.notEqual(now, highlighted, 'the highlight should move on a press once it is back')
  })

  test("named by its shortcut's app id rather than SteamAppId, it stays awake", async () => {
    await inFront(OTHER_APP)
    await settle()
    await inFront(SHORTCUT_APP)
    await settle()
    const awake = await countOver(app)
    assert.ok(awake.frames > 0, 'frames while gamescope names its shortcut')
    assert.ok(awake.ticks > 0, 'interval callbacks while gamescope names its shortcut')
  })
})
