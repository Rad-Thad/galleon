import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { emulatorById, type EmulatorCommands, type EmulatorState } from '@config/emulators'
import { sendAction, type SendOptions } from './emulatorcommands.ts'
import { log } from './log.ts'
import type { CheckResult, Scenario } from './selftest.ts'
import { SKIP } from './selftest.ts'
import { LAUNCH_SKIP, payloadFor, type EmulatorScenarioDeps } from './selftestemulators.ts'
import { POLL_MS } from './selftestlaunch.ts'
import type { SandboxPlan } from './selftestsandbox.ts'

/**
 * `multidisc.playlist` (M6-08): a multi-disc playlist starts in its sandboxed
 * emulator, and the "next disc" command changes the disc while it runs.
 *
 * The emulator, its payload and the way of running the system come from the
 * request's `playlist`. The descriptor says how its emulator takes the command
 * (`EmulatorCommands`) and where its sandbox has it log what the command did:
 * once the emulator's window is up, the command is sent, and the check passes
 * when the log names the second disc in the tray. The launch cycle is one of
 * its own, so the command never reaches the one `launch.<emulator>` reads.
 */

export const MULTIDISC_CHECK = 'multidisc.playlist'

/** How long the log has to name the second disc once the command is sent. */
export const DISC_MS = 15_000

export interface MultidiscDeps {
  /** The test home; the playlist is found below it, as a payload is. */
  home: string
  playlist: { emulator: string; payload: string; variant: string | null } | null
  emulators: () => Promise<EmulatorState[]>
  plan: (state: EmulatorState, system: string, romPath: string, variant?: string) => SandboxPlan
  cycle: EmulatorScenarioDeps['cycle']
  /** See `sendAction`. */
  send?: typeof sendAction
  /** A file's text, or null when it cannot be read. */
  readText?: (path: string) => string | null
  /** See `payloadFor`. */
  realPath?: (path: string) => string | null
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

interface Changed {
  sent: boolean
  /** The last disc the log named in the tray, and of how many; null when it named none. */
  disc: number | null
  discs: number | null
  confirmMs: number | null
}

export function multidiscScenario(deps: MultidiscDeps): Scenario {
  return async ({ signal }) => {
    const now = deps.now ?? Date.now
    const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
    const readText = deps.readText ?? readTextOrNull
    const send = deps.send ?? sendAction

    if (signal.aborted) return result('skip', SKIP.aborted)
    if (deps.playlist === null) return result('skip', 'no-playlist')
    const { emulator, variant } = deps.playlist
    const payload = payloadFor(deps.home, deps.playlist.payload, deps.realPath)
    if ('skip' in payload) return result('skip', payload.skip)
    const commands = emulatorById(emulator)?.commands
    const pattern = commands?.log?.confirms['next-disc']
    if (!commands?.actions['next-disc'] || !commands.log || pattern === undefined) {
      return result('skip', 'no-disc-command')
    }
    const state = (await deps.emulators()).find((e) => e.id === emulator)
    if (!state?.available || !state.install) return result('skip', LAUNCH_SKIP.notInstalled)
    const plan = deps.plan(state, payload.system, payload.path, variant ?? undefined)
    if (plan.kind === 'skip')
      return result('skip', plan.reason, { detail: plan.detail, ...plan.facts })
    const flatpak = state.install.kind === 'flatpak'

    const logFile = join(plan.folders.root, commands.log.file)
    const confirms = new RegExp(pattern, 'g')
    const held: { task: Promise<Changed> | null } = { task: null }
    const [launch] = await deps.cycle(emulator, plan, state, signal, false, (shown, pid) => {
      const options = flatpak ? { flatpak: { pid, signal: shown } } : undefined
      held.task = changeDisc(commands, logFile, confirms, shown, {
        send,
        options,
        readText,
        now,
        sleep
      })
      return held.task
    })
    // The cycle stops waiting on the work past its limit, and the work is
    // then told to stop: what it found is read only once it has.
    const changed = held.task ? await held.task : null
    const metrics = {
      emulator,
      windowMs: launch.metrics.windowMs ?? null,
      sent: changed ? Number(changed.sent) : null,
      disc: changed?.disc ?? null,
      discs: changed?.discs ?? null,
      confirmMs: changed?.confirmMs ?? null
    }
    if (signal.aborted) return result('skip', SKIP.aborted, metrics)
    if (launch.result === 'skip' || launch.result === 'error') {
      return result(launch.result, launch.reason ?? launch.result, metrics)
    }
    if (launch.result === 'fail') return result('fail', `launch-${launch.reason}`, metrics)
    if (changed === null) return result('fail', 'not-shown', metrics)
    if (!changed.sent) return result('error', 'command-not-sent', metrics)
    if (changed.disc === 2 && (changed.discs ?? 0) >= 2) return result('pass', null, metrics)
    return result('fail', changed.disc === null ? 'no-disc-logged' : 'disc-not-changed', metrics)
  }
}

/**
 * Sends the command and reads the log until a line after it names the
 * second disc, `DISC_MS` passes, or the cycle asks the work to stop. Lines
 * already in the log when the command goes (the first disc, put in as the
 * playlist loads) do not count.
 */
async function changeDisc(
  commands: EmulatorCommands,
  logFile: string,
  confirms: RegExp,
  signal: AbortSignal,
  io: {
    send: NonNullable<MultidiscDeps['send']>
    options?: SendOptions
    readText: NonNullable<MultidiscDeps['readText']>
    now: () => number
    sleep: (ms: number) => Promise<void>
  }
): Promise<Changed> {
  const before = io.readText(logFile)?.length ?? 0
  let sent = false
  try {
    sent = await io.send(commands, 'next-disc', io.options)
  } catch (cause) {
    log.warn('selftest', 'the next-disc command could not be sent', { cause })
  }
  const changed: Changed = { sent, disc: null, discs: null, confirmMs: null }
  if (!sent) return changed
  const sentAt = io.now()
  while (!signal.aborted && io.now() - sentAt < DISC_MS) {
    const text = io.readText(logFile)
    // A log that was started afresh is read from its start.
    const fresh = text === null ? '' : text.length < before ? text : text.slice(before)
    for (const match of fresh.matchAll(confirms)) {
      changed.disc = Number(match[1])
      changed.discs = Number(match[2])
    }
    if (changed.disc === 2) {
      changed.confirmMs = io.now() - sentAt
      return changed
    }
    await io.sleep(POLL_MS)
  }
  return changed
}

function readTextOrNull(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

function result(
  outcome: CheckResult['result'],
  reason: string | null,
  metrics: CheckResult['metrics'] = {}
): CheckResult {
  return {
    id: MULTIDISC_CHECK,
    result: outcome,
    metrics,
    thresholds: { confirmMs: DISC_MS },
    reason,
    evidence: []
  }
}
