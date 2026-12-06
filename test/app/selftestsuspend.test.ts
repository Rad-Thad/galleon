import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { FOCUS_FACT_ATOMS, FOCUSED_APP_ATOM, WINDOW_APP_ATOM } from '../../src/main/focusstate.ts'
import { SUMMARY_FILE, type Summary } from '../../src/main/selftest.ts'
import {
  STEAM_LAUNCHED,
  STEAM_PROMPT,
  TARGET_ENDED,
  TARGET_STARTED
} from '../../src/main/selfteststeam.ts'
import { BLANK_SHARE } from '../../src/main/selftestsuspend.ts'
import { openDisplay, type X11 } from '../../src/main/x11.ts'
import { REQUEST, homes, runWithRequest } from './selftestrun.ts'
import { startFakeRomm } from './server.ts'

/**
 * M3-03: `focus.suspend`'s half behind the Steam target, through the real
 * `steam.launch`. This test marks the target's start and end, as `target.sh`
 * does, answers as run.sh does, and stands in for gamescope on the run's own display, naming the
 * target in front while it is up and Galleon once it has ended (see
 * `sleep.test.ts`).
 */

const OWN_APP = 3141592653
const TARGET_APP = 2718281828
/** CARDINAL, the type gamescope writes the property in. */
const CARDINAL = 6
/** As `target.sh` holds it, so the count is over before the target ends. */
const HOLD_MS = 10_000

let display: X11
let atom: number

const inFront = async (appId: number): Promise<void> => {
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
  const gfx = await display.internAtom(FOCUS_FACT_ATOMS.gfx)
  assert.ok(gfx)
  assert.equal(await display.setProperty32(display.root, gfx, CARDINAL, [OWN_APP]), true)
})

/** Ties every top-level window to Galleon's app, as gamescope reads it off a window. */
const tieWindows = async (): Promise<void> => {
  const steamGame = await display.internAtom(WINDOW_APP_ATOM)
  assert.ok(steamGame)
  for (const window of (await display.queryTree(display.root)) ?? []) {
    await display.setProperty32(window, steamGame, CARDINAL, [OWN_APP])
  }
}

after(async () => {
  if (display) {
    await display.setProperty32(display.root, atom, CARDINAL, [0])
    const gfx = await display.internAtom(FOCUS_FACT_ATOMS.gfx)
    if (gfx) await display.setProperty32(display.root, gfx, CARDINAL, [0])
    display.close()
  }
})

test('nothing runs behind a Steam target gamescope names in front, and Galleon draws after it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-selftest-suspend-'))
  homes.push(dir)
  const handshake = join(dir, 'handshake')
  mkdirSync(handshake)

  // Steam's half and run.sh's: the target started once the launch is said
  // (no Steam client is on a test machine, so its command fails to start),
  // the answer, and the target's screen and end.
  const there = (name: string): boolean => existsSync(join(handshake, name))
  let answered = false
  let shownAt: number | null = null
  let ended = false
  const server = await startFakeRomm()
  const harness = setInterval(() => {
    // Until the launch: the app reads its window's app just before it.
    if (!answered) void tieWindows()
    if (!answered && there(STEAM_LAUNCHED)) {
      answered = true
      writeFileSync(join(handshake, TARGET_STARTED), '')
      // As run.sh: only once the target has started.
      writeFileSync(join(handshake, STEAM_PROMPT), 'none\n')
    }
    if (shownAt === null && there(TARGET_STARTED)) {
      shownAt = Date.now()
      void inFront(TARGET_APP)
    }
    if (shownAt !== null && !ended && Date.now() - shownAt >= HOLD_MS) {
      ended = true
      void inFront(OWN_APP).then(() => writeFileSync(join(handshake, TARGET_ENDED), ''))
    }
  }, 50)
  try {
    const gameid = ((BigInt(TARGET_APP) << 32n) | 0x02000000n).toString()
    const { code, results } = await runWithRequest(
      {
        ...REQUEST,
        handshakeDir: handshake,
        steamTarget: gameid,
        checks: ['steam.launch', 'focus.suspend']
      },
      // Signed in, as on the device: signed out, Home never comes, and the
      // self-test's own wait for it asks for frames the whole run.
      server,
      undefined,
      { SteamAppId: String(OWN_APP) }
    )
    assert.equal(code, 0)
    const summary = JSON.parse(readFileSync(join(results, SUMMARY_FILE), 'utf8')) as Summary
    const checks = new Map(summary.checks.map((c) => [c.id, c]))
    const launch = checks.get('steam.launch')
    assert.equal(launch?.result, 'pass', JSON.stringify(launch))
    assert.equal(launch?.metrics.targetEnded, 1)
    const suspend = checks.get('focus.suspend')
    assert.ok(suspend, 'focus.suspend reported')
    const m = suspend.metrics
    // No emulator was asked for, so the check is a skip on that half alone.
    assert.equal(suspend.reason, 'no-game-shown', JSON.stringify(suspend))
    assert.equal(m['target.focused'], 'target', JSON.stringify(m))
    assert.equal(m['target.focusedBefore'], 'galleon')
    // The rest, read off the real display and the app's own window.
    assert.equal(m['target.before.gfx'], 'galleon', JSON.stringify(m))
    assert.equal(m['target.before.window'], 'galleon', JSON.stringify(m))
    assert.equal(m['target.before.baselayer'], 'none')
    assert.equal(m['target.focusedAfter'], 'galleon')
    assert.equal(typeof m['target.returnMs'], 'number')
    assert.equal(m['target.frames'], 0)
    assert.equal(m['target.intervals'], 0)
    assert.equal(m['target.timeouts'], 0)
    // Timed from the real watch waking the page, once gamescope named Galleon again.
    assert.equal(typeof m['target.wakeMs'], 'number', JSON.stringify(m))
    assert.ok((m['target.redrawMs'] as number) >= (m['target.wakeMs'] as number))
    // The real capture of the window after the return: a screen, not one colour.
    assert.equal(m['target.shotPixels'], 1)
    assert.ok((m['target.shotSameShare'] as number) < BLANK_SHARE, JSON.stringify(m))
  } finally {
    clearInterval(harness)
    await inFront(OWN_APP)
    await server.close()
  }
})
