import { useEffect, useRef, useState } from 'react'
import type { Action, Direction, InputKind } from './types'
import { every, focusState, isAsleep, onFocusState } from '../sleep'
import { SUSPENDED_POLL_MS } from '@shared/pad'

/**
 * The pad, as Chromium reports it.
 *
 * The renderer is the only place gamepads are read: Chromium's Gamepad API is
 * the most dependable controller input available under both gamescope and a
 * plain desktop session, and it needs no native dependency. It is *polled*
 * rather than delivered, which is the fact the rest of this file is shaped by.
 */

/** Is a pad plugged in at all? Decides the first guess, before any input. */
export function gamepadPresent(): boolean {
  return navigator.getGamepads().some((pad) => pad !== null)
}

/**
 * What Chromium says it can see, for the pre-flight check.
 *
 * Worth reporting because a controller that does not work looks identical from
 * the couch whichever end it failed at, and this separates them: a name here
 * means the pad reached the page and the fault is in what the UI does with it;
 * nothing here means the pad never arrived at all — the usual cause being a
 * session where Chromium can open every device in /dev/input and identify
 * none of them as a gamepad, udev's database being out of reach.
 *
 * "Not seen yet" is also the honest answer before the first button press:
 * Chromium withholds pads from a page until one of them is used, so that a page
 * cannot silently fingerprint what is plugged in.
 */
export function useGamepadName(): string | null {
  const [name, setName] = useState<string | null>(null)

  useEffect(() => {
    const read = (): void => {
      const pad = navigator.getGamepads().find((entry) => entry !== null)
      const next = pad ? `${pad.id}${pad.mapping === 'standard' ? '' : ' (unmapped)'}` : null
      setName((current) => (current === next ? current : next))
    }
    read()
    // Polled rather than driven by `gamepadconnected`, which fires once and
    // says nothing about a pad already connected when this screen opened.
    return every(1000, read)
  }, [])

  return name
}

/** Standard-mapping button indices. */
const BUTTON = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  START: 9,
  L3: 10,
  R3: 11,
  DPAD_UP: 12,
  DPAD_DOWN: 13,
  DPAD_LEFT: 14,
  DPAD_RIGHT: 15
} as const

/**
 * The same pad when Chromium has no mapping for it — `pad.mapping` is `''`.
 *
 * Chromium remaps a controller to the standard layout only when it recognises
 * the vendor and product id, from a table it keeps per platform. An Xbox pad on
 * the end of a USB cable is in that table; the same pad over Bluetooth through
 * xpadneo, a third-party clone, or anything the kernel presents under a name
 * upstream has not seen, is not — and then the buttons arrive in the order the
 * Linux joystick driver reports them instead.
 *
 * Which is nearly the standard order: A/B/X/Y and the shoulders land in the
 * same places, so only two things need saying here. Start is button 7 rather
 * than 9, and the d-pad is not a set of buttons at all but a hat reported as a
 * pair of axes. Neither exists in a standard-mapped pad — where axes 6 and 7
 * are absent and button 7 is the right trigger — so both are read only when
 * there is no mapping, and holding RT never opens the menu.
 */
const UNMAPPED = { START: 7, HAT_X: 6, HAT_Y: 7 } as const

const AXIS_DEADZONE = 0.55
/** Delay before a held direction starts repeating, then the repeat period. */
const REPEAT_DELAY_MS = 400
const REPEAT_INTERVAL_MS = 90

/**
 * How long Start must be held to reach RomMix while an emulator has the screen.
 *
 * Long enough that no game's own use of Start can trip it, short enough to be
 * an obvious deliberate act when the emulator has hung and this is the only way
 * out. The game sees the press either way — it will open its own pause menu, and
 * that is fine.
 */
const SUSPENDED_HOLD_MS = 1500

export { SUSPENDED_POLL_MS }

/**
 * How long after the last press the pad is still read on every frame.
 *
 * A frame asked for wakes the compositor and the GPU as well as the page, and
 * an idle launcher left on Home for an hour would pay that every refresh for
 * nothing (M1-27). Reading on every frame matters only while someone is
 * pressing, for a held direction to repeat smoothly; once nobody has for this
 * long, the pad is read on a timer instead (see `IDLE_POLL_MS`), and the next
 * press brings the frames back.
 */
export const IDLE_AFTER_MS = 5000

/**
 * How often the pad is read once nobody has pressed for `IDLE_AFTER_MS`.
 *
 * The first press after a quiet spell waits for this read, so it is short
 * enough that the press still moves the highlight within a frame and a little
 * (M1-27's latency check), and long enough that the wakes cost a fraction of
 * a frame loop's.
 */
export const IDLE_POLL_MS = 30

/**
 * How long L3 and R3 must be held together to show or hide the performance
 * overlay. Long enough that no ordinary press makes it: both sticks clicked at
 * once is rare, and held is rarer still.
 */
export const PERF_CHORD_MS = 2000

export function useGamepad(
  /** `held` is true for a repeat of a direction held down, false for the press. */
  move: (direction: Direction, held: boolean) => void,
  fireAction: (action: Action) => void,
  activate: () => void,
  noteInput: (kind: InputKind) => void,
  suspended: boolean
): void {
  const moveRef = useRef(move)
  const actionRef = useRef(fireAction)
  const activateRef = useRef(activate)
  const noteRef = useRef(noteInput)
  // Read inside the poll rather than closed over: the loop is started once and
  // must not be torn down and rebuilt every time a game starts or stops.
  const suspendedRef = useRef(suspended)
  moveRef.current = move
  actionRef.current = fireAction
  activateRef.current = activate
  noteRef.current = noteInput
  suspendedRef.current = suspended
  /** Drops the read that is waiting and plans it afresh; see the effect on `suspended` below. */
  const replanRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    let frame = 0
    let timer = 0
    // Per-control state so a held stick repeats but a tap fires once.
    const held = new Map<string, { since: number; last: number }>()
    /** When Start went down while suspended, and whether the hold has fired. */
    let holdSince: number | null = null
    let holdFired = false
    /** The same for the performance chord, which is read only when the interface has the pad. */
    let chordSince: number | null = null
    let chordFired = false
    /** When any control was last seen in use, which decides how soon the pad is read again. */
    let lastPress = performance.now()
    /**
     * Set from when Steam takes the pad to the first read after it. What that
     * read finds down was pressed for Steam, to close its menu as likely as
     * not, so it is no press here until it has been let go. Not kept through a
     * sleep: a wake takes what is down for a press, whatever came before it.
     */
    let steamHadPad = focusState() === 'overlay'

    const edge = (
      key: string,
      pressed: boolean,
      rawFire: (repeat: boolean) => void,
      repeats: boolean
    ): void => {
      // Reported here rather than at each call site: every path that reaches a
      // fire is a button someone pressed, and the poll runs on every frame
      // whether or not anything is held.
      const fire = (repeat: boolean): void => {
        noteRef.current('gamepad')
        rawFire(repeat)
      }
      const now = performance.now()
      const state = held.get(key)

      if (!pressed) {
        held.delete(key)
        return
      }
      if (!state) {
        // One pressed for Steam is never old enough to repeat here, either.
        held.set(key, { since: steamHadPad ? Infinity : now, last: now })
        if (!steamHadPad) fire(false)
        return
      }
      if (!repeats) return
      if (now - state.since < REPEAT_DELAY_MS) return
      if (now - state.last < REPEAT_INTERVAL_MS) return
      state.last = now
      fire(true)
    }

    const poll = (): void => {
      for (const pad of navigator.getGamepads()) {
        if (!pad) continue

        const button = (index: number): boolean => pad.buttons[index]?.pressed ?? false
        const [axisX = 0, axisY = 0] = pad.axes

        // See UNMAPPED: on a pad Chromium could not identify, the d-pad is a
        // hat on two more axes and Start has moved.
        const mapped = pad.mapping === 'standard'
        const hatX = mapped ? 0 : (pad.axes[UNMAPPED.HAT_X] ?? 0)
        const hatY = mapped ? 0 : (pad.axes[UNMAPPED.HAT_Y] ?? 0)
        const start = button(BUTTON.START) || (!mapped && button(UNMAPPED.START))
        // Any control, not only the ones read below: the chord and an unmapped
        // pad's buttons are presses too, and must keep the reads on frames.
        if (
          pad.buttons.some((entry) => entry.pressed) ||
          pad.axes.some((value) => Math.abs(value) > AXIS_DEADZONE)
        )
          lastPress = performance.now()

        /**
         * An emulator owns the screen, so the pad is the emulator's.
         *
         * The Gamepad API is *polled*, not delivered: `navigator.getGamepads()`
         * reports button state whoever happens to hold window focus, so without
         * this every press meant for the game was also read here — and since the
         * running overlay autofocuses its Close button, pressing A in a game
         * quit the game.
         *
         * The one way through is Start held down, which is the way back from an
         * emulator that has hung or opened off-screen. Everything else is
         * dropped, including the held state behind it: a direction still down
         * when the game exits must not resume repeating into the library.
         */
        if (suspendedRef.current) {
          held.clear()
          if (!start) {
            holdSince = null
            holdFired = false
          } else {
            const now = performance.now()
            if (holdSince === null) {
              holdSince = now
              holdFired = steamHadPad
            } else if (!holdFired && now - holdSince >= SUSPENDED_HOLD_MS) {
              holdFired = true
              noteRef.current('gamepad')
              actionRef.current('menu')
            }
          }
          chordSince = null
          chordFired = false
          break
        }
        holdSince = null
        holdFired = false

        // Read on a mapped pad only: where there is no mapping the stick
        // buttons sit where Start is looked for, so the chord would open the
        // menu on its way to the overlay.
        if (mapped && button(BUTTON.L3) && button(BUTTON.R3)) {
          const now = performance.now()
          if (chordSince === null) {
            chordSince = now
            chordFired = steamHadPad
          } else if (!chordFired && now - chordSince >= PERF_CHORD_MS) {
            chordFired = true
            noteRef.current('gamepad')
            actionRef.current('perfOverlay')
          }
        } else {
          chordSince = null
          chordFired = false
        }

        edge(
          'up',
          button(BUTTON.DPAD_UP) || axisY < -AXIS_DEADZONE || hatY < -AXIS_DEADZONE,
          (repeat) => moveRef.current('up', repeat),
          true
        )
        edge(
          'down',
          button(BUTTON.DPAD_DOWN) || axisY > AXIS_DEADZONE || hatY > AXIS_DEADZONE,
          (repeat) => moveRef.current('down', repeat),
          true
        )
        edge(
          'left',
          button(BUTTON.DPAD_LEFT) || axisX < -AXIS_DEADZONE || hatX < -AXIS_DEADZONE,
          (repeat) => moveRef.current('left', repeat),
          true
        )
        edge(
          'right',
          button(BUTTON.DPAD_RIGHT) || axisX > AXIS_DEADZONE || hatX > AXIS_DEADZONE,
          (repeat) => moveRef.current('right', repeat),
          true
        )

        edge('a', button(BUTTON.A), () => activateRef.current(), false)
        edge('b', button(BUTTON.B), () => actionRef.current('back'), false)
        edge('x', button(BUTTON.X), () => actionRef.current('cancelTransfer'), false)
        edge('y', button(BUTTON.Y), () => actionRef.current('search'), false)
        edge('lb', button(BUTTON.LB), () => actionRef.current('tabLeft'), false)
        edge('rb', button(BUTTON.RB), () => actionRef.current('tabRight'), false)
        edge('start', start, () => actionRef.current('menu'), false)

        // One connected pad drives the UI; a second would double every input.
        break
      }
      steamHadPad = false
      next()
    }

    /**
     * The next read: on the next frame while someone is using the interface,
     * on a timer while nobody has pressed for a while or a game has the pad.
     * None while the pad is somebody else's: `onFocusState` says when it is back.
     */
    const next = (): void => {
      // Steam's own interface has the pad, held Start included: Galleon is
      // shown under it, so no game of Galleon's is in front to come back from.
      if (focusState() === 'overlay') return
      if (suspendedRef.current) timer = window.setTimeout(poll, SUSPENDED_POLL_MS)
      // Another app has the screen and nothing of Galleon's is running under
      // it: there is no press to read until Galleon is back.
      else if (isAsleep()) return
      else if (performance.now() - lastPress >= IDLE_AFTER_MS)
        timer = window.setTimeout(poll, IDLE_POLL_MS)
      else frame = requestAnimationFrame(poll)
    }

    const cancel = (): void => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
    }
    replanRef.current = () => {
      cancel()
      next()
    }
    const offFocus = onFocusState((state) => {
      // The read still waiting was planned for whoever had the pad until now.
      cancel()
      // Read at once, so that a press does not wait for a frame, and what is
      // still down from Steam is known before anything new can go down.
      if (state === 'foreground') return poll()
      steamHadPad = state === 'overlay'
      if (steamHadPad) {
        // Nothing is read from here on, so a hold under way could not be told
        // from a new one afterwards.
        held.clear()
        holdSince = null
        chordSince = null
      }
      next()
    })

    next()
    return () => {
      offFocus()
      cancel()
      replanRef.current = null
    }
  }, [])

  // A game of Galleon's can start after the poll has gone to sleep. The poll
  // then has to leave its wait for the timer that reads held Start, or the way
  // back from that game would not be read until Galleon woke.
  useEffect(() => {
    if (suspended) replanRef.current?.()
  }, [suspended])
}
