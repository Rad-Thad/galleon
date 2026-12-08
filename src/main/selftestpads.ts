import { rmSync } from 'node:fs'
import { basename, isAbsolute, join, relative, sep } from 'node:path'
import { emulatorById, type EmulatorDescriptor, type EmulatorState } from '@config/emulators'
import { log } from './log.ts'
import type { CheckResult, Scenario } from './selftest.ts'
import { SKIP } from './selftest.ts'
import { LAUNCH_SKIP, payloadFor, type EmulatorScenarioDeps } from './selftestemulators.ts'
import type { SandboxPlan } from './selftestsandbox.ts'

/**
 * `pads.<emulator>` (M7-12, ADR 0019): the session's per-pad file is the
 * layout the emulator reads for the device's pad, rather than its own
 * default.
 *
 * Only the device knows the pad's name and whether Steam's SDL mapping
 * reaches Galleon's children, so the check runs the emulator twice in its
 * sandbox with the payload. The first start only learns the pads the
 * emulator names in its output. The second has the files the descriptor's
 * `launchFiles` builds for those pads from Steam's SDL mapping (the owner's
 * own files are never read), and passes when the emulator names a pad again
 * and says of none that it fell back to its default
 * (`EmulatorDescriptor.padDefaultedFromOutput`).
 */

export const PADS_PREFIX = 'pads.'

export interface PadsDeps {
  /** The test home; the payload is found below it. */
  home: string
  /** The request's `payloads`, by emulator id; a pad check uses its emulator's. */
  payloads: Readonly<Record<string, string>>
  emulators: () => Promise<EmulatorState[]>
  plan: EmulatorScenarioDeps['plan']
  cycle: EmulatorScenarioDeps['cycle']
  /** `SDL_GAMECONTROLLERCONFIG` as Galleon's environment has it. */
  sdlControllerConfig: string | undefined
  /** The input devices' ids by name, read when the pads are known. See `inputIdsByName`. */
  padIds?: () => ReadonlyMap<string, { vendor: number; product: number }>
  /** Removes a folder the check wrote in the sandbox; never throws. */
  removeFolder?: (path: string) => void
  /** See `payloadFor`. */
  realPath?: (path: string) => string | null
}

/** The emulator a pad check id names, or null for any other id. */
export function padsEmulatorOf(id: string): string | null {
  return id.startsWith(PADS_PREFIX) && id.length > PADS_PREFIX.length
    ? id.slice(PADS_PREFIX.length)
    : null
}

/** One scenario per `pads.<emulator>` id in `checks`. */
export function padsScenarios(checks: readonly string[], deps: PadsDeps): Map<string, Scenario> {
  const scenarios = new Map<string, Scenario>()
  for (const id of checks) {
    const emulator = padsEmulatorOf(id)
    if (emulator !== null) scenarios.set(id, padsScenario(emulator, deps))
  }
  return scenarios
}

interface Heard {
  names: Set<string>
  defaulted: number
}

export function padsScenario(emulator: string, deps: PadsDeps): Scenario {
  const id = `${PADS_PREFIX}${emulator}`
  const done = (
    outcome: CheckResult['result'],
    reason: string | null,
    metrics: CheckResult['metrics'] = {}
  ): CheckResult => ({
    id,
    result: outcome,
    metrics,
    thresholds: outcome === 'skip' ? {} : { defaulted: 0 },
    reason,
    evidence: []
  })
  return async ({ signal }) => {
    if (signal.aborted) return done('skip', SKIP.aborted)
    const descriptor = emulatorById(emulator)
    if (!descriptor?.padNamesFromOutput || !descriptor.padDefaultedFromOutput) {
      return done('skip', 'no-pad-files')
    }
    const payload = payloadFor(deps.home, deps.payloads[emulator], deps.realPath)
    if ('skip' in payload) return done('skip', payload.skip)
    const state = (await deps.emulators()).find((e) => e.id === emulator)
    if (!state?.available || !state.install) return done('skip', LAUNCH_SKIP.notInstalled)
    const plan = deps.plan(state, payload.system, payload.path)
    if (plan.kind === 'skip') return done('skip', plan.reason, { detail: plan.detail })

    const heard = (): { heard: Heard; onLine: (line: string) => void } => {
      const into: Heard = { names: new Set(), defaulted: 0 }
      return {
        heard: into,
        onLine: (line) => {
          for (const name of descriptor.padNamesFromOutput?.(line) ?? []) into.names.add(name)
          if (descriptor.padDefaultedFromOutput?.(line)) into.defaulted += 1
        }
      }
    }
    const metrics: CheckResult['metrics'] = {
      sdlConfig: Number(Boolean(deps.sdlControllerConfig)),
      padsNamed: null,
      sessionFiles: null,
      padIdsKnown: null,
      defaulted: null
    }

    const first = heard()
    const [learnt] = await deps.cycle(emulator, plan, state, signal, false, undefined, first.onLine)
    if (signal.aborted) return done('skip', SKIP.aborted, metrics)
    const unmeasured = notMeasured(learnt)
    if (unmeasured) return done(unmeasured.result, unmeasured.reason, metrics)
    metrics.padsNamed = first.heard.names.size
    if (first.heard.names.size === 0) return done('skip', 'no-pad-named', metrics)

    const padIds = deps.padIds?.() ?? new Map()
    metrics.padIdsKnown = [...first.heard.names].filter((name) => padIds.has(name)).length
    const files = sessionFiles(
      descriptor,
      plan,
      payload.system,
      [...first.heard.names],
      padIds,
      deps
    )
    if (files === 'refused') return done('error', 'bad-launch-file', metrics)
    metrics.sessionFiles = files.files.length
    // A pad Galleon can build no file for gets the emulator's own default
    // (ADR 0019, point 6): the outcome this check is here to catch.
    if (files.files.length === 0) return done('fail', 'no-session-file', metrics)

    const second = heard()
    const remove = deps.removeFolder ?? removeFolder
    let measured: CheckResult
    try {
      ;[measured] = await deps.cycle(
        emulator,
        { ...plan, files: [...plan.files, ...files.files] },
        state,
        signal,
        false,
        undefined,
        second.onLine
      )
    } finally {
      for (const folder of files.folders) remove(folder)
    }
    if (signal.aborted) return done('skip', SKIP.aborted, metrics)
    const again = notMeasured(measured)
    if (again) return done(again.result, again.reason, metrics)
    metrics.defaulted = second.heard.defaulted
    if (second.heard.names.size === 0) return done('skip', 'no-pad-named', metrics)
    if (second.heard.defaulted > 0) return done('fail', 'pad-defaulted', metrics)
    return done('pass', null, metrics)
  }
}

/**
 * Why a start said nothing about the pads: it was skipped, erred, or its
 * launch failed, which `launch.<emulator>` reports in its own right.
 */
function notMeasured(launch: CheckResult): { result: 'skip' | 'error'; reason: string } | null {
  if (launch.result === 'pass') return null
  if (launch.result === 'error') return { result: 'error', reason: launch.reason ?? 'error' }
  if (launch.result === 'skip') return { result: 'skip', reason: launch.reason ?? 'skip' }
  return { result: 'skip', reason: `launch-${launch.reason ?? 'failed'}` }
}

/**
 * The descriptor's launch files for the pads, as the sandbox's own files,
 * and the folders they go in, which the check removes again. Built as a real
 * launch builds them but without the player's install, so nothing of the
 * owner's is read. A file in no folder of its own, or in one the sandbox
 * itself uses, would outlast the check or clash with the sandbox, so it is
 * refused.
 */
function sessionFiles(
  descriptor: EmulatorDescriptor,
  plan: Extract<SandboxPlan, { kind: 'run' }>,
  system: string,
  padNames: readonly string[],
  padIds: ReadonlyMap<string, { vendor: number; product: number }>,
  deps: PadsDeps
): { files: { path: string; content: string }[]; folders: string[] } | 'refused' {
  const root = plan.folders.root
  const built =
    descriptor.launchFiles?.({
      system,
      launcherDir: root,
      padNames,
      padIds,
      ...(deps.sdlControllerConfig === undefined
        ? {}
        : { sdlControllerConfig: deps.sdlControllerConfig })
    }) ?? []
  const reserved = usedBySandbox(plan)
  const folders = new Set<string>()
  const files: { path: string; content: string }[] = []
  for (const file of built) {
    const folder = file.folder
    if (folder === undefined || !plain(folder) || !plain(file.name) || reserved.has(folder)) {
      log.warn('selftest', 'a launch file the pad check cannot write', {
        emulator: descriptor.id,
        folder: folder ?? null
      })
      return 'refused'
    }
    folders.add(join(root, folder))
    files.push({ path: join(root, folder, file.name), content: file.content })
  }
  return { files, folders: [...folders] }
}

/**
 * The names directly in the sandbox's root that the sandbox itself uses: its
 * folders, the XDG roots its environment points at, and its own files'.
 */
function usedBySandbox(plan: Extract<SandboxPlan, { kind: 'run' }>): Set<string> {
  const { root, ...folders } = plan.folders
  const paths = [
    ...Object.values(folders),
    plan.bios,
    ...Object.values(plan.env),
    ...plan.files.map((file) => file.path)
  ]
  const names = new Set<string>()
  for (const path of paths) {
    const rel = relative(root, path)
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) continue
    names.add(rel.split(sep)[0])
  }
  return names
}

function plain(name: string): boolean {
  return name !== '' && basename(name) === name && !name.startsWith('.') && name !== '..'
}

function removeFolder(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true })
  } catch (cause) {
    log.warn('selftest', 'a folder the pad check wrote could not be removed', { cause })
  }
}
