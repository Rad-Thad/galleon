import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { describe, test } from 'node:test'
import type { FocusState, RunningState } from '@shared/api'
import { STEAM_UI_APP } from './focusstate.ts'
import { playingOwnGame, watchSleep, type SleepWindow } from './sleepwatch.ts'

const OWN = 3141592653
const GAME = 1145360

/** A window whose events the test raises, and what it was sent. */
function fakeWindow(): SleepWindow & {
  emit: (event: string) => void
  load: () => void
  sent: FocusState[]
  visible: boolean
  minimized: boolean
} {
  const events = new EventEmitter()
  const contents = new EventEmitter()
  const window = {
    sent: [] as FocusState[],
    visible: true,
    minimized: false,
    on: (event: string, fn: () => void) => events.on(event, fn),
    once: (event: string, fn: () => void) => events.once(event, fn),
    emit: (event: string) => void events.emit(event),
    load: () => void contents.emit('did-finish-load'),
    isVisible: () => window.visible,
    isMinimized: () => window.minimized,
    webContents: {
      send: (channel: string, state: FocusState) => {
        assert.equal(channel, 'focus:state')
        window.sent.push(state)
      },
      on: (event: string, fn: () => void) => contents.on(event, fn)
    }
  }
  return window
}

/** Stands in for `RomMixApp.onRunning`. */
function runningFeed(): {
  onRunning: (listener: (state: RunningState) => void) => () => void
  tell: (state: RunningState) => void
  listeners: () => number
} {
  const listeners = new Set<(state: RunningState) => void>()
  return {
    onRunning: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    tell: (state) => listeners.forEach((listener) => listener(state)),
    listeners: () => listeners.size
  }
}

const tick = (): Promise<void> => new Promise((done) => setTimeout(done, 5))

describe("what counts as Galleon's own game in front", () => {
  test('a game or an emulator up, not one still starting and not a Steam game', () => {
    assert.equal(playingOwnGame({ running: true, romId: 3, stage: null }), true)
    assert.equal(playingOwnGame({ running: true, romId: null, emulator: 'Eden' }), true)
    assert.equal(playingOwnGame({ running: true, romId: 3, stage: 'Installing core' }), false)
    assert.equal(playingOwnGame({ running: true, romId: null, steam: 'Some game' }), false)
    assert.equal(playingOwnGame({ running: false, romId: null, stage: null }), false)
  })
})

describe('the sleep watch', () => {
  test('starts awake, and a window never told it has the focus stays awake', () => {
    const window = fakeWindow()
    const feed = runningFeed()
    const stop = watchSleep(window, { ownApps: [], reader: null, onRunning: feed.onRunning })
    window.emit('show')
    assert.deepEqual(window.sent, [])
    stop()
  })

  test('sleeps on blur, hide or minimise, and wakes when shown and focused again', () => {
    const window = fakeWindow()
    const feed = runningFeed()
    const stop = watchSleep(window, { ownApps: [], reader: null, onRunning: feed.onRunning })
    window.emit('blur')
    window.emit('focus')
    window.visible = false
    window.emit('hide')
    window.visible = true
    window.emit('show')
    window.minimized = true
    window.emit('minimize')
    window.minimized = false
    window.emit('restore')
    assert.deepEqual(window.sent, [
      'background',
      'foreground',
      'background',
      'foreground',
      'background',
      'foreground'
    ])
    stop()
  })

  test('tells onState each state the page is sent, and nothing once stopped', () => {
    const window = fakeWindow()
    const feed = runningFeed()
    const told: FocusState[] = []
    const stop = watchSleep(window, {
      ownApps: [],
      reader: null,
      onRunning: feed.onRunning,
      onState: (state) => told.push(state)
    })
    window.emit('blur')
    window.emit('focus')
    stop()
    window.emit('blur')
    assert.deepEqual(told, ['background', 'foreground'])
    assert.deepEqual(told, window.sent)
  })

  test("sleeps while a game of Galleon's own is up, and not while it starts", () => {
    const window = fakeWindow()
    const feed = runningFeed()
    const stop = watchSleep(window, { ownApps: [], reader: null, onRunning: feed.onRunning })
    feed.tell({ running: true, romId: 3, stage: 'Installing core' })
    assert.deepEqual(window.sent, [])
    feed.tell({ running: true, romId: 3, stage: null })
    feed.tell({ running: false, romId: null, stage: null })
    assert.deepEqual(window.sent, ['background', 'foreground'])
    stop()
  })

  test('a page loaded again while asleep is told so, and one awake is told nothing', () => {
    const window = fakeWindow()
    const feed = runningFeed()
    const stop = watchSleep(window, { ownApps: [], reader: null, onRunning: feed.onRunning })
    window.load()
    assert.deepEqual(window.sent, [])
    window.emit('blur')
    window.load()
    assert.deepEqual(window.sent, ['background', 'background'])
    stop()
  })

  test('a reload keeps the pad with Steam, and an emulator still puts the page to sleep', async () => {
    const window = fakeWindow()
    const feed = runningFeed()
    const stop = watchSleep(window, {
      ownApps: [OWN],
      reader: {
        read: async () => ({ focusedApp: STEAM_UI_APP, shownApp: OWN }),
        unavailable: () => false,
        close: () => {}
      },
      onRunning: feed.onRunning
    })
    await tick()
    window.load()
    feed.tell({ running: true, romId: 3 })
    feed.tell({ running: false, romId: null })
    stop()
    assert.deepEqual(window.sent, ['overlay', 'overlay', 'background', 'overlay'])
  })

  test("follows gamescope's focused app, and closing the window ends it all", async () => {
    const window = fakeWindow()
    const feed = runningFeed()
    let focused = GAME
    let reads = 0
    let closed = false
    watchSleep(window, {
      ownApps: [OWN],
      pollMs: 1,
      onRunning: feed.onRunning,
      reader: {
        read: async () => {
          reads += 1
          return { focusedApp: focused }
        },
        unavailable: () => false,
        close: () => {
          closed = true
        }
      }
    })
    for (let i = 0; i < 20 && window.sent.length === 0; i += 1) await tick()
    focused = OWN
    for (let i = 0; i < 20 && window.sent.length === 1; i += 1) await tick()
    assert.deepEqual(window.sent, ['background', 'foreground'])

    window.emit('closed')
    assert.equal(closed, true, 'the display connection is closed')
    assert.equal(feed.listeners(), 0, 'the running feed is let go')
    const after = reads
    await tick()
    await tick()
    assert.ok(reads <= after + 1, 'gamescope is not asked again')
    window.emit('blur')
    assert.deepEqual(window.sent, ['background', 'foreground'], 'nothing is sent after it')
  })
})
