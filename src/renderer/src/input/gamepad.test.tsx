import assert from 'node:assert/strict'
import { after, afterEach, beforeEach, describe, mock, test } from 'node:test'
import type { JSX } from 'react'
import type { Root } from 'react-dom/client'
import { installDom } from '../test/dom.ts'
import type { Action, Direction, InputKind } from './types.ts'

// Before React is loaded, because a window has to exist for it to render into.
const window = installDom()

const { act } = await import('react')
const { createRoot } = await import('react-dom/client')
const {
  IDLE_AFTER_MS,
  IDLE_POLL_MS,
  PERF_CHORD_MS,
  SUSPENDED_POLL_MS,
  gamepadPresent,
  useGamepad,
  useGamepadName
} = await import('./gamepad.ts')
const { setFocusState } = await import('../sleep.ts')

/**
 * What a pad does to the interface, one polled frame at a time.
 *
 * The Gamepad API is polled, so everything this hook decides (a tap fires once,
 * a held direction repeats, a pad Chromium cannot identify still works, a game
 * in front keeps the pad to itself) is a decision about successive frames.
 * Here the frames are stepped by hand and the clock is the test's, so each of
 * those is a fact about input rather than a race against a real animation loop.
 * The timer the pad is read on while a game has the screen runs on the same
 * clock.
 */

/** A frame's worth of time on the clock the hook reads. */
const FRAME_MS = 16

let clock = 0
let frames: FrameRequestCallback[] = []
/** Timers waiting, by the time on `clock` they are due. */
let timers = new Map<number, { due: number; run: () => void }>()
let nextTimer = 1
let pads: (Gamepad | null)[] = []

Object.defineProperty(globalThis, 'requestAnimationFrame', {
  value: (callback: FrameRequestCallback) => frames.push(callback),
  configurable: true,
  writable: true
})
Object.defineProperty(globalThis, 'cancelAnimationFrame', {
  value: () => {
    frames = []
  },
  configurable: true,
  writable: true
})
Object.defineProperty(window, 'setTimeout', {
  value: (run: () => void, ms: number) => {
    timers.set(nextTimer, { due: clock + ms, run })
    return nextTimer++
  },
  configurable: true,
  writable: true
})
Object.defineProperty(window, 'clearTimeout', {
  value: (id: number) => timers.delete(id),
  configurable: true,
  writable: true
})
Object.defineProperty(navigator, 'getGamepads', {
  value: () => pads,
  configurable: true,
  writable: true
})
mock.method(performance, 'now', () => clock)

/** Run the frames that are waiting, and the timers that have come due, a frame's worth of time apart. */
function step(count = 1): void {
  for (let index = 0; index < count; index += 1) {
    clock += FRAME_MS
    const due = frames
    frames = []
    for (const frame of due) frame(clock)
    for (const [id, timer] of timers) {
      if (timer.due > clock) continue
      timers.delete(id)
      timer.run()
    }
  }
}

/** Hold for this long, polling every frame of it. */
function hold(ms: number): void {
  step(Math.ceil(ms / FRAME_MS))
}

/** A pad with these buttons down and its sticks where they are put. */
function pad(
  options: { pressed?: number[]; axes?: number[]; mapping?: GamepadMappingType; id?: string } = {}
): Gamepad {
  const pressed = new Set(options.pressed ?? [])
  return {
    id: options.id ?? 'Test Pad',
    mapping: options.mapping ?? 'standard',
    axes: options.axes ?? [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, (_, index) => ({
      pressed: pressed.has(index),
      touched: false,
      value: pressed.has(index) ? 1 : 0
    }))
  } as unknown as Gamepad
}

/** Standard-mapping indices, as the tests press them. */
const A = 0
const B = 1
const X = 2
const Y = 3
const LB = 4
const RB = 5
const RT = 7
const START = 9
const DOWN = 13
const L3 = 10
const R3 = 11

/** Every button the interface answers to, the performance chord, and a stick pushed right. */
const EVERYTHING = { pressed: [A, B, X, Y, LB, RB, START, DOWN, L3, R3], axes: [0.9, 0] }

/** Everything the hook reported, in order. */
interface Heard {
  moves: Direction[]
  /** For each move, whether it was a repeat of a direction held down. */
  held: boolean[]
  actions: Action[]
  activations: number
  kinds: InputKind[]
}

/** What is heard when no press reaches the interface. */
const NOTHING: Heard = { moves: [], held: [], actions: [], activations: 0, kinds: [] }

const roots: Root[] = []
let heard: Heard
let setSuspended: (suspended: boolean) => void = () => undefined

function Pad({ suspended }: { suspended: boolean }): null {
  useGamepad(
    (direction, held) => {
      heard.moves.push(direction)
      heard.held.push(held)
    },
    (action) => heard.actions.push(action),
    () => {
      heard.activations += 1
    },
    (kind) => heard.kinds.push(kind),
    suspended
  )
  return null
}

function mount(element: JSX.Element): Root {
  const host = window.document.createElement('div')
  window.document.body.appendChild(host)
  const root = createRoot(host as unknown as HTMLElement)
  roots.push(root)
  act(() => root.render(element))
  return root
}

beforeEach(() => {
  clock = 0
  frames = []
  timers = new Map()
  pads = []
  heard = { moves: [], held: [], actions: [], activations: 0, kinds: [] }
  const root = mount(<Pad suspended={false} />)
  setSuspended = (suspended) => act(() => root.render(<Pad suspended={suspended} />))
})

afterEach(() => {
  setFocusState('foreground')
  for (const root of roots.splice(0)) act(() => root.unmount())
})

after(() => mock.restoreAll())

describe('a press', () => {
  test('of A activates once, however long it is held', () => {
    pads = [pad({ pressed: [A] })]

    hold(1000)

    assert.equal(heard.activations, 1)
  })

  test('fires again only after it has been let go', () => {
    pads = [pad({ pressed: [A] })]
    step(3)
    pads = [pad()]
    step()
    pads = [pad({ pressed: [A] })]
    step()

    assert.equal(heard.activations, 2)
  })

  test('of each face and shoulder button is the action the hint bar names', () => {
    for (const button of [B, X, Y, LB, RB, START]) {
      pads = [pad({ pressed: [button] })]
      step()
      pads = [pad()]
      step()
    }

    assert.deepEqual(heard.actions, [
      'back',
      'cancelTransfer',
      'search',
      'tabLeft',
      'tabRight',
      'menu'
    ])
  })

  test('says it came from the pad, so the hints can show pad buttons', () => {
    pads = [pad({ pressed: [B] })]
    step()

    assert.deepEqual(heard.kinds, ['gamepad'])
  })

  test('says nothing while nothing is pressed, though the poll runs every frame', () => {
    pads = [pad()]

    hold(1000)

    assert.deepEqual(heard.kinds, [])
  })
})

describe('a held direction', () => {
  test('moves once at once, and only starts repeating after a pause', () => {
    // A tap is a step and a hold is a scroll; repeating straight away would
    // turn every tap into two.
    pads = [pad({ pressed: [DOWN] })]

    step()
    assert.deepEqual(heard.moves, ['down'])

    hold(200)
    assert.equal(heard.moves.length, 1, 'it should not repeat during the pause')

    hold(1000)
    assert.ok(heard.moves.length > 3, `it should repeat while held, moved ${heard.moves.length}`)
    assert.ok(heard.moves.every((direction) => direction === 'down'))
  })

  test('says which moves are its repeats, so the page can keep up with them', () => {
    pads = [pad({ pressed: [DOWN] })]

    step()
    hold(1000)

    assert.equal(heard.held[0], false, 'the first move is a press')
    assert.ok(heard.held.length > 3)
    assert.ok(heard.held.slice(1).every(Boolean), 'every move after it is a repeat')
  })

  test('comes from the stick past its dead zone, and not from a stick at rest', () => {
    pads = [pad({ axes: [0.2, -0.3] })]
    step()
    assert.deepEqual(heard.moves, [], 'a stick resting slightly off centre is not a press')

    pads = [pad({ axes: [0.9, 0] })]
    step()
    pads = [pad({ axes: [0, -0.9] })]
    step()
    pads = [pad({ axes: [-0.9, 0] })]
    step()

    assert.deepEqual(heard.moves, ['right', 'up', 'left'])
  })
})

describe('a pad Chromium could not identify', () => {
  test('steers with the hat it reports as a second pair of axes', () => {
    pads = [pad({ mapping: '', axes: [0, 0, 0, 0, 0, 0, 0, 1] })]
    step()
    pads = [pad({ mapping: '', axes: [0, 0, 0, 0, 0, 0, -1, 0] })]
    step()

    assert.deepEqual(heard.moves, ['down', 'left'])
  })

  test('opens the menu from Start where the joystick driver puts it', () => {
    pads = [pad({ mapping: '', pressed: [RT] })]
    step()

    assert.deepEqual(heard.actions, ['menu'])
  })

  test('while on a pad that is mapped, that button is the right trigger and opens nothing', () => {
    pads = [pad({ pressed: [RT], axes: [0, 0, 0, 0, 0, 0, 1, 1] })]
    step()

    assert.deepEqual(heard.actions, [])
    assert.deepEqual(heard.moves, [], 'a mapped pad has no hat axes to read')
  })
})

describe('with more than one pad', () => {
  test('the first connected one drives, so no press is read twice', () => {
    pads = [null, pad({ pressed: [A] }), pad({ pressed: [A] })]
    step()

    assert.equal(heard.activations, 1)
  })
})

describe('L3 and R3 held together', () => {
  test('toggle the performance overlay once per hold, and only after the hold', () => {
    pads = [pad({ pressed: [L3, R3] })]

    hold(PERF_CHORD_MS / 2)
    assert.deepEqual(heard.actions, [], 'clicking both sticks is not yet asking')

    hold(PERF_CHORD_MS * 2)
    assert.deepEqual(heard.actions, ['perfOverlay'])
    assert.deepEqual(heard.kinds, ['gamepad'])

    pads = [pad()]
    step()
    pads = [pad({ pressed: [L3, R3] })]
    hold(PERF_CHORD_MS * 2)
    assert.deepEqual(heard.actions, ['perfOverlay', 'perfOverlay'], 'a second hold toggles back')
  })

  test('one stick alone, however long, is nothing', () => {
    pads = [pad({ pressed: [L3] })]
    hold(PERF_CHORD_MS * 2)
    pads = [pad({ pressed: [R3] })]
    hold(PERF_CHORD_MS * 2)

    assert.deepEqual(heard.actions, [])
  })

  test('letting go of either starts the hold over', () => {
    pads = [pad({ pressed: [L3, R3] })]
    hold(PERF_CHORD_MS * 0.75)
    pads = [pad({ pressed: [L3] })]
    step()
    pads = [pad({ pressed: [L3, R3] })]
    hold(PERF_CHORD_MS * 0.75)

    assert.deepEqual(heard.actions, [])
  })

  test("is the game's while a game has the screen", () => {
    setSuspended(true)
    pads = [pad({ pressed: [L3, R3] })]
    hold(PERF_CHORD_MS * 2)

    assert.deepEqual(heard.actions, [])
  })

  test('is not read on a pad without a mapping, where those buttons are not the sticks', () => {
    pads = [pad({ pressed: [L3, R3], mapping: '' })]
    hold(PERF_CHORD_MS * 2)

    assert.ok(!heard.actions.includes('perfOverlay'))
  })
})

describe('while a game has the screen', () => {
  test("the pad is the game's, and nothing reaches the interface", () => {
    setSuspended(true)
    pads = [pad({ pressed: [A, B, DOWN] })]

    hold(1000)

    assert.equal(heard.activations, 0)
    assert.deepEqual(heard.moves, [])
    assert.deepEqual(heard.actions, [])
  })

  test('only Start, held down, comes back to the interface, and once', () => {
    setSuspended(true)
    pads = [pad({ pressed: [START] })]

    hold(500)
    assert.deepEqual(heard.actions, [], 'a press any game might use is not enough')

    hold(5000)
    assert.deepEqual(heard.actions, ['menu'])
    assert.deepEqual(heard.kinds, ['gamepad'])
  })

  test('letting go of Start starts the hold over', () => {
    setSuspended(true)
    pads = [pad({ pressed: [START] })]
    hold(1000)
    // Let go for long enough to be read: the pad is read on a timer then.
    pads = [pad()]
    hold(SUSPENDED_POLL_MS)
    pads = [pad({ pressed: [START] })]
    hold(1000)

    assert.deepEqual(heard.actions, [], 'two short holds are not one long one')
  })

  test('a direction still down when the game ends does not carry on into the library', () => {
    pads = [pad({ pressed: [DOWN] })]
    step()
    setSuspended(true)
    hold(1000)
    setSuspended(false)
    hold(SUSPENDED_POLL_MS)

    // Down again, as a fresh press once the game is gone, and no repeat
    // inherited from before it.
    assert.deepEqual(heard.moves, ['down', 'down'])
  })
})

describe('the poll', () => {
  test('asks for no frames while a game has the screen, and reads the pad on a timer', () => {
    setSuspended(true)
    step()
    assert.equal(frames.length, 0, 'no frame should be waiting')
    assert.equal(timers.size, 1, 'one read should be waiting on the timer')

    step(20)
    assert.equal(frames.length, 0)
    assert.equal(timers.size, 1)
  })

  test('is back on every frame once the game has gone', () => {
    setSuspended(true)
    step()
    setSuspended(false)
    hold(SUSPENDED_POLL_MS)
    assert.equal(frames.length, 1)
    assert.equal(timers.size, 0)
  })

  test('asks for no frames once nobody has pressed for a while, and reads the pad on a timer', () => {
    pads = [pad()]
    hold(IDLE_AFTER_MS)
    step()
    assert.equal(frames.length, 0, 'no frame should be waiting')
    assert.equal(timers.size, 1, 'one read should be waiting on the timer')
  })

  test('answers the first press after a quiet spell within one timer read, then reads every frame again', () => {
    pads = [pad()]
    hold(IDLE_AFTER_MS + 1000)
    pads = [pad({ pressed: [DOWN] })]

    hold(IDLE_POLL_MS)
    assert.deepEqual(heard.moves, ['down'])
    assert.equal(frames.length, 1, 'the next read should be on a frame')
    assert.equal(timers.size, 0)
  })

  test('stays on every frame while a direction is held, however long', () => {
    pads = [pad({ pressed: [DOWN] })]
    hold(IDLE_AFTER_MS * 2)
    assert.equal(frames.length, 1)
    assert.equal(timers.size, 0)
  })

  test('stays on every frame while only the overlay chord is held', () => {
    // The chord is read apart from the other controls, and its hold is timed
    // from frame reads; it is a press all the same.
    pads = [pad({ pressed: [L3, R3] })]
    hold(IDLE_AFTER_MS * 2)
    assert.equal(frames.length, 1)
  })

  test('asks for nothing at all while another app has the screen, and reads again on its return', () => {
    pads = [pad()]
    step()
    setFocusState('background')
    step(3)
    assert.equal(frames.length, 0, 'no frame should be waiting')
    assert.equal(timers.size, 0, 'no read should be waiting on the timer')

    pads = [pad({ pressed: [DOWN] })]
    hold(IDLE_POLL_MS * 2)
    assert.deepEqual(heard.moves, [], 'nothing is read while asleep')

    setFocusState('foreground')
    assert.deepEqual(heard.moves, ['down'], 'the pad is read at once on waking')
    step()
    assert.equal(frames.length, 1, 'then on every frame again')
  })

  test("keeps reading on the timer while asleep with a game of Galleon's in front, for the way back", () => {
    setSuspended(true)
    step()
    setFocusState('background')
    step(SUSPENDED_POLL_MS / FRAME_MS + 2)
    assert.equal(frames.length, 0)
    assert.equal(timers.size, 1, 'the held-Start read stays on its timer')
  })

  test("starts the held-Start read when a game of Galleon's starts after it fell asleep", () => {
    step()
    setFocusState('background')
    step()
    assert.equal(timers.size, 0)
    setSuspended(true)
    assert.equal(timers.size, 1, 'the held-Start read is back on its timer')
    assert.equal(frames.length, 0)
  })

  test('leaves nothing waiting once unmounted asleep', () => {
    step()
    setFocusState('background')
    step()
    for (const root of roots.splice(0)) act(() => root.unmount())
    setFocusState('foreground')
    assert.equal(frames.length, 0, 'the wake should not start a read')
  })

  test('leaves nothing waiting once unmounted, on a frame or on the timer', () => {
    step()
    for (const root of roots.splice(0)) act(() => root.unmount())
    assert.equal(frames.length, 0, 'the frame read should be cancelled')

    mount(<Pad suspended={true} />)
    step(2)
    for (const root of roots.splice(0)) act(() => root.unmount())
    assert.equal(timers.size, 0, 'the timed read should be cancelled')
  })
})

describe('while Steam has the pad and Galleon is still shown', () => {
  test('the read waiting on a frame is dropped at once, and none follows it', () => {
    pads = [pad()]
    step()
    assert.equal(frames.length, 1, 'a read should be waiting on a frame')

    pads = [pad(EVERYTHING)]
    setFocusState('overlay')
    assert.equal(frames.length, 0, 'it should not be left to read once more')
    hold(PERF_CHORD_MS * 2)
    assert.deepEqual(heard, NOTHING)
    assert.equal(frames.length, 0, 'no frame should be waiting')
    assert.equal(timers.size, 0, 'no read should be waiting on the timer')
  })

  test("a quiet pad's read waiting on the timer is dropped as well", () => {
    pads = [pad()]
    hold(IDLE_AFTER_MS)
    assert.equal(timers.size, 1, 'a read should be waiting on the timer')

    pads = [pad(EVERYTHING)]
    setFocusState('overlay')
    assert.equal(timers.size, 0, 'it should not be left to read once more')
    hold(IDLE_POLL_MS * 2)
    assert.deepEqual(heard, NOTHING)
  })

  test('what is still down when Steam is done is no press until it has been let go', () => {
    setFocusState('overlay')
    pads = [pad(EVERYTHING)]
    setFocusState('foreground')
    hold(PERF_CHORD_MS * 2)
    assert.deepEqual(heard, NOTHING, 'no press, no repeat and no chord')

    pads = [pad()]
    step()
    pads = [pad({ pressed: [A, DOWN] })]
    hold(1000)
    assert.equal(heard.activations, 1)
    assert.equal(heard.held[0], false, 'a direction pressed again is a press')
    assert.ok(heard.held.length > 3, 'and it repeats while held')
  })

  test('a hold begun before Steam took the pad does not carry on after it', () => {
    pads = [pad({ pressed: [DOWN, L3, R3] })]
    step()
    setFocusState('overlay')
    hold(PERF_CHORD_MS)
    setFocusState('foreground')
    hold(PERF_CHORD_MS * 2)
    assert.deepEqual(heard.moves, ['down'], 'the press from before, and no repeat of it')
    assert.deepEqual(heard.actions, [], 'the chord should not be timed from before')

    pads = [pad()]
    step()
    pads = [pad({ pressed: [L3, R3] })]
    hold(PERF_CHORD_MS * 2)
    assert.deepEqual(heard.actions, ['perfOverlay'], 'held again, it is asked for')
  })

  test('another control answers while one pressed for Steam is still down', () => {
    setFocusState('overlay')
    pads = [pad({ pressed: [B] })]
    setFocusState('foreground')
    pads = [pad({ pressed: [B, DOWN] })]
    step()
    assert.deepEqual(heard.moves, ['down'])
    assert.deepEqual(heard.actions, [])
  })

  test('uncovered from behind another app, the page wakes but the pad stays with Steam', () => {
    setFocusState('background')
    pads = [pad({ pressed: [A] })]
    setFocusState('overlay')
    hold(1000)
    assert.equal(frames.length, 0, 'the wake should not start a read')
    assert.equal(timers.size, 0)

    setFocusState('foreground')
    step()
    assert.equal(heard.activations, 0, 'A was pressed for Steam')
    assert.equal(frames.length, 1, 'the pad is read on every frame again')

    pads = [pad()]
    step()
    pads = [pad({ pressed: [A] })]
    step()
    assert.equal(heard.activations, 1)
  })

  test('an app that takes the screen next leaves an ordinary wake, read at once', () => {
    setFocusState('overlay')
    setFocusState('background')
    step()
    assert.equal(frames.length, 0)
    assert.equal(timers.size, 0)

    pads = [pad({ pressed: [DOWN] })]
    setFocusState('foreground')
    assert.deepEqual(heard.moves, ['down'])
  })

  test("held Start is Steam's too, and counts again once it has been let go", () => {
    setSuspended(true)
    pads = [pad({ pressed: [START] })]
    setFocusState('overlay')
    assert.equal(timers.size, 0, 'the held-Start read is dropped')
    hold(5000)
    setFocusState('foreground')
    hold(5000)
    assert.deepEqual(heard, NOTHING)

    pads = [pad()]
    hold(SUSPENDED_POLL_MS)
    pads = [pad({ pressed: [START] })]
    hold(5000)
    assert.deepEqual(heard.actions, ['menu'])
  })

  test("a game of Galleon's that starts then has held Start read, however the news arrives", () => {
    // The page hears of the screen and of the game in two messages.
    for (const first of ['the screen', 'the game']) {
      setSuspended(false)
      setFocusState('overlay')
      if (first === 'the game') setSuspended(true)
      setFocusState('background')
      setSuspended(true)
      assert.equal(timers.size, 1, `told of ${first} first, the read should be on its timer`)
    }

    pads = [pad({ pressed: [START] })]
    hold(5000)
    assert.deepEqual(heard.actions, ['menu'])
  })

  test('once unmounted, nothing reads when Steam is done', () => {
    setFocusState('overlay')
    for (const root of roots.splice(0)) act(() => root.unmount())
    setFocusState('foreground')
    assert.equal(frames.length, 0)
    assert.equal(timers.size, 0)
  })

  test('an interface mounted then waits for the pad, and takes no press left from Steam', () => {
    for (const root of roots.splice(0)) act(() => root.unmount())
    setFocusState('overlay')
    mount(<Pad suspended={false} />)
    assert.equal(frames.length, 0)

    pads = [pad({ pressed: [A] })]
    setFocusState('foreground')
    assert.equal(heard.activations, 0)
    assert.equal(frames.length, 1)
  })
})

describe('whether a pad is there', () => {
  test('is a yes for any pad, and a no for empty slots', () => {
    pads = [null, null]
    assert.equal(gamepadPresent(), false)

    pads = [null, pad()]
    assert.equal(gamepadPresent(), true)
  })

  test('names the pad for the pre-flight check, and says when it has no mapping', () => {
    const names: (string | null)[] = []
    function Name(): null {
      names.push(useGamepadName())
      return null
    }

    pads = [pad({ id: 'Xbox Wireless Controller', mapping: '' })]
    mount(<Name />)

    assert.equal(names.at(-1), 'Xbox Wireless Controller (unmapped)')
  })

  test('is nothing at all before a pad has been seen', () => {
    const names: (string | null)[] = []
    function Name(): null {
      names.push(useGamepadName())
      return null
    }

    pads = [null]
    mount(<Name />)

    assert.equal(names.at(-1), null)
  })
})
