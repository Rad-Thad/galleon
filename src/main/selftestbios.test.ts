import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { biosFor } from '@config/bios'
import type { EmulatorState } from '@config/emulators'
import { retrodeck } from '@config/emulators/retrodeck/index.ts'
import type { SaveEnvironment } from '@config/emulators/savepaths'
import { BIOS_TARGETS_CHECK, biosTargetsScenario, type BiosTargetsDeps } from './selftestbios.ts'
import type { CheckResult, ScenarioContext } from './selftest.ts'
import { sandboxFolders, type SandboxPlan } from './selftestsandbox.ts'

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-bios-targets-'))
  made.push(dir)
  return dir
}

/** A disk the descriptors never need to read for these emulators. */
const env: SaveEnvironment = {
  exists: () => false,
  dirs: () => [],
  files: () => [],
  text: () => null,
  head: () => null,
  newest: () => 0
}

function emulator(id: string, bios: string | null): EmulatorState {
  return {
    id,
    name: id,
    available: true,
    install: { kind: 'appimage', ref: `/opt/${id}.AppImage` },
    configDir: null,
    dataDir: null,
    unavailableReason: null,
    paths: { home: null, roms: null, saves: null, states: null, bios }
  } as unknown as EmulatorState
}

/** A plan whose recipe points the emulator at the sandbox's own `bios`. */
function runPlan(home: string, id: string, bios?: string): SandboxPlan {
  const folders = sandboxFolders(home, id)
  return {
    kind: 'run',
    argv: [],
    env: {},
    unset: [],
    strays: [],
    cwd: folders.root,
    bios: bios ?? folders.bios,
    needsBios: false,
    folders,
    files: []
  }
}

async function run(deps: Partial<BiosTargetsDeps> & { home: string }): Promise<CheckResult> {
  const scenario = biosTargetsScenario({
    emulators: async () => [],
    plan: (state) => runPlan(deps.home, state.id),
    env,
    ...deps
  })
  const result = await scenario({} as ScenarioContext)
  assert.ok(!Array.isArray(result))
  return result
}

/** Every file below `dir`, relative, so a test can say nothing was left. */
function tree(dir: string, prefix = ''): string[] {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }
  return entries.flatMap((entry) =>
    entry.isDirectory()
      ? tree(join(dir, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name}`]
  )
}

test("each folder resolves, the owner's files are counted, and the fixture lands in the sandbox", async () => {
  const home = scratch()
  const owner = scratch()
  writeFileSync(join(owner, 'SCPH5501.BIN'), 'owner bytes')
  const before = tree(owner)

  const result = await run({ home, emulators: async () => [emulator('duckstation', owner)] })

  assert.equal(result.id, BIOS_TARGETS_CHECK)
  assert.equal(result.result, 'pass', String(result.reason))
  assert.equal(result.metrics['duckstation.resolved'], 1)
  // The PlayStation's three known files, matched by name whatever the case.
  assert.equal(result.metrics['duckstation.present'], 1)
  assert.equal(result.metrics['duckstation.missing'], 2)
  assert.equal(result.metrics['duckstation.placed'], 1)
  // Read, never written: the owner's folder is as it was, and the fixture
  // and its temporary file are gone from the sandbox.
  assert.deepEqual(tree(owner), before)
  assert.equal(readFileSync(join(owner, 'SCPH5501.BIN'), 'utf8'), 'owner bytes')
  assert.deepEqual(tree(sandboxFolders(home, 'duckstation').root), [])
  assert.ok(!JSON.stringify(result).includes(owner), 'no path of the owner is reported')
})

test('a system with no known files still has a fixture placed', async () => {
  const home = scratch()
  const result = await run({ home, emulators: async () => [emulator('armsx2', scratch())] })
  assert.equal(result.result, 'pass', String(result.reason))
  assert.equal(result.metrics['armsx2.present'], 0)
  assert.equal(result.metrics['armsx2.missing'], 0)
  assert.equal(result.metrics['armsx2.placed'], 1)
})

test('a file already in the sandbox is not written over, and counts as found', async () => {
  const home = scratch()
  const bios = sandboxFolders(home, 'duckstation').bios
  mkdirSync(bios, { recursive: true })
  writeFileSync(join(bios, 'scph5500.bin'), 'the sandbox copy')

  const result = await run({ home, emulators: async () => [emulator('duckstation', scratch())] })

  assert.equal(result.metrics['duckstation.placed'], 1)
  assert.equal(readFileSync(join(bios, 'scph5500.bin'), 'utf8'), 'the sandbox copy')
})

test('nothing installed with a BIOS folder is a skip', async () => {
  const home = scratch()
  const result = await run({
    home,
    emulators: async () => [
      emulator('dolphin', null),
      { ...emulator('duckstation', scratch()), install: null }
    ]
  })
  assert.equal(result.result, 'skip')
  assert.equal(result.reason, 'no-bios-emulator')
  assert.equal(result.metrics.emulators, 0)
})

test('an emulator that cannot be sandboxed says why, and alone it is a skip', async () => {
  const home = scratch()
  const result = await run({
    home,
    emulators: async () => [emulator('duckstation', scratch())],
    plan: () => ({ kind: 'skip', reason: 'cannot-sandbox', detail: 'appimage-portable-folder' })
  })
  assert.equal(result.result, 'skip')
  assert.equal(result.reason, 'cannot-sandbox')
  assert.equal(result.metrics['duckstation.placed'], null)
  assert.equal(result.metrics['duckstation.sandbox'], 'appimage-portable-folder')
})

test('beside one that can, an emulator that cannot be sandboxed does not fail the check', async () => {
  const home = scratch()
  const result = await run({
    home,
    emulators: async () => [emulator('duckstation', scratch()), emulator('flycast', scratch())],
    plan: (state) =>
      state.id === 'flycast'
        ? { kind: 'skip', reason: 'cannot-sandbox', detail: 'no-recipe' }
        : runPlan(home, state.id)
  })
  assert.equal(result.result, 'pass', String(result.reason))
  assert.equal(result.metrics['flycast.sandbox'], 'no-recipe')
})

test('a fixture that cannot be put in place fails, naming the emulator', async () => {
  const home = scratch()
  // The sandbox's BIOS folder sits under a file, so it can never be made.
  const blocker = join(home, 'not-a-folder')
  writeFileSync(blocker, '')
  const result = await run({
    home,
    emulators: async () => [emulator('duckstation', scratch())],
    plan: (state) => runPlan(home, state.id, join(blocker, 'bios'))
  })
  assert.equal(result.result, 'fail')
  assert.equal(result.reason, 'fixture-not-found:duckstation')
  assert.equal(result.metrics['duckstation.placed'], 0)
})

test('a BIOS folder that does not resolve to an absolute path fails', async () => {
  const home = scratch()
  const result = await run({ home, emulators: async () => [emulator('duckstation', 'bios')] })
  assert.equal(result.result, 'fail')
  assert.equal(result.reason, 'folder-unresolved:duckstation')
  assert.equal(result.metrics['duckstation.resolved'], 0)
})

test("a fixture the descriptor would put outside the sandbox's BIOS folder is never written, and fails", async () => {
  const home = scratch()
  const ownerSaves = scratch()
  // RetroDECK places a file wherever its component manifest says, here under
  // the saves tree, which the sandbox does not stand in for. So the fixture's
  // target is the owner's folder, and the check must refuse it.
  const system = retrodeck.systems.find((one) => biosFor(one)?.files.length)
  assert.ok(system)
  const name = biosFor(system)?.files[0]?.name ?? ''
  const manifest = JSON.stringify({
    component: { bios: [{ filename: name, system, paths: '$saves_path/elsewhere' }] }
  })
  const disk: SaveEnvironment = {
    ...env,
    exists: (path) => path.endsWith('component_manifest.json'),
    text: (path) => (path.endsWith('component_manifest.json') ? manifest : null)
  }
  const state = {
    ...emulator('retrodeck', scratch()),
    install: { kind: 'flatpak', ref: 'net.retrodeck.retrodeck', location: '/opt/retrodeck' },
    paths: { home: null, roms: null, saves: ownerSaves, states: null, bios: scratch() }
  } as unknown as EmulatorState

  // A sandbox that exists, so nothing but the check itself stops the write.
  mkdirSync(sandboxFolders(home, 'retrodeck').root, { recursive: true })

  const result = await run({ home, env: disk, emulators: async () => [state] })

  assert.equal(result.result, 'fail')
  assert.equal(result.reason, 'fixture-not-found:retrodeck')
  assert.equal(result.metrics['retrodeck.placed'], 0)
  assert.deepEqual(readdirSync(ownerSaves), [], "nothing is made in the owner's folder")
  assert.deepEqual(tree(sandboxFolders(home, 'retrodeck').root), [])
})
