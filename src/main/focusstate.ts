import type { FocusState } from '@shared/api'
import { openDisplay, type X11 } from './x11.ts'

/**
 * Whether Galleon has the screen, or something else (a Steam game, an
 * emulator) does and Galleon should sleep until it is back (M3-03).
 *
 * Two signals. The window's own focus and visibility come from Electron and
 * exist everywhere, but under gamescope a window behind a game is not always
 * told it lost the screen. Gamescope names the app holding input in
 * `GAMESCOPE_FOCUSED_APP`. When Steam takes input, the graphics property
 * tells us whether the launcher is still visible beneath the overlay.
 * Where both the focus and Galleon's own ids are known gamescope decides;
 * where either is missing (no gamescope, no display to ask, not started from
 * Steam) the window's signal does.
 *
 * A game Galleon started is the exception to both. Its emulator inherits
 * Galleon's `SteamAppId`, so gamescope names Galleon's app while the game is
 * in front, and the window may still think it has the focus. Galleon knows
 * when it started one, so that decides first.
 *
 * The property is read with the protocol client in x11.ts rather than by
 * running `xprop`: Galleon cannot count on it being installed, and a process
 * spawned every poll is the background work this exists to avoid.
 */

/** Steam's own interface, not a game launched from it (docs/DEVICE-FACTS.md). */
export const STEAM_UI_APP = 769

/** What the window says about itself. */
export interface WindowSignal {
  focused: boolean
  visible: boolean
}

/**
 * What gamescope says, or null when it cannot be asked. `focusedApp` 0 is
 * gamescope having nothing in front, which says nothing about Galleon.
 */
interface FocusReading {
  focusedApp: number
  /** Only queried while Steam's own interface holds input. */
  shownApp?: number | null
}

export interface GamescopeSignal extends FocusReading {
  ownApps: readonly number[]
}

/** The decision, from whatever signals there are. See the module comment. */
export function focusState(
  window: WindowSignal,
  gamescope: GamescopeSignal | null,
  playing = false
): FocusState {
  if (playing) return 'background'
  if (gamescope && gamescope.focusedApp !== 0) return gamescopeState(gamescope)
  return window.focused && window.visible ? 'foreground' : 'background'
}

/** What the watch should do when gamescope names an app for input. */
export function gamescopeState({ focusedApp, shownApp, ownApps }: GamescopeSignal): FocusState {
  if (ownApps.includes(focusedApp)) return 'foreground'
  if (focusedApp === STEAM_UI_APP && shownApp && ownApps.includes(shownApp)) return 'overlay'
  return 'background'
}

/**
 * The app ids gamescope may name Galleon by; none when Steam did not start it.
 *
 * Steam gives a launch both `SteamAppId` and `SteamGameId`. For a non-Steam
 * shortcut the game id carries the shortcut's app id in its high 32 bits
 * (`shortcutApp`). Gamescope does not always name Galleon by `SteamAppId`
 * (docs/DEVICE-FACTS.md, "Sessions and display (Deck)"), so either counts as
 * Galleon's own.
 */
export function ownSteamApps(env: NodeJS.ProcessEnv = process.env): number[] {
  const ids: number[] = []
  const raw = env.SteamAppId?.trim()
  if (raw && /^\d+$/.test(raw)) {
    const id = Number(raw)
    if (Number.isSafeInteger(id) && id > 0) ids.push(id)
  }
  const shortcut = shortcutApp(env.SteamGameId?.trim() ?? '')
  if (shortcut !== null && !ids.includes(shortcut)) ids.push(shortcut)
  return ids
}

/**
 * A non-Steam shortcut's app id from the game id `steam://rungameid/` takes,
 * which carries it in its high 32 bits. Null when the game id is not one.
 */
export function shortcutApp(gameid: string): number | null {
  if (!/^\d+$/.test(gameid)) return null
  const app = Number(BigInt(gameid) >> 32n)
  return app > 0 && app <= 0xffffffff ? app : null
}

export const FOCUSED_APP_ATOM = 'GAMESCOPE_FOCUSED_APP'

/** Reads gamescope's focused app; null when it cannot be read this time. */
export type FocusedAppReader = () => Promise<FocusReading | null>

/**
 * The display gamescope publishes `GAMESCOPE_FOCUSED_APP` on: its first
 * Xwayland. With several (Steam's `STEAM_MULTIPLE_XWAYLANDS`), Steam's own
 * client is there and the apps it starts, Galleon among them, are on another
 * display, where Galleon never read it (docs/DEVICE-FACTS.md, "Sessions and
 * display (Deck)").
 */
export const GAMESCOPE_DISPLAY = ':0'

/**
 * The displays to ask, in order: Galleon's own, then gamescope's first when
 * that is another. None without a `DISPLAY`: there is no X session to be in.
 */
export function focusDisplays(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv[] {
  const own = env.DISPLAY?.trim()
  if (!own) return []
  const same = own === GAMESCOPE_DISPLAY || own === `${GAMESCOPE_DISPLAY}.0`
  return same ? [env] : [env, { ...env, DISPLAY: GAMESCOPE_DISPLAY }]
}

/**
 * A reader over one display connection, opened on first use and kept, since
 * it is asked repeatedly. The display is the first of `focusDisplays` whose
 * root holds the property. When none holds it yet, the last that has the
 * atom: gamescope's own display where it is asked at all, since that is where
 * gamescope sets the property later, though another Xwayland it runs may have the
 * atom. Null for good when no
 * display has the atom (`onlyIfExists`), so a desktop session stops asking.
 */
export function gamescopeReader(
  env: NodeJS.ProcessEnv = process.env,
  open: (env: NodeJS.ProcessEnv) => Promise<X11 | null> = openDisplay
): { read: FocusedAppReader; close: () => void; unavailable: () => boolean } {
  let display: Promise<{ x11: X11; atom: number } | null> | null = null
  let gfxAtom: number | null = null
  let gone = false
  const connect = async (): Promise<{ x11: X11; atom: number } | null> => {
    let fallback: { x11: X11; atom: number } | null = null
    for (const candidate of focusDisplays(env)) {
      const x11 = await open(candidate)
      if (!x11) continue
      const atom = await x11.internAtom(FOCUSED_APP_ATOM, true)
      if (atom === null) {
        x11.close()
        continue
      }
      if (focusedOf(await x11.getProperty(x11.root, atom)) !== null) {
        fallback?.x11.close()
        return { x11, atom }
      }
      fallback?.x11.close()
      fallback = { x11, atom }
    }
    return fallback
  }
  return {
    read: async () => {
      if (gone) return null
      display ??= connect()
      const opened = await display
      if (!opened) {
        gone = true
        return null
      }
      const { x11, atom } = opened
      const focusedApp = focusedOf(await x11.getProperty(x11.root, atom))
      if (focusedApp === null) return null
      if (focusedApp !== STEAM_UI_APP) return { focusedApp }
      // Keep the atom, not the app: the overlay can come and go without
      // giving up input, and a missing property must not keep us awake.
      gfxAtom ??= await x11.internAtom(FOCUS_FACT_ATOMS.gfx, true)
      const shownApp = gfxAtom === null ? null : focusedOf(await x11.getProperty(x11.root, gfxAtom))
      return { focusedApp, shownApp }
    },
    close: () => {
      gone = true
      void display?.then((opened) => opened?.x11.close())
    },
    unavailable: () => gone
  }
}

/** The app id a read of the property holds, or null when it holds none. */
function focusedOf(property: { format: number; value: Buffer } | null): number | null {
  if (!property || property.format !== 32 || property.value.length < 4) return null
  return property.value.readUInt32LE(0)
}

/** How often gamescope is asked: well inside the time a return has to redraw in. */
export const FOCUS_POLL_MS = 1000

/**
 * Follows both signals and says each time the state changes.
 *
 * The window's events are fed in by whoever owns the window; gamescope has no
 * events this client can wait on, so it is asked every `FOCUS_POLL_MS` while
 * it can answer, and never again once it cannot.
 */
export class FocusWatch {
  private window: WindowSignal = { focused: true, visible: true }
  private gamescope: GamescopeSignal | null = null
  private playing = false
  private current: FocusState = 'foreground'
  private timer: NodeJS.Timeout | null = null
  private started = false
  private stopped = false

  constructor(
    private readonly onChange: (state: FocusState) => void,
    private readonly deps: {
      ownApps: readonly number[]
      reader: { read: FocusedAppReader; unavailable: () => boolean } | null
      pollMs?: number
      /** The reading and the decision it produced, even if the state stayed the same. */
      onPoll?: (signal: GamescopeSignal | null, state: FocusState) => void
    }
  ) {}

  get state(): FocusState {
    return this.current
  }

  /** Begin asking gamescope, when there is an app id to compare against. */
  start(): void {
    if (this.started || this.deps.ownApps.length === 0 || !this.deps.reader) return
    this.started = true
    void this.poll()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  /** The window's focus or visibility changed. */
  setWindow(next: Partial<WindowSignal>): void {
    this.window = { ...this.window, ...next }
    this.settle()
  }

  /** Whether a game or emulator Galleon started has the screen. */
  setPlaying(playing: boolean): void {
    this.playing = playing
    this.settle()
  }

  private async poll(): Promise<void> {
    const reader = this.deps.reader
    const ownApps = this.deps.ownApps
    if (this.stopped || !reader || ownApps.length === 0) return
    const reading = await reader.read()
    if (this.stopped) return
    this.gamescope = reading && { ...reading, ownApps }
    this.settle()
    this.deps.onPoll?.(this.gamescope, this.current)
    if (reader.unavailable()) return
    this.timer = setTimeout(() => void this.poll(), this.deps.pollMs ?? FOCUS_POLL_MS)
    // Housekeeping: it must never be the reason a quit waits.
    this.timer.unref()
  }

  private settle(): void {
    const next = focusState(this.window, this.gamescope, this.playing)
    if (next === this.current) return
    this.current = next
    this.onChange(next)
  }
}

/**
 * What else gamescope and Steam publish about the screen, read when the
 * focused app alone does not explain who has it. Each is a list of app ids,
 * empty when the property is unset or could not be read, or null when its
 * display could not be opened:
 *
 * - `gfx`: the app whose frames gamescope shows, which can differ from the
 *   one holding the input (`GAMESCOPE_FOCUSED_APP`) while an overlay is up.
 * - `baselayer`: the apps Steam asks gamescope to put in front, in order.
 * - `focusable`: the apps gamescope has a window for and could put there.
 * - `window`: the app gamescope reads off Galleon's own window. Without it
 *   gamescope cannot tie that window to Galleon's app.
 */
export interface FocusFacts {
  gfx: number[] | null
  baselayer: number[] | null
  focusable: number[] | null
  window: number[] | null
}

export const FOCUS_FACT_ATOMS = {
  gfx: 'GAMESCOPE_FOCUSED_APP_GFX',
  baselayer: 'GAMESCOPECTRL_BASELAYER_APPID',
  focusable: 'GAMESCOPE_FOCUSABLE_APPS'
} as const

/** The property Steam's overlay, and gamescope after it, tie a window to its app with. */
export const WINDOW_APP_ATOM = 'STEAM_GAME'

/**
 * Reads `FocusFacts` once, over connections closed before it returns. The
 * root's facts come from the display `gamescopeReader` would read: the first
 * of `focusDisplays` whose root holds the focused app, else the last that
 * opens. The window's come from Galleon's own display, where its window
 * lives. `window` is that window's X id; null leaves `window` unread.
 */
export async function readFocusFacts(
  window: number | null,
  env: NodeJS.ProcessEnv = process.env,
  open: (env: NodeJS.ProcessEnv) => Promise<X11 | null> = openDisplay
): Promise<FocusFacts> {
  const facts: FocusFacts = { gfx: null, baselayer: null, focusable: null, window: null }
  const read = async (x11: X11, on: number, name: string): Promise<number[]> => {
    const atom = await x11.internAtom(name, true)
    // An atom nobody made is a property nobody set.
    if (atom === null) return []
    const property = await x11.getProperty(on, atom)
    return property === null ? [] : cardinals(property)
  }
  const opened: (X11 | null)[] = []
  try {
    let root: X11 | null = null
    for (const candidate of focusDisplays(env)) {
      const x11 = await open(candidate).catch(() => null)
      opened.push(x11)
      if (!x11) continue
      root = x11
      const held = await read(x11, x11.root, FOCUSED_APP_ATOM).catch(() => [])
      if (held.length > 0) break
    }
    if (root) {
      for (const key of Object.keys(FOCUS_FACT_ATOMS) as (keyof typeof FOCUS_FACT_ATOMS)[]) {
        facts[key] = await read(root, root.root, FOCUS_FACT_ATOMS[key]).catch(() => null)
      }
    }
    const own = opened[0]
    if (own && window !== null) {
      facts.window = await read(own, window, WINDOW_APP_ATOM).catch(() => null)
    }
  } finally {
    for (const x11 of opened) x11?.close()
  }
  return facts
}

/** A 32-bit property's values; none for any other format. */
function cardinals(property: { format: number; value: Buffer }): number[] {
  if (property.format !== 32) return []
  const values: number[] = []
  for (let at = 0; at + 4 <= property.value.length; at += 4) {
    values.push(property.value.readUInt32LE(at))
  }
  return values
}

/**
 * A window's X id from Electron's native handle, which on X11 holds it as an
 * unsigned long; null for a handle that holds none.
 */
export function x11Window(handle: Buffer): number | null {
  if (handle.length < 4) return null
  const id = handle.readUInt32LE(0)
  return id > 0 ? id : null
}
