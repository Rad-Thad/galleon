import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import {
  FOCUSED_APP_ATOM,
  FocusWatch,
  focusState,
  focusDisplays,
  GAMESCOPE_DISPLAY,
  gamescopeReader,
  ownSteamApps,
  shortcutApp,
  type FocusState
} from './focusstate.ts'
import type { X11 } from './x11.ts'

const OWN = 3141592653
const GAME = 1145360
const shown = { focused: true, visible: true }

describe('the focus decision', () => {
  test("from the window alone, when gamescope can't be asked", () => {
    assert.equal(focusState(shown, null), 'foreground')
    assert.equal(focusState({ focused: false, visible: true }, null), 'background')
    assert.equal(focusState({ focused: true, visible: false }, null), 'background')
  })

  test("gamescope's word wins over the window's either way", () => {
    // Behind a game, a window under gamescope may never hear it lost the screen.
    assert.equal(focusState(shown, { focusedApp: GAME, ownApps: [OWN] }), 'background')
    assert.equal(
      focusState({ focused: false, visible: true }, { focusedApp: OWN, ownApps: [OWN] }),
      'foreground'
    )
  })

  test("a game of Galleon's own is in front whatever the window and gamescope say", () => {
    // Its emulator inherits Galleon's app id, so gamescope names Galleon.
    assert.equal(focusState(shown, { focusedApp: OWN, ownApps: [OWN] }, true), 'background')
    assert.equal(focusState(shown, null, true), 'background')
    assert.equal(focusState(shown, null, false), 'foreground')
  })

  test('gamescope with nothing in front says nothing, and the window decides', () => {
    assert.equal(focusState(shown, { focusedApp: 0, ownApps: [OWN] }), 'foreground')
    assert.equal(
      focusState({ focused: false, visible: false }, { focusedApp: 0, ownApps: [OWN] }),
      'background'
    )
  })
})

describe("Galleon's own Steam app ids", () => {
  // A non-Steam shortcut's game id: its app id in the high 32 bits.
  const SHORTCUT = 2847193715
  const GAME_ID = String((BigInt(SHORTCUT) << 32n) | 0x02000000n)

  test('are read from SteamAppId, and anything else is none', () => {
    assert.deepEqual(ownSteamApps({ SteamAppId: ` ${OWN} ` }), [OWN])
    for (const value of [undefined, '', '0', '-4', '12a', '1e3', '99999999999999999999']) {
      assert.deepEqual(ownSteamApps({ SteamAppId: value }), [], String(value))
    }
  })

  test("include the shortcut's app id that SteamGameId carries", () => {
    assert.deepEqual(ownSteamApps({ SteamAppId: String(OWN), SteamGameId: GAME_ID }), [
      OWN,
      SHORTCUT
    ])
    assert.deepEqual(ownSteamApps({ SteamGameId: GAME_ID }), [SHORTCUT])
    // Once, when both name the same app.
    assert.deepEqual(ownSteamApps({ SteamAppId: String(SHORTCUT), SteamGameId: GAME_ID }), [
      SHORTCUT
    ])
    // A Steam game's id has nothing in its high bits.
    assert.deepEqual(ownSteamApps({ SteamAppId: String(GAME), SteamGameId: String(GAME) }), [GAME])
  })

  test('make the window foreground when gamescope names either one', () => {
    const ownApps = ownSteamApps({ SteamAppId: String(OWN), SteamGameId: GAME_ID })
    assert.equal(focusState(shown, { focusedApp: SHORTCUT, ownApps }), 'foreground')
    assert.equal(focusState(shown, { focusedApp: OWN, ownApps }), 'foreground')
    assert.equal(focusState(shown, { focusedApp: GAME, ownApps }), 'background')
  })

  test("a shortcut's app id comes from a game id's high bits, or is none", () => {
    assert.equal(shortcutApp(GAME_ID), SHORTCUT)
    assert.equal(shortcutApp('12'), null)
    assert.equal(shortcutApp(''), null)
    assert.equal(shortcutApp('x1'), null)
  })
})

/** A display whose root holds `focused` as the property, or none at all. */
function fakeX11(focused: () => Buffer | null, atomExists = true): X11 & { closed: number } {
  const x11 = {
    root: 7,
    closed: 0,
    internAtom: async (name: string, onlyIfExists?: boolean) => {
      assert.equal(name, FOCUSED_APP_ATOM)
      assert.equal(onlyIfExists, true)
      return atomExists ? 99 : null
    },
    getProperty: async (window: number, atom: number) => {
      assert.deepEqual([window, atom], [7, 99])
      const value = focused()
      return value ? { type: 6, format: 32, value } : null
    },
    queryTree: async () => null,
    inputFocus: async () => null,
    setProperty32: async () => false,
    close: () => {
      x11.closed += 1
    }
  }
  return x11
}

const cardinal = (n: number): Buffer => {
  const value = Buffer.alloc(4)
  value.writeUInt32LE(n)
  return value
}

/** Galleon's display under gamescope, Steam's being `GAMESCOPE_DISPLAY`. */
const OWN_DISPLAY = { DISPLAY: ':1' }

describe("gamescope's focused app, read without xprop", () => {
  test('is read from the root window over one connection', async () => {
    let opens = 0
    let value = cardinal(GAME)
    const x11 = fakeX11(() => value)
    const reader = gamescopeReader(OWN_DISPLAY, async () => {
      opens += 1
      return x11
    })
    assert.equal(await reader.read(), GAME)
    value = cardinal(OWN)
    assert.equal(await reader.read(), OWN)
    assert.equal(opens, 1)
    assert.equal(reader.unavailable(), false)
    reader.close()
    await new Promise((done) => setImmediate(done))
    assert.equal(x11.closed, 1)
  })

  test('with no display to ask, it gives up for good', async () => {
    let opens = 0
    const reader = gamescopeReader(OWN_DISPLAY, async () => {
      opens += 1
      return null
    })
    assert.equal(await reader.read(), null)
    assert.equal(await reader.read(), null)
    // Its own display, then gamescope's, once.
    assert.equal(opens, 2)
    assert.equal(reader.unavailable(), true)
    const none = gamescopeReader({}, async () => assert.fail('no X session to ask'))
    assert.equal(await none.read(), null)
  })

  test("reads gamescope's first display when Galleon's root never holds the property", async () => {
    // As on the Deck: the atom exists on both, the property only on Steam's.
    const own = fakeX11(() => null)
    const steam = fakeX11(() => cardinal(GAME))
    const asked: (string | undefined)[] = []
    const reader = gamescopeReader(OWN_DISPLAY, async (env) => {
      asked.push(env.DISPLAY)
      return env.DISPLAY === GAMESCOPE_DISPLAY ? steam : own
    })
    assert.equal(await reader.read(), GAME)
    assert.deepEqual(asked, [':1', GAMESCOPE_DISPLAY])
    assert.equal(own.closed, 1)
    assert.equal(steam.closed, 0)
  })

  test('keeps its own display when that holds the property, and asks no other', async () => {
    const asked: (string | undefined)[] = []
    const reader = gamescopeReader(OWN_DISPLAY, async (env) => {
      asked.push(env.DISPLAY)
      return fakeX11(() => cardinal(OWN))
    })
    assert.equal(await reader.read(), OWN)
    assert.deepEqual(asked, [':1'])
  })

  test("with the property nowhere yet, keeps gamescope's display, where it is set later", async () => {
    let value: Buffer | null = null
    const own = fakeX11(() => null)
    const steam = fakeX11(() => value)
    const reader = gamescopeReader(OWN_DISPLAY, async (env) =>
      env.DISPLAY === GAMESCOPE_DISPLAY ? steam : own
    )
    assert.equal(await reader.read(), null)
    assert.equal(own.closed, 1)
    assert.equal(steam.closed, 0)
    assert.equal(reader.unavailable(), false)
    value = cardinal(GAME)
    assert.equal(await reader.read(), GAME)
  })

  test("keeps its own display when gamescope's has no atom", async () => {
    let value: Buffer | null = null
    const own = fakeX11(() => value)
    const desktop = fakeX11(() => assert.fail('nothing to read'), false)
    const reader = gamescopeReader(OWN_DISPLAY, async (env) =>
      env.DISPLAY === GAMESCOPE_DISPLAY ? desktop : own
    )
    assert.equal(await reader.read(), null)
    assert.equal(desktop.closed, 1)
    value = cardinal(OWN)
    assert.equal(await reader.read(), OWN)
  })

  test("asks one display when Galleon is on gamescope's first", () => {
    assert.deepEqual(focusDisplays({ DISPLAY: ':0' }), [{ DISPLAY: ':0' }])
    assert.deepEqual(focusDisplays({ DISPLAY: ':0.0' }), [{ DISPLAY: ':0.0' }])
    assert.deepEqual(
      focusDisplays({ DISPLAY: ':1', HOME: '/h' }).map((e) => e.DISPLAY),
      [':1', ':0']
    )
    assert.deepEqual(focusDisplays({ DISPLAY: ' ' }), [])
  })

  test('on a display gamescope never marked, it closes it and gives up', async () => {
    const x11 = fakeX11(() => assert.fail('nothing to read'), false)
    const reader = gamescopeReader(OWN_DISPLAY, async () => x11)
    assert.equal(await reader.read(), null)
    // Its own display and gamescope's, each closed once it is asked.
    assert.equal(x11.closed, 2)
    assert.equal(reader.unavailable(), true)
  })

  test('a read that fails or is malformed is no answer this time, not the end', async () => {
    let value: Buffer | null = null
    const reader = gamescopeReader(OWN_DISPLAY, async () => fakeX11(() => value))
    assert.equal(await reader.read(), null)
    value = Buffer.from([1, 2])
    assert.equal(await reader.read(), null)
    assert.equal(reader.unavailable(), false)
  })
})

describe('the watch', () => {
  const tick = (): Promise<void> => new Promise((done) => setTimeout(done, 5))

  test('follows the window when there is no gamescope (a missing xprop, or a desktop)', async () => {
    const seen: FocusState[] = []
    const watch = new FocusWatch((state) => seen.push(state), { ownApps: [OWN], reader: null })
    watch.start()
    watch.setWindow({ focused: false })
    watch.setWindow({ visible: false })
    watch.setWindow({ focused: true })
    assert.equal(watch.state, 'background')
    watch.setWindow({ visible: true })
    assert.deepEqual(seen, ['background', 'foreground'])
    watch.stop()
  })

  test('follows gamescope while it answers, and says each change once', async () => {
    const answers = [GAME, GAME, OWN, OWN, GAME]
    let unavailable = false
    const seen: FocusState[] = []
    const watch = new FocusWatch((state) => seen.push(state), {
      ownApps: [OWN],
      pollMs: 1,
      reader: {
        read: async () => {
          if (answers.length === 0) unavailable = true
          return answers.shift() ?? null
        },
        unavailable: () => unavailable
      }
    })
    watch.start()
    for (let i = 0; i < 20; i += 1) {
      if (unavailable) break
      await tick()
    }
    assert.equal(unavailable, true, 'it asked until the reader gave up')
    // The last answer was none, so the window, still focused, decides.
    assert.deepEqual(seen, ['background', 'foreground', 'background', 'foreground'])
    watch.stop()
  })

  test("a game of Galleon's own sends it to the background and back, once each", () => {
    const seen: FocusState[] = []
    const watch = new FocusWatch((state) => seen.push(state), { ownApps: [OWN], reader: null })
    watch.setPlaying(true)
    watch.setPlaying(true)
    assert.equal(watch.state, 'background')
    watch.setPlaying(false)
    assert.deepEqual(seen, ['background', 'foreground'])
    // Back only to what the window says: a hidden window stays asleep.
    watch.setWindow({ visible: false })
    watch.setPlaying(true)
    watch.setPlaying(false)
    assert.deepEqual(seen, ['background', 'foreground', 'background'])
    watch.stop()
  })

  test('never asks gamescope without an app id of its own to compare', async () => {
    const watch = new FocusWatch(() => undefined, {
      ownApps: [],
      reader: { read: async () => assert.fail('asked'), unavailable: () => false }
    })
    watch.start()
    await tick()
    watch.stop()
  })

  test('stops asking once stopped', async () => {
    let reads = 0
    const watch = new FocusWatch(() => undefined, {
      ownApps: [OWN],
      pollMs: 1,
      reader: {
        read: async () => {
          reads += 1
          return GAME
        },
        unavailable: () => false
      }
    })
    watch.start()
    // A second start does not start a second round of asking.
    watch.start()
    await tick()
    watch.stop()
    const after = reads
    await tick()
    await tick()
    assert.ok(reads <= after + 1, `${reads} reads after ${after}`)
  })
})
