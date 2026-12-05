import { randomBytes } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'
import { biosFor } from '@config/bios'
import { emulatorById, type EmulatorState } from '@config/emulators'
import type { SaveEnvironment } from '@config/emulators/savepaths'
import { existingFiles, targetOf } from './bios.ts'
import type { CheckResult, Scenario } from './selftest.ts'
import type { SandboxPlan } from './selftestsandbox.ts'

/**
 * `bios.targets`: every installed emulator's BIOS folder is resolved the way
 * the BIOS screen resolves it, which of its system's files are already there
 * is read without writing a byte to the owner's folders, and a fixture BIOS
 * installed into the emulator's sandbox lands in the folder the sandbox tells
 * the emulator to read.
 *
 * Nothing in the results names a path: the owner's folders are in the
 * owner's home.
 */
export const BIOS_TARGETS_CHECK = 'bios.targets'

/** Why the check did not pass. Codes, not prose: they are read by the agent. */
export const BIOS_TARGETS_REASON = {
  noEmulator: 'no-bios-emulator',
  cannotSandbox: 'cannot-sandbox',
  unresolved: 'folder-unresolved',
  notFound: 'fixture-not-found'
} as const

/**
 * The name a fixture takes when the system has no known BIOS file, so a
 * descriptor that places files by name still has one to place.
 */
const FIXTURE_NAME = 'galleon-fixture.bin'

export interface BiosTargetsDeps {
  /** The probe's view of the installed emulators. */
  emulators: () => Promise<EmulatorState[]>
  /** `devicePlan` for this emulator, system and payload. */
  plan: (state: EmulatorState, system: string, romPath: string) => SandboxPlan
  /** The read-only view of the disk a descriptor answers `bios` against. */
  env: SaveEnvironment
  /** The test home, `GALLEON_HOME`; the sandboxes are below it. */
  home: string
}

/** What one emulator showed. */
interface Seen {
  id: string
  resolved: boolean
  present: number
  missing: number
  /** True or false once a fixture was tried; the plan's cause when it could not be. */
  placed: boolean | string
}

export function biosTargetsScenario(deps: BiosTargetsDeps): Scenario {
  return async () => {
    const installed = (await deps.emulators()).filter(
      (state) => state.install !== null && state.paths.bios !== null
    )
    const seen: Seen[] = []
    for (const state of installed) seen.push(await look(state, deps))
    return verdict(seen)
  }
}

/**
 * The system an emulator's BIOS is looked at for: the first it runs that has
 * known files, so a presence count means something, else its first.
 */
function systemOf(state: EmulatorState): string | null {
  const systems = emulatorById(state.id)?.systems ?? []
  return systems.find((system) => biosFor(system) !== null) ?? systems[0] ?? null
}

async function look(state: EmulatorState, deps: BiosTargetsDeps): Promise<Seen> {
  const system = systemOf(state)
  const names = (system ? biosFor(system)?.files.map((file) => file.name) : null) ?? []
  const unresolved: Seen = { id: state.id, resolved: false, present: 0, missing: 0, placed: false }
  if (system === null) return unresolved

  let present = 0
  let looked = 0
  let resolved = true
  for (const name of names.length > 0 ? names : [FIXTURE_NAME]) {
    const dir = targetOf(state, system, name, deps.env)
    // Null is a file only the emulator's own installer can take, which still
    // has a definite home on the BIOS screen; it is not a folder to resolve.
    if (dir === null) continue
    if (!isAbsolute(dir)) {
      resolved = false
      continue
    }
    if (!names.includes(name)) continue
    looked += 1
    if ((await existingFiles(dir)).has(name.toLowerCase())) present += 1
  }
  if (!resolved) return unresolved

  const placed = placeFixture(state, system, names[0] ?? FIXTURE_NAME, deps)
  return { id: state.id, resolved, present, missing: looked - present, placed }
}

/**
 * Installs one fixture BIOS where the BIOS screen would put it for the
 * emulator's sandbox, then removes it. True when it landed inside the folder
 * the sandbox's recipe points the emulator at.
 *
 * A file already at that name, such as the sandbox's copy of the owner's own,
 * is never written over: the fixture goes in only where nothing is, and only
 * the file this call made is removed.
 */
function placeFixture(
  state: EmulatorState,
  system: string,
  name: string,
  deps: BiosTargetsDeps
): boolean | string {
  const plan = deps.plan(state, system, join(deps.home, 'bios-targets', 'no-payload'))
  if (plan.kind !== 'run') return plan.detail
  const dir = targetOf(state, system, name, deps.env, { ...state.paths, bios: plan.bios })
  if (dir === null || !inside(plan.bios, dir)) return false
  const target = join(dir, name)
  if (existsSync(target)) return true

  // Written beside, then linked into place: a link refuses a name that is
  // taken, so a file that appeared in between is never written over.
  const part = join(plan.folders.root, `.bios-targets-${randomBytes(6).toString('hex')}`)
  const content = `Galleon self-test fixture BIOS for ${system}\n`
  let linked = false
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(part, content, { flag: 'wx' })
    linkSync(part, target)
    linked = true
    return readFileSync(target, 'utf8') === content
  } catch {
    return false
  } finally {
    rmSync(part, { force: true })
    if (linked) rmSync(target, { force: true })
  }
}

/** Whether `path` is `dir` or below it, by resolved names. */
function inside(dir: string, path: string): boolean {
  const rel = relative(dir, path)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function verdict(seen: readonly Seen[]): CheckResult {
  const metrics: CheckResult['metrics'] = { emulators: seen.length }
  for (const one of seen) {
    metrics[`${one.id}.resolved`] = Number(one.resolved)
    metrics[`${one.id}.present`] = one.present
    metrics[`${one.id}.missing`] = one.missing
    metrics[`${one.id}.placed`] = typeof one.placed === 'boolean' ? Number(one.placed) : null
    if (typeof one.placed === 'string') metrics[`${one.id}.sandbox`] = one.placed
  }
  const result = (r: CheckResult['result'], reason: string | null): CheckResult => ({
    id: BIOS_TARGETS_CHECK,
    result: r,
    metrics,
    thresholds: {},
    reason,
    evidence: []
  })
  if (seen.length === 0) return result('skip', BIOS_TARGETS_REASON.noEmulator)
  const unresolved = seen.find((one) => !one.resolved)
  if (unresolved) return result('fail', `${BIOS_TARGETS_REASON.unresolved}:${unresolved.id}`)
  const lost = seen.find((one) => one.placed === false)
  if (lost) return result('fail', `${BIOS_TARGETS_REASON.notFound}:${lost.id}`)
  if (seen.every((one) => typeof one.placed === 'string')) {
    return result('skip', BIOS_TARGETS_REASON.cannotSandbox)
  }
  return result('pass', null)
}
