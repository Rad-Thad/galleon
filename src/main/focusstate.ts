import { openDisplay, type X11 } from './x11.ts'

/**
 * Whether Galleon has the screen, or something else (a Steam game, an
 * emulator) does and Galleon should sleep until it is back (M3-03).
 *
 * Two signals. The window's own focus and visibility come from Electron and
 * exist everywhere, but under gamescope a window behind a game is not always
 * told it lost the screen. Gamescope says outright which Steam app is in front,
 * as `GAMESCOPE_FOCUSED_APP` on its root window, and Galleon knows its own app
 * id from Steam (`SteamAppId`). Where both are known gamescope's word decides;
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
  ownApp: number
}

/** The decision, from whatever signals there are. See the module comment. */
export function focusState(
  window: WindowSignal,
  gamescope: GamescopeSignal | null,
  playing = false
): FocusState {
  if (playing) return 'background'
  if (gamescope && gamescope.focusedApp !== 0) {
    return gamescope.focusedApp === gamescope.ownApp ? 'foreground' : 'background'
  }
  return window.focused && window.visible ? 'foreground' : 'background'
}

/** Galleon's own Steam app id, or null when Steam did not start it. */
export function ownSteamApp(env: NodeJS.ProcessEnv = process.env): number | null {
  const raw = env.SteamAppId?.trim()
  if (!raw || !/^\d+$/.test(raw)) return null
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

export const FOCUSED_APP_ATOM = 'GAMESCOPE_FOCUSED_APP'

/** Reads gamescope's focused app; null when it cannot be read this time. */
export type FocusedAppReader = () => Promise<number | null>

/**
 * A reader over one display connection, opened on first use and kept, since
 * it is asked repeatedly. Null for good when there is no display or gamescope
 * never set the property (`onlyIfExists`), so a desktop session stops asking.
 */
export function gamescopeReader(
  env: NodeJS.ProcessEnv = process.env,
  open: (env: NodeJS.ProcessEnv) => Promise<X11 | null> = openDisplay
): { read: FocusedAppReader; close: () => void; unavailable: () => boolean } {
  let display: Promise<{ x11: X11; atom: number } | null> | null = null
  let gone = false
  const connect = async (): Promise<{ x11: X11; atom: number } | null> => {
    const x11 = await open(env)
    if (!x11) return null
    const atom = await x11.internAtom(FOCUSED_APP_ATOM, true)
    if (atom === null) {
      x11.close()
      return null
    }
    return { x11, atom }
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
      const property = await opened.x11.getProperty(opened.x11.root, opened.atom)
      if (!property || property.format !== 32 || property.value.length < 4) return null
      return property.value.readUInt32LE(0)
    },
    close: () => {
      gone = true
      void display?.then((opened) => opened?.x11.close())
    },
    unavailable: () => gone
  }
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
      ownApp: number | null
      reader: { read: FocusedAppReader; unavailable: () => boolean } | null
      pollMs?: number
    }
  ) {}

  get state(): FocusState {
    return this.current
  }

  /** Begin asking gamescope, when there is an app id to compare against. */
  start(): void {
    if (this.started || this.deps.ownApp === null || !this.deps.reader) return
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
    const ownApp = this.deps.ownApp
    if (this.stopped || !reader || ownApp === null) return
    const focusedApp = await reader.read()
    if (this.stopped) return
    this.gamescope = focusedApp === null ? null : { focusedApp, ownApp }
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
