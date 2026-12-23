import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createSocket } from 'node:dgram'
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EmulatorCommands, EmulatorState } from '@config/emulators'
import { sendAction } from './emulatorcommands.ts'
import { SKIP, type CheckResult } from './selftest.ts'
import { DISC_MS, multidiscScenario, type MultidiscDeps } from './selftestmultidisc.ts'
import type { SandboxPlan } from './selftestsandbox.ts'

/**
 * `multidisc.playlist` against a stand-in for RetroArch: a UDP listener on
 * loopback that, once it has heard the whole next-disc sequence, writes the
 * line RetroArch logs for the disc it put in the tray into the sandbox's log.
 * RetroArch is named because its descriptor is the one that takes the command.
 */

const PLAYLIST = 'roms/psx/galleon-ps1-twodisc.m3u'

interface Rig {
  home: string
  root: string
  logFile: string
  planned: { variant?: string; system?: string; romPath?: string }
  deps: MultidiscDeps
  close: () => void
}

/**
 * A test home with the playlist in it, a sandbox whose log already names the
 * first disc, and a listener that logs `afterNext` once it has heard the
 * sequence (nothing when it is null).
 */
async function rig(afterNext: string | null, overrides: Partial<MultidiscDeps> = {}): Promise<Rig> {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'galleon-multidisc-')))
  mkdirSync(join(home, 'roms', 'psx'), { recursive: true })
  writeFileSync(join(home, PLAYLIST), 'a.cue\nb.cue\n')
  const root = join(home, 'sandbox', 'retroarch')
  const logFile = join(root, 'data', 'logs', 'retroarch.log')
  mkdirSync(join(logFile, '..'), { recursive: true })
  writeFileSync(logFile, '[INFO] [Disc]: Setting disc in tray: 1/2 - galleon-ps1-disc1\n')

  const socket = createSocket('udp4')
  const heard: string[] = []
  socket.on('message', (message) => {
    heard.push(message.toString('utf8'))
    if (heard.length === 3 && afterNext !== null) appendFileSync(logFile, `${afterNext}\n`)
  })
  await new Promise<void>((resolve) => socket.bind(0, '127.0.0.1', resolve))
  const port = socket.address().port

  const planned: Rig['planned'] = {}
  const state = { id: 'retroarch', available: true, install: { kind: 'binary', ref: '/x' } }
  const deps: MultidiscDeps = {
    home,
    playlist: { emulator: 'retroarch', payload: PLAYLIST, variant: 'pcsx_rearmed' },
    emulators: async () => [state as unknown as EmulatorState],
    plan: (_state, system, romPath, variant) => {
      Object.assign(planned, { system, romPath, variant })
      return { kind: 'run', folders: { root } } as unknown as SandboxPlan
    },
    // The cycle as a shown emulator gives it: the work runs, and the cycle
    // waits for it.
    cycle: async (emulator, _plan, _state, _signal, _expectSave, whileShown) => {
      await whileShown?.(new AbortController().signal, 4242)
      return [launched(emulator, 'pass'), launched(emulator, 'pass')]
    },
    send: (commands: EmulatorCommands, action) => sendAction(commands, action, { port, gapMs: 1 }),
    ...overrides
  }
  return {
    home,
    root,
    logFile,
    planned,
    deps,
    close: () => {
      socket.close()
      rmSync(home, { recursive: true, force: true })
    }
  }
}

function launched(emulator: string, result: CheckResult['result'], reason?: string): CheckResult {
  return {
    id: `launch.${emulator}`,
    result,
    metrics: { windowMs: 1200 },
    thresholds: {},
    reason: reason ?? null,
    evidence: []
  }
}

/** A clock that moves on with every sleep, so a wait runs out at once. */
function fastClock(): Pick<MultidiscDeps, 'now' | 'sleep'> {
  let at = 0
  return {
    now: () => at,
    // Still a real pause, short, so the listener's write can land.
    sleep: async (ms) => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      at += ms
    }
  }
}

const run = async (
  deps: MultidiscDeps,
  signal = new AbortController().signal
): Promise<CheckResult> =>
  (await multidiscScenario(deps)({ signal } as Parameters<
    ReturnType<typeof multidiscScenario>
  >[0])) as CheckResult

test('the second disc logged after the command passes, with the variant asked for', async () => {
  const r = await rig('[INFO] [Disc]: Setting disc in tray: 2/2 - galleon-ps1-disc2')
  try {
    const checked = await run(r.deps)
    assert.equal(checked.result, 'pass', checked.reason ?? '')
    assert.equal(checked.metrics.disc, 2)
    assert.equal(checked.metrics.discs, 2)
    assert.equal(checked.metrics.sent, 1)
    assert.equal(typeof checked.metrics.confirmMs, 'number')
    assert.deepEqual(r.planned, {
      system: 'psx',
      romPath: join(r.home, PLAYLIST),
      variant: 'pcsx_rearmed'
    })
  } finally {
    r.close()
  }
})

test('the Flatpak switches discs over its own loopback and reports the Deck’s tray line', async () => {
  const r = await rig(null, fastClock())
  try {
    const [installed] = await r.deps.emulators()
    const heard: string[][] = []
    const checked = await run({
      ...r.deps,
      emulators: async () => [
        { ...installed, install: { kind: 'flatpak', ref: 'org.libretro.RetroArch' } }
      ],
      send: (commands, action, options) =>
        sendAction(commands, action, {
          ...options,
          gapMs: 0,
          enter: async (args) => {
            heard.push(args)
            if (heard.length === 3)
              appendFileSync(
                r.logFile,
                '[INFO] [Disc] Setting disc in tray: 2/2 - galleon-ps1-disc2\n'
              )
          }
        })
    })
    assert.equal(checked.result, 'pass', checked.reason ?? '')
    assert.equal(checked.metrics.disc, 2)
    assert.deepEqual(
      heard,
      ['DISK_EJECT_TOGGLE', 'DISK_NEXT', 'DISK_EJECT_TOGGLE'].map((command) => [
        'enter',
        '4242',
        '/app/bin/retroarch',
        '--command',
        `${command};127.0.0.1;55355`
      ])
    )
  } finally {
    r.close()
  }
})

test('a missing core reports the file and whether the folder exists, without the home path', async () => {
  const r = await rig(null)
  try {
    const checked = await run({
      ...r.deps,
      plan: () => ({
        kind: 'skip',
        reason: 'cannot-sandbox',
        detail: 'needed-file-missing',
        facts: { missingFile: 'pcsx_rearmed_libretro.so', folderFound: 1 }
      })
    })
    assert.equal(checked.result, 'skip')
    assert.deepEqual(checked.metrics, {
      detail: 'needed-file-missing',
      missingFile: 'pcsx_rearmed_libretro.so',
      folderFound: 1
    })
  } finally {
    r.close()
  }
})

test('a disc that stays the first fails, and so does a log that names none', async () => {
  const same = await rig('[INFO] [Disc]: Setting disc in tray: 1/2', fastClock())
  try {
    const checked = await run(same.deps)
    assert.equal(checked.result, 'fail')
    assert.equal(checked.reason, 'disc-not-changed')
    assert.equal(checked.metrics.disc, 1)
  } finally {
    same.close()
  }
  const silent = await rig(null, fastClock())
  try {
    const checked = await run(silent.deps)
    assert.equal(checked.reason, 'no-disc-logged')
    assert.equal(checked.thresholds.confirmMs, DISC_MS)
  } finally {
    silent.close()
  }
})

test('a second disc already in the log before the command does not count', async () => {
  const r = await rig(null, fastClock())
  try {
    writeFileSync(r.logFile, '[INFO] [Disc]: Setting disc in tray: 2/2\n')
    const checked = await run(r.deps)
    assert.equal(checked.result, 'fail')
    assert.equal(checked.reason, 'no-disc-logged')
  } finally {
    r.close()
  }
})

test('a command that cannot be sent is an error, never a pass', async () => {
  const r = await rig(null)
  try {
    const checked = await run({ ...r.deps, send: async () => false })
    assert.equal(checked.result, 'error')
    assert.equal(checked.reason, 'command-not-sent')
  } finally {
    r.close()
  }
})

test("the launch's own failure or skip is the check's", async () => {
  const r = await rig(null)
  try {
    const failing = await run({
      ...r.deps,
      cycle: async (e) => [launched(e, 'fail', 'no-window'), launched(e, 'fail', 'no-window')]
    })
    assert.deepEqual([failing.result, failing.reason], ['fail', 'launch-no-window'])
    const skipped = await run({
      ...r.deps,
      cycle: async (e) => [launched(e, 'skip', 'missing-bios'), launched(e, 'skip', 'missing-bios')]
    })
    assert.deepEqual([skipped.result, skipped.reason], ['skip', 'missing-bios'])
    // A launch reported passing whose work never ran cannot say anything.
    const unshown = await run({
      ...r.deps,
      cycle: async (e) => [launched(e, 'pass'), launched(e, 'pass')]
    })
    assert.deepEqual([unshown.result, unshown.reason], ['fail', 'not-shown'])
  } finally {
    r.close()
  }
})

test('skips: no playlist, a missing payload, no disc command, not installed, a plan that declines', async () => {
  const r = await rig(null)
  try {
    const reason = async (deps: MultidiscDeps) => {
      const checked = await run(deps)
      assert.equal(checked.result, 'skip')
      return checked.reason
    }
    assert.equal(await reason({ ...r.deps, playlist: null }), 'no-playlist')
    assert.equal(
      await reason({ ...r.deps, playlist: { ...r.deps.playlist!, payload: 'roms/psx/gone.m3u' } }),
      'payload-missing'
    )
    assert.equal(
      await reason({ ...r.deps, playlist: { ...r.deps.playlist!, payload: '../outside.m3u' } }),
      'payload-outside-home'
    )
    // An emulator whose descriptor takes no disc command.
    assert.equal(
      await reason({ ...r.deps, playlist: { ...r.deps.playlist!, emulator: 'dolphin' } }),
      'no-disc-command'
    )
    assert.equal(await reason({ ...r.deps, emulators: async () => [] }), 'not-installed')
    assert.equal(
      await reason({
        ...r.deps,
        plan: () => ({ kind: 'skip', reason: 'cannot-sandbox', detail: 'no-recipe' })
      }),
      'cannot-sandbox'
    )
    const aborted = new AbortController()
    aborted.abort()
    assert.equal((await run(r.deps, aborted.signal)).reason, SKIP.aborted)
  } finally {
    r.close()
  }
})
