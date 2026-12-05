import assert from 'node:assert/strict'
import { afterEach, describe, test } from 'node:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { EmulatorState, SaveContext, SavePaths } from '@config/emulators'
import { emulatorById, readLibretroConfig } from '@config/emulators'
import { fileSystemEnvironment } from './saveenv.ts'
import { sandboxedState, saveFolders, savesInSandbox } from './selftestchildsave.ts'
import { planSandbox, prepareSandbox, resolveLinks, sandboxFolders } from './selftestsandbox.ts'

/**
 * The self-test child's save sync, asked where the save of a game played in
 * the self-test's sandbox is: the sandbox's folders, the ones the emulator
 * was told to write in, and never the owner's.
 */

const scratches: string[] = []

function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), 'galleon-selftest-childsave-'))
  scratches.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of scratches.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function write(path: string, content: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

const FOLDERS = sandboxFolders('/test/home', 'emu')

function state(over: Partial<EmulatorState> = {}): EmulatorState {
  return {
    id: 'retroarch',
    name: 'RetroArch',
    dispatch: 'rommix',
    available: true,
    install: { kind: 'binary', ref: '/usr/bin/emu' },
    paths: {
      home: '/home/owner',
      roms: '/library/roms',
      saves: '/home/owner/saves',
      states: '/home/owner/states',
      bios: '/home/owner/bios'
    },
    configDir: '/home/owner/.config',
    dataDir: '/home/owner/.local/share',
    unavailableReason: null,
    ...over
  }
}

describe('sandboxedState', () => {
  test("roots the emulator's config, data, saves, states and BIOS in the sandbox", () => {
    const sandboxed = sandboxedState(state(), FOLDERS)
    assert.equal(sandboxed.configDir, FOLDERS.config)
    assert.equal(sandboxed.dataDir, FOLDERS.data)
    assert.deepEqual(sandboxed.paths, {
      home: FOLDERS.root,
      roms: '/library/roms',
      saves: FOLDERS.saves,
      states: FOLDERS.states,
      bios: FOLDERS.bios
    })
  })

  test('keeps the install and everything else the state says', () => {
    const before = state()
    const sandboxed = sandboxedState(before, FOLDERS)
    assert.deepEqual(sandboxed.install, before.install)
    assert.equal(sandboxed.id, before.id)
    assert.equal(sandboxed.available, true)
    // The state the probe made is the launcher's too, so it is left as it was.
    assert.equal(before.configDir, '/home/owner/.config')
    assert.equal(before.paths.saves, '/home/owner/saves')
  })
})

describe('savesInSandbox', () => {
  const inside = (dir: string, search?: string[]): SavePaths => ({
    saves: { dir, search, match: 'rom-stem' },
    states: null
  })

  test('holds when every folder, searched ones too, is below the sandbox root', () => {
    const paths: SavePaths = {
      saves: { dir: FOLDERS.saves, search: [join(FOLDERS.saves, 'Snes9x')], match: 'rom-stem' },
      states: { dir: FOLDERS.states, match: 'rom-stem' }
    }
    assert.equal(savesInSandbox(paths, FOLDERS), true)
    assert.deepEqual(saveFolders(paths), [
      FOLDERS.saves,
      join(FOLDERS.saves, 'Snes9x'),
      FOLDERS.states
    ])
  })

  test('fails on a folder outside it, or on one searched outside it', () => {
    assert.equal(savesInSandbox(inside('/home/owner/saves'), FOLDERS), false)
    assert.equal(savesInSandbox(inside(FOLDERS.saves, ['/home/owner/saves']), FOLDERS), false)
  })

  test('fails on the root itself and on a way out through ..', () => {
    assert.equal(savesInSandbox(inside(FOLDERS.root), FOLDERS), false)
    assert.equal(savesInSandbox(inside(join(FOLDERS.saves, '..', '..', '..', 'x')), FOLDERS), false)
    assert.equal(savesInSandbox(inside(`${FOLDERS.root}-other/saves`), FOLDERS), false)
  })

  test('holds when there is nothing to touch', () => {
    assert.equal(savesInSandbox({ saves: null, states: null }, FOLDERS), true)
  })
})

describe("RetroArch's save in the sandbox, on disk", () => {
  const retroarch = emulatorById('retroarch')
  assert.ok(retroarch)

  /** An owner with a native RetroArch whose saves go to a folder of their own. */
  function machine() {
    const root = scratch()
    const owner = join(root, 'owner')
    const cores = join(owner, 'cores')
    write(join(cores, 'snes9x_libretro.so'), '')
    write(
      join(owner, '.config', 'retroarch', 'retroarch.cfg'),
      `libretro_directory = "${cores}"\nsavefile_directory = "${join(owner, 'ra-saves')}"\n` +
        `savestate_directory = "${join(owner, 'ra-states')}"\n`
    )
    const bin = join(root, 'bin', 'retroarch')
    write(bin, '')
    const romPath = join(root, 'library', 'roms', 'snes', 'game.sfc')
    write(romPath, '')
    const home = join(root, 'test-home')
    const owned = state({
      install: { kind: 'binary', ref: bin },
      paths: {
        home: owner,
        roms: join(root, 'library', 'roms'),
        saves: join(owner, 'ra-saves'),
        states: join(owner, 'ra-states'),
        bios: null
      },
      configDir: join(owner, '.config'),
      dataDir: join(owner, '.local', 'share')
    })
    const plan = planSandbox({
      descriptor: retroarch!,
      install: owned.install!,
      system: 'snes',
      romPath,
      home,
      owner: {
        home: owner,
        configDir: owned.configDir,
        dataDir: owned.dataDir,
        env: fileSystemEnvironment()
      },
      flatpakUserDir: join(owner, '.local', 'share', 'flatpak'),
      realPath: resolveLinks
    })
    assert.equal(plan.kind, 'run')
    if (plan.kind !== 'run') throw new Error('no plan')
    return { owner, owned, plan, romPath }
  }

  /** Save sync's question, as `SaveSync.locate` puts it. */
  function located(emulator: EmulatorState, romPath: string, home: string): SavePaths {
    const context: SaveContext = {
      paths: emulator.paths,
      system: 'snes',
      romPath,
      romDir: join(romPath, '..'),
      romStem: 'game',
      home,
      configDir: emulator.configDir,
      dataDir: emulator.dataDir,
      installDir: null,
      env: fileSystemEnvironment()
    }
    return retroarch!.saves(context)
  }

  test('save sync looks in the folders the appended config tells RetroArch to write in', () => {
    const { owner, owned, plan, romPath } = machine()
    assert.equal(prepareSandbox(plan, null).kind, 'ready')
    const paths = located(sandboxedState(owned, plan.folders), romPath, owner)
    assert.equal(paths.saves?.dir, plan.folders.saves)
    assert.equal(paths.states?.dir, plan.folders.states)
    assert.equal(savesInSandbox(paths, plan.folders), true)

    // RetroArch's own answer: the sandbox's empty config, then the one the
    // launch appends, which names the folders. Neither turns any sorting on,
    // so both sides fall back to libretro's defaults for it.
    const append = plan.argv[plan.argv.indexOf('--appendconfig') + 1]
    const config = plan.argv[plan.argv.indexOf('--config') + 1]
    const env = fileSystemEnvironment()
    const main = readLibretroConfig(env, [config], owner)
    const appended = readLibretroConfig(env, [append], owner)
    assert.equal(appended.savefileDir, paths.saves?.dir)
    assert.equal(appended.savestateDir, paths.states?.dir)
    for (const flag of [
      'sortSavefilesByCore',
      'sortSavefilesByContent',
      'sortSavestatesByCore',
      'sortSavestatesByContent',
      'savefilesInContentDir',
      'savestatesInContentDir'
    ] as const) {
      assert.equal(main[flag] || appended[flag], false, flag)
    }
  })

  test("asked with the owner's state it would name the owner's folders, which the check refuses", () => {
    const { owner, owned, plan, romPath } = machine()
    assert.equal(prepareSandbox(plan, null).kind, 'ready')
    const paths = located(owned, romPath, owner)
    assert.equal(paths.saves?.dir, join(owner, 'ra-saves'))
    assert.equal(savesInSandbox(paths, plan.folders), false)
  })

  test("before the sandbox is laid out it falls through to the owner's config, which the check refuses", () => {
    const { owner, owned, plan, romPath } = machine()
    const paths = located(sandboxedState(owned, plan.folders), romPath, owner)
    assert.equal(paths.saves?.dir, join(owner, 'ra-saves'))
    assert.equal(savesInSandbox(paths, plan.folders), false)
  })

  test("nothing in saveFolders' answer names the owner's home once laid out", () => {
    const { owner, owned, plan, romPath } = machine()
    prepareSandbox(plan, null)
    for (const dir of saveFolders(located(sandboxedState(owned, plan.folders), romPath, owner))) {
      assert.ok(!dir.startsWith(`${owner}/`), dir)
    }
  })
})
