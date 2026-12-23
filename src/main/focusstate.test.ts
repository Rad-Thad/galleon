import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { FocusState } from '@shared/api'
import {
  FOCUSED_APP_ATOM,
  FocusWatch,
  focusState,
  focusDisplays,
  GAMESCOPE_DISPLAY,
  gamescopeReader,
  ownSteamApps,
  readFocusFacts,
  shortcutApp,
  WINDOW_APP_ATOM,
  x11Window,
  STEAM_UI_APP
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

  test('Steam can take input without covering the launcher', () => {
    const split = { focusedApp: STEAM_UI_APP, shownApp: OWN, ownApps: [GAME, OWN] }
    assert.equal(focusState({ focused: false, visible: true }, split), 'overlay')
    assert.equal(focusState(shown, split, true), 'background')
    for (const shownApp of [STEAM_UI_APP, 0, 42, null]) {
      assert.equal(focusState(shown, { ...split, shownApp }), 'background')
    }
    assert.equal(focusState(shown, { ...split, focusedApp: 42 }), 'background')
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
    assert.deepEqual(await reader.read(), { focusedApp: GAME })
    value = cardinal(OWN)
    assert.deepEqual(await reader.read(), { focusedApp: OWN })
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
    assert.deepEqual(await reader.read(), { focusedApp: GAME })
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
    assert.deepEqual(await reader.read(), { focusedApp: OWN })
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
    assert.deepEqual(await reader.read(), { focusedApp: GAME })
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
    assert.deepEqual(await reader.read(), { focusedApp: OWN })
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
    value = cardinal(GAME)
    assert.deepEqual(await reader.read(), { focusedApp: GAME })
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
    const polls: [number | undefined, FocusState][] = []
    const seen: FocusState[] = []
    const watch = new FocusWatch((state) => seen.push(state), {
      ownApps: [OWN],
      pollMs: 1,
      onPoll: (signal, state) => polls.push([signal?.focusedApp, state]),
      reader: {
        read: async () => {
          if (answers.length === 0) unavailable = true
          const focusedApp = answers.shift()
          return focusedApp === undefined ? null : { focusedApp }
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
    assert.deepEqual(polls, [
      [GAME, 'background'],
      [GAME, 'background'],
      [OWN, 'foreground'],
      [OWN, 'foreground'],
      [GAME, 'background'],
      [undefined, 'foreground']
    ])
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
          return { focusedApp: GAME }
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

/**
 * A display with named 32-bit properties: `props` maps `<window>:<atom name>`
 * to its values. Atoms named in `missing` do not exist.
 */
function factsX11(
  props: Record<string, number[]>,
  missing: string[] = []
): X11 & { closed: number; asked: string[] } {
  const atoms = new Map<number, string>()
  const x11 = {
    root: 7,
    closed: 0,
    asked: [] as string[],
    internAtom: async (name: string, onlyIfExists?: boolean) => {
      assert.equal(onlyIfExists, true)
      if (missing.includes(name)) return null
      const atom = 100 + atoms.size
      atoms.set(atom, name)
      return atom
    },
    getProperty: async (window: number, atom: number) => {
      const key = `${window}:${atoms.get(atom)}`
      x11.asked.push(key)
      const values = props[key]
      if (!values) return null
      const value = Buffer.alloc(values.length * 4)
      values.forEach((v, i) => value.writeUInt32LE(v, i * 4))
      return { type: 6, format: 32, value }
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

describe('the rest of what gamescope publishes about the screen', () => {
  const WINDOW = 0x2a00004

  test('reads the displayed app on the same root only while Steam holds input', async () => {
    const props = {
      '7:GAMESCOPE_FOCUSED_APP': [STEAM_UI_APP],
      '7:GAMESCOPE_FOCUSED_APP_GFX': [OWN]
    }
    const steam = factsX11(props)
    const reader = gamescopeReader(OWN_DISPLAY, async (env) =>
      env.DISPLAY === GAMESCOPE_DISPLAY ? steam : factsX11({})
    )
    assert.deepEqual(await reader.read(), { focusedApp: STEAM_UI_APP, shownApp: OWN })
    props['7:GAMESCOPE_FOCUSED_APP_GFX'] = []
    assert.deepEqual(await reader.read(), { focusedApp: STEAM_UI_APP, shownApp: null })
    props['7:GAMESCOPE_FOCUSED_APP'] = [GAME]
    assert.deepEqual(await reader.read(), { focusedApp: GAME })
    assert.equal(steam.asked.filter((key) => key.endsWith('_GFX')).length, 2)
    reader.close()
  })

  test("reads the root's facts on gamescope's display and the window's on Galleon's own", async () => {
    const steam = factsX11({
      '7:GAMESCOPE_FOCUSED_APP': [769],
      '7:GAMESCOPE_FOCUSED_APP_GFX': [OWN],
      '7:GAMESCOPECTRL_BASELAYER_APPID': [OWN, 769],
      // Gamescope's display holds no window of Galleon's.
      [`${WINDOW}:${WINDOW_APP_ATOM}`]: [GAME]
    })
    const own = factsX11({ [`${WINDOW}:${WINDOW_APP_ATOM}`]: [OWN] })
    const facts = await readFocusFacts(WINDOW, OWN_DISPLAY, async (env) =>
      env.DISPLAY === GAMESCOPE_DISPLAY ? steam : own
    )
    assert.deepEqual(facts, { gfx: [OWN], baselayer: [OWN, 769], focusable: [], window: [OWN] })
    assert.deepEqual(own.asked, ['7:GAMESCOPE_FOCUSED_APP', `${WINDOW}:${WINDOW_APP_ATOM}`])
    // Read once and let go.
    assert.deepEqual([steam.closed, own.closed], [1, 1])
  })

  test('reads the root where gamescope publishes the focused app, as the watch does', async () => {
    const own = factsX11({ '7:GAMESCOPE_FOCUSED_APP': [OWN], '7:GAMESCOPE_FOCUSED_APP_GFX': [OWN] })
    const facts = await readFocusFacts(WINDOW, OWN_DISPLAY, async (env) => {
      assert.notEqual(env.DISPLAY, GAMESCOPE_DISPLAY, 'found on the first display asked')
      return own
    })
    assert.deepEqual(facts, { gfx: [OWN], baselayer: [], focusable: [], window: [] })
    assert.equal(own.closed, 1)
  })

  test("reads all of them on one display when Galleon is on gamescope's", async () => {
    const one = factsX11({
      '7:GAMESCOPE_FOCUSABLE_APPS': [769, OWN],
      [`${WINDOW}:${WINDOW_APP_ATOM}`]: [OWN]
    })
    let opens = 0
    const facts = await readFocusFacts(WINDOW, { DISPLAY: GAMESCOPE_DISPLAY }, async () => {
      opens += 1
      return one
    })
    assert.deepEqual(facts, { gfx: [], baselayer: [], focusable: [769, OWN], window: [OWN] })
    assert.deepEqual([opens, one.closed], [1, 1])
  })

  test('says which it could not read, and never throws', async () => {
    // An atom nobody made is a property nobody set.
    const unset = factsX11({}, ['GAMESCOPE_FOCUSED_APP_GFX', WINDOW_APP_ATOM])
    assert.deepEqual(
      await readFocusFacts(WINDOW, { DISPLAY: GAMESCOPE_DISPLAY }, async () => unset),
      { gfx: [], baselayer: [], focusable: [], window: [] }
    )
    // Gamescope's display not opening leaves Galleon's own root, where nothing is set.
    const own = factsX11({ [`${WINDOW}:${WINDOW_APP_ATOM}`]: [OWN] })
    assert.deepEqual(
      await readFocusFacts(WINDOW, OWN_DISPLAY, async (env) =>
        env.DISPLAY === GAMESCOPE_DISPLAY ? null : own
      ),
      { gfx: [], baselayer: [], focusable: [], window: [OWN] }
    )
    assert.deepEqual(
      await readFocusFacts(WINDOW, OWN_DISPLAY, async () => {
        throw new Error('refused')
      }),
      { gfx: null, baselayer: null, focusable: null, window: null }
    )
    // Without a window, or an X session, only what can be asked is.
    const steam = factsX11({ '7:GAMESCOPE_FOCUSED_APP_GFX': [769] })
    assert.deepEqual(
      await readFocusFacts(null, OWN_DISPLAY, async (env) =>
        env.DISPLAY === GAMESCOPE_DISPLAY ? steam : null
      ),
      { gfx: [769], baselayer: [], focusable: [], window: null }
    )
    assert.deepEqual(
      await readFocusFacts(WINDOW, {}, async () => assert.fail('no X session to ask')),
      { gfx: null, baselayer: null, focusable: null, window: null }
    )
  })

  test("takes Galleon's window id from Electron's native handle", () => {
    const handle = Buffer.alloc(8)
    handle.writeBigUInt64LE(BigInt(WINDOW))
    assert.equal(x11Window(handle), WINDOW)
    assert.equal(x11Window(Buffer.alloc(8)), null)
    assert.equal(x11Window(Buffer.alloc(2)), null)
  })
})
