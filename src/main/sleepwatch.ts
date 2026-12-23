import type { FocusState, RunningState } from '@shared/api'
import { FocusWatch, type FocusedAppReader, type GamescopeSignal } from './focusstate.ts'
import { log } from './log.ts'

/**
 * Puts the renderer to sleep while something else has the screen, and wakes
 * it when Galleon has it back (M3-03). The renderer stops its own loops on
 * `focus:state` (see `sleep.ts` there); this decides when.
 */

/** The window events the watch follows; a `BrowserWindow` has them all. */
export interface SleepWindow {
  on(event: 'focus' | 'blur' | 'show' | 'hide' | 'minimize' | 'restore', fn: () => void): unknown
  once(event: 'closed', fn: () => void): unknown
  isVisible(): boolean
  isMinimized(): boolean
  webContents: {
    send(channel: string, state: FocusState): void
    on(event: 'did-finish-load', fn: () => void): unknown
  }
}

/**
 * Whether a running state is a game or emulator Galleon started, in front or
 * on its way. Not while a launch reports a stage: the overlay is drawing it.
 * Not a Steam game either: gamescope tells that one apart by its own app id,
 * and the overlay waiting for the player to say they are back needs the pad.
 */
export function playingOwnGame(state: RunningState): boolean {
  return state.running && !state.stage && !state.steam
}

export interface SleepWatchDeps {
  ownApps: readonly number[]
  reader: { read: FocusedAppReader; unavailable: () => boolean; close: () => void } | null
  /** Subscribes to what has the screen; returns the unsubscribe. */
  onRunning: (listener: (state: RunningState) => void) => () => void
  /** Told each state the page is sent, for a check that times the wake. */
  onState?: (state: FocusState) => void
  /** Used by the suspend probe to compare the decision with that poll's input. */
  onPoll?: (signal: GamescopeSignal | null, state: FocusState) => void
  pollMs?: number
}

/** Starts following; the returned function stops it, as closing the window does. */
export function watchSleep(window: SleepWindow, deps: SleepWatchDeps): () => void {
  let stopped = false
  const send = (state: FocusState): void => {
    if (stopped) return
    log.info('focus', state === 'background' ? 'asleep behind another app' : 'awake')
    window.webContents.send('focus:state', state)
    deps.onState?.(state)
  }
  const watch = new FocusWatch(send, {
    ownApps: deps.ownApps,
    reader: deps.reader,
    onPoll: deps.onPoll,
    pollMs: deps.pollMs
  })
  const visible = (): boolean => window.isVisible() && !window.isMinimized()
  // Not seeded from the window: one created hidden is shown a moment later,
  // and one never told it has the focus (no window manager) must not sleep
  // from its first frame. The watch starts out shown and focused.
  window.on('focus', () => watch.setWindow({ focused: true }))
  window.on('blur', () => watch.setWindow({ focused: false }))
  for (const event of ['show', 'hide', 'minimize', 'restore'] as const) {
    window.on(event, () => watch.setWindow({ visible: visible() }))
  }
  // A page loaded again starts awake with input enabled.
  window.webContents.on('did-finish-load', () => {
    if (watch.state !== 'foreground') send(watch.state)
  })
  const offRunning = deps.onRunning((state) => watch.setPlaying(playingOwnGame(state)))
  watch.start()
  const stop = (): void => {
    if (stopped) return
    stopped = true
    watch.stop()
    offRunning()
    deps.reader?.close()
  }
  window.once('closed', stop)
  return stop
}
