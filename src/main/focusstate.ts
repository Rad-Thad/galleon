import { openDisplay, type X11 } from './x11.ts'

/**
 * Whether Galleon has the screen, or something else (a Steam game, an
 * emulator) does and Galleon should sleep until it is back (M3-03).
 *
 * Two signals. The window's own focus and visibility come from Electron and
 * exist everywhere, but under gamescope a window behind a game is not always
 * told it lost the screen. Gamescope says outright which Steam app is in front,
 * as `GAMESCOPE_FOCUSED_APP` on its root window, and Galleon knows its own app
 * ids from Steam (`ownSteamApps`). Where both are known gamescope's word decides;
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

export type FocusState = 'foreground' | 'background'

/** What the window says about itself. */
export interface WindowSignal {
  focused: boolean
  visible: boolean
}

/**
 * What gamescope says, or null when it cannot be asked. `focusedApp` 0 is
 * gamescope having nothing in front, which says nothing about Galleon.
 */
export interface GamescopeSignal {
  focusedApp: number
  ownApps: readonly number[]
}

/** The decision, from whatever signals there are. See the module comment. */
export function focusState(
  window: WindowSignal,
  gamescope: GamescopeSignal | null,
  playing = false
): FocusState {
  if (playing) return 'background'
  if (gamescope && gamescope.focusedApp !== 0) {
    return gamescope.ownApps.includes(gamescope.focusedApp) ? 'foreground' : 'background'
  }
  return window.focused && window.visible ? 'foreground' : 'background'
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
export type FocusedAppReader = () => Promise<number | null>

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
      return focusedOf(await opened.x11.getProperty(opened.x11.root, opened.atom))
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
    const focusedApp = await reader.read()
    if (this.stopped) return
    this.gamescope = focusedApp === null ? null : { focusedApp, ownApps }
    this.settle()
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
