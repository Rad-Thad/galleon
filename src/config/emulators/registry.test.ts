import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { findEmulator, loadFindRules } from '../../main/findrules.ts'
import { findMatchingFile } from '../../main/host.ts'
import { chooseLaunchFile } from '../../shared/gamefiles.ts'
import { isKnownSystem } from '../systems.ts'
import {
  EMULATORS,
  EMUDECK_LAUNCHERS,
  SAVE_CONVENTIONS,
  SYSTEM_DEFAULTS,
  defaultEmulatorFor,
  emulatorById,
  emulatorsForSystem,
  installMethods,
  isInstallableAsset,
  releaseSource,
  launchVariants,
  resolveEmulator,
  supportsSystem
} from './index.ts'
import { armsx2 } from './armsx2/index.ts'
import { dolphin } from './dolphin/index.ts'
import { duckstation } from './duckstation/index.ts'
import { eden } from './eden/index.ts'
import { emudeck, ROM_PLACEHOLDER } from './emudeck/index.ts'
import { flycast } from './flycast/index.ts'
import { melonds } from './melonds/index.ts'
import { ppsspp } from './ppsspp/index.ts'
import { retroarch } from './retroarch/index.ts'
import { retrodeck } from './retrodeck/index.ts'
import { shadps4 } from './shadps4/index.ts'
import { example } from './example/index.ts'
import type { EmulatorDescriptor, EmulatorState } from './types.ts'

/**
 * Every field of `EmulatorDescriptor`, in the order the interface declares
 * them. Descriptors list their fields in this order too, so one can be read
 * against another — and against the interface — without hunting.
 */
const FIELD_ORDER = [
  'id',
  'name',
  'dispatch',
  'install',
  'findRule',
  'homepage',
  'systems',
  'variants',
  'ownsLibrary',
  'dirs',
  'layout',
  'flatLibrary',
  'needsRomFolders',
  'saves',
  'bios',
  'biosStagingNote',
  'core',
  'setupNotes',
  'env',
  'open',
  'launch',
  'sandbox',
  'launchFiles',
  'sessionSettings',
  'sessionHeldBack',
  'sessionIni',
  'launchLog',
  'padNamesFromOutput',
  'padDefaultedFromOutput',
  'settingsEdits',
  'extras',
  'commands'
] as const

/**
 * Every descriptor there is, the example among them.
 *
 * `EMULATORS` is what RomMix offers, and the example is deliberately not in it
 * — but it is what somebody copies to add an emulator, so a rule it quietly
 * breaks is a rule the next descriptor starts out breaking too.
 */
const ALL_DESCRIPTORS: readonly EmulatorDescriptor[] = [...EMULATORS, example]

/** A state as the main-process probe would report it, for selection tests. */
function state(id: string, available: boolean): EmulatorState {
  const descriptor = emulatorById(id)
  assert.ok(descriptor, `no descriptor for ${id}`)
  return {
    id: descriptor.id,
    name: descriptor.name,
    dispatch: descriptor.dispatch,
    available,
    install: available ? { kind: 'flatpak', ref: 'test.app.Id' } : null,
    paths: { home: null, roms: '/roms', saves: null, states: null, bios: null },
    configDir: null,
    dataDir: null,
    unavailableReason: available ? null : 'not installed'
  }
}

test('every descriptor id is unique', () => {
  const ids = EMULATORS.map((emulator) => emulator.id)
  assert.equal(new Set(ids).size, ids.length)
})

test('every declared system is a real ES-DE system directory', () => {
  // Same reasoning as the platform map: a typo here would quietly make an
  // emulator look incapable of running a system it handles fine.
  for (const emulator of ALL_DESCRIPTORS) {
    const unknown = emulator.systems.filter((system) => !isKnownSystem(system))
    assert.deepEqual(unknown, [], `${emulator.id} declares unknown systems`)
  }
})

test('RetroDECK declares Switch unsupported, because it ships no Switch emulator', () => {
  // ES-DE defines a `switch` entry, but its only live command resolves to a
  // RetroDECK component that is not shipped, so a ROM sent there fails at
  // launch.
  assert.equal(supportsSystem(retrodeck, 'switch'), false)
  assert.equal(supportsSystem(retrodeck, 'snes'), true)
  assert.equal(supportsSystem(retrodeck, 'ps2'), true)
})

test('a standalone emulator supports only what it declares', () => {
  assert.equal(supportsSystem(retroarch, 'snes'), true)
  assert.equal(supportsSystem(retroarch, 'switch'), false)
  assert.equal(supportsSystem(eden, 'switch'), true)
  assert.equal(supportsSystem(eden, 'snes'), false)
})

test('emulatorsForSystem narrows to the ones that can run it', () => {
  assert.deepEqual(
    emulatorsForSystem('switch').map((emulator) => emulator.id),
    ['emudeck', 'eden']
  )
  assert.deepEqual(
    emulatorsForSystem('nes').map((emulator) => emulator.id),
    ['retrodeck', 'emudeck', 'retroarch']
  )
})

test('a system with a default lists that emulator first, then the ranking', () => {
  assert.deepEqual(
    emulatorsForSystem('psx').map((emulator) => emulator.id),
    ['retroarch', 'retrodeck', 'emudeck', 'duckstation']
  )
  assert.deepEqual(
    emulatorsForSystem('psx', ['duckstation', 'retrodeck']).map((emulator) => emulator.id),
    ['retroarch', 'duckstation', 'retrodeck', 'emudeck']
  )
})

test('the defaults are the save choices ADR 0005 records', () => {
  for (const system of ['snes', 'snesna', 'gba', 'psx']) {
    assert.equal(defaultEmulatorFor(system), 'retroarch', system)
    assert.equal(defaultEmulatorFor(system, ['retrodeck', 'emudeck']), 'retroarch', system)
  }
  const standalone = [
    ['psp', 'ppsspp'],
    ['ps2', 'armsx2'],
    ['gc', 'dolphin'],
    ['wii', 'dolphin'],
    ['dreamcast', 'flycast']
  ] as const
  for (const [system, id] of standalone) {
    assert.equal(defaultEmulatorFor(system), id, system)
    assert.equal(defaultEmulatorFor(system, ['retroarch', 'retrodeck', 'emudeck']), id, system)
  }
  for (const [system, id] of Object.entries(SYSTEM_DEFAULTS)) {
    const descriptor = emulatorById(id)
    assert.ok(descriptor && supportsSystem(descriptor, system), `${system} -> ${id}`)
  }
})

test('unknown ids resolve to null rather than throwing', () => {
  assert.equal(emulatorById('not-a-real-emulator'), null)
})

test('defaults follow registry order and do not depend on what is installed', () => {
  assert.equal(defaultEmulatorFor('nes'), 'retrodeck')
  // EmuDeck comes before Eden: it manages a whole setup, so where it covers a
  // system it already encodes how the user wants that system run.
  assert.equal(defaultEmulatorFor('switch'), 'emudeck')
  assert.equal(defaultEmulatorFor('not-a-system'), null)
})

test('with nothing chosen, the first available emulator for the system wins', () => {
  const states = [state('retrodeck', true), state('retroarch', true)]
  assert.equal(resolveEmulator(states, 'nes')?.id, 'retrodeck')
})

test('with nothing chosen, the system default wins over the ranking when installed', () => {
  const states = [state('retrodeck', true), state('duckstation', true), state('retroarch', true)]
  assert.equal(resolveEmulator(states, 'psx')?.id, 'retroarch')
  assert.equal(resolveEmulator(states, 'psx', { psx: 'duckstation' })?.id, 'duckstation')
})

test('an uninstalled system default degrades to the ranking', () => {
  const states = [state('retrodeck', false), state('duckstation', true), state('retroarch', false)]
  assert.equal(resolveEmulator(states, 'psx')?.id, 'duckstation')
})

test('an uninstalled default degrades to one that is installed', () => {
  const states = [state('retrodeck', false), state('retroarch', true)]
  assert.equal(resolveEmulator(states, 'nes')?.id, 'retroarch')
})

test('a chosen emulator beats the default', () => {
  const states = [state('retrodeck', true), state('retroarch', true)]
  assert.equal(resolveEmulator(states, 'snes', { snes: 'retroarch' })?.id, 'retroarch')
})

test('a chosen emulator that is not installed fails rather than substituting', () => {
  const states = [state('retrodeck', true), state('retroarch', false)]
  assert.equal(resolveEmulator(states, 'snes', { snes: 'retroarch' }), null)
})

test('a choice cannot route a system to an emulator that does not run it', () => {
  const states = [state('retrodeck', true), state('eden', true)]
  assert.equal(resolveEmulator(states, 'snes', { snes: 'eden' }), null)
})

test('a choice for one system does not affect another', () => {
  const states = [state('retrodeck', true), state('retroarch', true), state('eden', true)]
  const chosen = { snes: 'retroarch' }
  assert.equal(resolveEmulator(states, 'snes', chosen)?.id, 'retroarch')
  assert.equal(resolveEmulator(states, 'ps2', chosen)?.id, 'retrodeck')
  assert.equal(resolveEmulator(states, 'switch', chosen)?.id, 'eden')
})

test('no installed emulator runs the system resolves to null', () => {
  const states = [state('retrodeck', true), state('eden', false)]
  assert.equal(resolveEmulator(states, 'switch'), null)
})

test('RetroDECK is launched by system so it resolves the emulator itself', () => {
  const argv = retrodeck.launch({
    exec: ['flatpak', 'run', 'net.retrodeck.retrodeck'],
    installRef: 'net.retrodeck.retrodeck',
    system: 'snes',
    romPath: '/roms/snes/game.sfc',
    launcherDir: '/galleon/launch'
  })
  assert.deepEqual(argv, [
    'flatpak',
    'run',
    'net.retrodeck.retrodeck',
    '-s',
    'snes',
    '/roms/snes/game.sfc'
  ])
})

test('RetroArch is launched with the core mapped for the system', () => {
  const argv = retroarch.launch({
    exec: ['/usr/bin/retroarch'],
    installRef: '/usr/bin/retroarch',
    system: 'snes',
    romPath: '/roms/snes/game.sfc',
    launcherDir: '/galleon/launch'
  })
  assert.deepEqual(argv, [
    '/usr/bin/retroarch',
    '-f',
    '-L',
    'snes9x_libretro.so',
    '--appendconfig',
    '/galleon/launch/retroarch-append.cfg',
    '/roms/snes/game.sfc'
  ])
})

test("RetroArch's appended config is RomMix's own file, and never its retroarch.cfg", () => {
  const files = retroarch.launchFiles?.({ system: 'snes', launcherDir: '/galleon/launch' }) ?? []
  assert.deepEqual(
    files.map((file) => file.name),
    ['retroarch-append.cfg']
  )
  // The snapshot: a change to what every RetroArch launch appends is a change
  // to this file, made on purpose.
  assert.equal(
    files[0].content,
    readFileSync(
      join(import.meta.dirname, '../../../test/fixtures/snapshots/retroarch-append.cfg'),
      'utf8'
    )
  )
  const argv = retroarch.launch({
    exec: ['flatpak', 'run', 'org.libretro.RetroArch'],
    installRef: 'org.libretro.RetroArch',
    system: 'snes',
    romPath: '/roms/snes/game.sfc',
    launcherDir: '/galleon/launch'
  })
  assert.ok(argv)
  assert.equal(argv[argv.indexOf('--appendconfig') + 1], '/galleon/launch/retroarch-append.cfg')
  assert.ok(!argv.some((arg) => arg.endsWith('retroarch.cfg')))
})

test('no emulator but RetroArch, Flycast and EmuDeck has launch files yet', () => {
  for (const descriptor of EMULATORS) {
    if (!['retroarch', 'flycast', 'emudeck'].includes(descriptor.id))
      assert.equal(descriptor.launchFiles, undefined, descriptor.id)
  }
})

test('RetroArch offers the Android-matching cores, and launches the one chosen', () => {
  assert.deepEqual(
    retroarch.variants?.('psx').map((variant) => variant.id),
    ['swanstation', 'pcsx_rearmed', 'mednafen_psx_hw']
  )
  for (const [system, core] of [
    ['snes', 'snes9x'],
    ['gba', 'mgba'],
    ['psp', 'ppsspp'],
    ['gc', 'dolphin'],
    ['wii', 'dolphin'],
    ['dreamcast', 'flycast']
  ]) {
    assert.deepEqual(
      retroarch.variants?.(system).map((variant) => variant.id),
      [core],
      system
    )
  }
  assert.deepEqual(retroarch.variants?.('nes'), [])

  const launch = (variant?: string): string[] | null =>
    retroarch.launch({
      exec: ['/usr/bin/retroarch'],
      installRef: '/usr/bin/retroarch',
      system: 'psx',
      romPath: '/roms/psx/game.chd',
      variant,
      launcherDir: '/galleon/launch'
    })
  assert.equal(launch()?.[3], 'swanstation_libretro.so')
  assert.equal(launch('mednafen_psx_hw')?.[3], 'mednafen_psx_hw_libretro.so')
  // A recorded core that is not one of the system's is not swapped for another.
  assert.equal(launch('snes9x'), null)
})

test('every RetroArch variant is a core the buildbot publishes for Linux on aarch64', () => {
  const published = new Set(
    readFileSync(
      join(import.meta.dirname, '../../../test/fixtures/buildbot/linux-aarch64-cores.txt'),
      'utf8'
    )
      .split('\n')
      .filter(Boolean)
  )
  assert.ok(published.size > 100, 'the fixture lists the whole index')
  for (const system of retroarch.systems) {
    for (const variant of retroarch.variants?.(system) ?? []) {
      assert.ok(published.has(`${variant.id}_libretro.so`), `${system}: ${variant.id}`)
    }
  }
})

test('Eden is started fullscreen, with the ROM named by -g', () => {
  const argv = eden.launch({
    exec: ['/home/u/rommix/emulators/eden/Eden.AppImage'],
    installRef: '/home/u/rommix/emulators/eden/Eden.AppImage',
    system: 'switch',
    romPath: '/roms/switch/game.nsp',
    launcherDir: '/galleon/launch'
  })
  assert.deepEqual(argv, [
    '/home/u/rommix/emulators/eden/Eden.AppImage',
    '-f',
    '-g',
    '/roms/switch/game.nsp'
  ])
})

test('Eden declines the systems it does not run', () => {
  assert.equal(supportsSystem(eden, 'switch'), true)
  assert.equal(supportsSystem(eden, 'snes'), false)
})

test('an emulator returns null rather than argv for a system it cannot run', () => {
  const argv = retroarch.launch({
    exec: ['/usr/bin/retroarch'],
    installRef: '/usr/bin/retroarch',
    system: 'switch',
    romPath: '/roms/switch/game.nsp',
    launcherDir: '/galleon/launch'
  })
  assert.equal(argv, null)
})

/** A release source of the ordinary shape: one extension, one platform. */
const APPIMAGE = { api: 'https://example.test/releases', asset: /\.AppImage$/i }

test('the zsync manifest beside every AppImage is not offered as a download', () => {
  // Both are real asset names from Eden's release feed. A substring test would
  // offer the second, which is a few kilobytes of update metadata rather than
  // anything that runs.
  assert.equal(isInstallableAsset('Eden-Linux-v0.2.1-amd64-clang-pgo.AppImage', APPIMAGE), true)
  assert.equal(isInstallableAsset('Eden-Linux-amd64-clang-pgo.AppImage.zsync', APPIMAGE), false)
})

test("other platforms' assets are not offered either", () => {
  for (const name of [
    'Eden-Windows-v0.2.1-amd64-clang-pgo.zip',
    'Eden-macOS-v0.2.1.dmg',
    'Eden-Android-v0.2.1-standard.apk',
    'Eden-v0.2.1.torrent'
  ]) {
    assert.equal(isInstallableAsset(name, APPIMAGE), false, name)
  }
})

test('Eden declares a release source RomMix can install from', () => {
  const source = releaseSource(eden)
  assert.ok(source)
  // Not a GitHub mirror: github.com/eden-emulator/Releases answers 451.
  assert.match(source.api, /^https:\/\/git\.eden-emu\.dev\//)
  assert.ok(source.asset.test('Eden-Linux-v0.2.1-amd64-clang-pgo.AppImage'))
})

test('every AppImage route says where its builds come from', () => {
  // The point of merging the two: a route that can be recognised and not
  // fetched is a `binary` — something the user put there — and one offered as
  // an AppImage would be an Install button with nothing behind it.
  for (const emulator of ALL_DESCRIPTORS) {
    for (const spec of emulator.install) {
      if (spec.kind === 'appimage') assert.ok(spec.release.api, `${emulator.id} names no release`)
    }
  }
})

test('installable routes are exactly the ones RomMix can act on', () => {
  assert.deepEqual(
    installMethods(retrodeck).map((spec) => spec.kind),
    ['flatpak']
  )
  assert.deepEqual(
    installMethods(eden).map((spec) => spec.kind),
    ['appimage']
  )
  // EmuDeck is a directory of launchers its own installer wrote: nothing here
  // for RomMix to press.
  assert.deepEqual(installMethods(emudeck), [])
})

test('Eden declares the environment it needs to open a window at all', () => {
  // Without this Eden refuses its Wayland backend, falls back to xcb, and dies
  // on a session with no X server — which is every gamescope session.
  assert.equal(eden.env?.I_WANT_A_BROKEN_WAYLAND_UI, '1')
})

test('RetroDECK is told where its own cores are, because it does not tell itself', () => {
  // Its run_game.sh expands %CORE_RETROARCH% to a variable nothing assigns, so
  // without this every libretro game is launched as `-L /<core>.so` and dies.
  assert.equal(retrodeck.env?.ra_cores_path, '/app/retrodeck/components/retroarch/rd_extras/cores')
})

test('an emulator with nothing to declare has no environment', () => {
  assert.equal(retroarch.env, undefined)
  assert.equal(emudeck.env, undefined)
})

test('an emulator whose folders the user chose says where that choice is written', () => {
  // The point of `layout`: the main process reads these files without knowing
  // which emulator it is reading for, so a new one is a config file and
  // nothing else.
  const sources = retrodeck.layout?.sources ?? []
  assert.equal(sources.length, 1)
  assert.equal(sources[0].file.path, 'retrodeck/retrodeck.json')
  // Narrowed rather than read straight off: `section` is part of the JSON
  // shape alone, which is what makes it unwritable beside `format: 'shell'`.
  assert.equal(sources[0].format, 'json')
  assert.equal(sources[0].format === 'json' ? sources[0].section : null, 'paths')
  // Verified against RetroDECK's own default retrodeck.json.
  assert.equal(sources[0].keys.home, 'rd_home_path')
  assert.equal(sources[0].keys.roms, 'roms_path')
  assert.equal(sources[0].keys.saves, 'saves_path')
  assert.equal(sources[0].keys.states, 'states_path')
  assert.equal(sources[0].keys.bios, 'bios_path')

  const emuDeckSource = emudeck.layout?.sources[0]
  assert.equal(emuDeckSource?.file.path, 'emudeck/settings.sh')
  assert.equal(emuDeckSource?.keys.home, 'emulationPath')
  assert.equal(emuDeckSource?.extras?.tools, 'toolsPath')
})

test('every layout source can be acted on without knowing the emulator', () => {
  for (const emulator of ALL_DESCRIPTORS) {
    for (const source of emulator.layout?.sources ?? []) {
      assert.ok(source.file.path, `${emulator.id}: a source with no file`)
      assert.ok(
        source.format === 'shell' || source.format === 'json',
        `${emulator.id}: unreadable format`
      )
      // Without this the file cannot be judged usable, and a half-written or
      // superseded one would be believed.
      const names = { ...source.keys, ...source.extras }
      assert.ok(
        source.requires in names,
        `${emulator.id}: requires "${source.requires}", which it never reads`
      )
      // Defaults hang off the home the file carried, so there has to be one.
      if (source.defaults) {
        assert.ok(source.keys.home, `${emulator.id}: defaults with no home to hang them off`)
      }
    }
  }
})

test('an emulator declares either fixed folders or where its own are recorded', () => {
  // Both would be ambiguous, neither leaves the probe nothing to go on.
  for (const emulator of ALL_DESCRIPTORS) {
    const hasTemplates = Object.keys(emulator.dirs).length > 0
    const hasLayout = emulator.layout != null
    assert.ok(
      hasTemplates !== hasLayout,
      `${emulator.id} declares ${hasTemplates ? 'both' : 'neither'}`
    )
  }
})

test('a variant names a file it needs only where something resolves one', () => {
  // `requires` is checked against the install directory, and only a `scripts`
  // install has one — its ref is a folder of launchers rather than a program.
  // Declared anywhere else the file is never looked for, so the variant is
  // always offered and the claim reads as a check that is not being made.
  for (const emulator of ALL_DESCRIPTORS) {
    const needs = emulator.systems
      .flatMap((system) => emulator.variants?.(system) ?? [])
      .filter((variant) => variant.requires !== undefined)
    if (needs.length === 0) continue
    // Every route, not merely one of them: the probe takes the first install
    // that resolves, so an emulator offering a flatpak beside its launchers
    // has its variants filtered or not depending on which one was found.
    assert.ok(
      emulator.install.every((spec) => spec.kind === 'scripts'),
      `${emulator.id}: ${needs[0].id} names a file it needs, which nothing here looks for`
    )
  }
})

test('a scripts install names a directory the layout actually discovers', () => {
  for (const emulator of ALL_DESCRIPTORS) {
    for (const spec of emulator.install) {
      if (spec.kind !== 'scripts') continue
      const names = (emulator.layout?.sources ?? []).flatMap((source) => [
        ...Object.keys(source.keys),
        ...Object.keys(source.extras ?? {})
      ])
      assert.ok(
        names.includes(spec.dir.from),
        `${emulator.id}: install points at "${spec.dir.from}", which nothing discovers`
      )
    }
  }
})

test('save conventions cover the extensions emulators actually write', () => {
  assert.ok(SAVE_CONVENTIONS.saveExtensions.includes('.srm'))
  assert.ok(SAVE_CONVENTIONS.statePattern.test('game.state1'))
  assert.ok(SAVE_CONVENTIONS.statePattern.test('game.auto'))
  assert.equal(SAVE_CONVENTIONS.statePattern.test('game.srm'), false)
})

test('an emulator only declares a directory it really has', () => {
  // A path that does not exist is worse than an absent one: the pre-flight
  // check prints it as fact, and save sync reports "nothing found" for a tree
  // that was never there.
  assert.equal(eden.dirs.states, undefined)
  assert.ok(eden.dirs.saves)
  assert.ok(eden.dirs.bios)
})

// ---------------------------------------------------------------------------
// EmuDeck
// ---------------------------------------------------------------------------

test('EmuDeck runs a game through the launcher script for that system', () => {
  // The scripts forward their arguments verbatim to the emulator underneath,
  // so RomMix has to supply Dolphin's own flags rather than just a path.
  const argv = emudeck.launch({
    exec: [],
    installRef: '/home/deck/Emulation/tools/launchers',
    system: 'gc',
    romPath: '/home/deck/Emulation/roms/gc/game.rvz',
    launcherDir: '/galleon/launch'
  })
  assert.deepEqual(argv, [
    '/home/deck/Emulation/tools/launchers/dolphin-emu.sh',
    '-b',
    '-e',
    '/home/deck/Emulation/roms/gc/game.rvz'
  ])
})

test('EmuDeck passes RomMix nothing to guess for a libretro system', () => {
  const argv = emudeck.launch({
    exec: [],
    installRef: '/e/tools/launchers',
    system: 'snes',
    romPath: '/e/roms/snes/game.sfc',
    launcherDir: '/galleon/launch'
  })
  assert.deepEqual(argv, [
    '/e/tools/launchers/retroarch.sh',
    // The session's appended config (ADR 0020), which the script passes on.
    '--appendconfig',
    '/galleon/launch/retroarch-append.cfg',
    '-L',
    'snes9x_libretro.so',
    '/e/roms/snes/game.sfc'
  ])
})

test('the ROM placeholder is substituted inside an argument, not only as one', () => {
  // Xenia runs under Proton and has to be handed a Windows path; ScummVM takes
  // its path as part of a --path= argument.
  assert.deepEqual(
    emudeck.launch({
      exec: [],
      installRef: '/e/tools/launchers',
      system: 'xbox360',
      romPath: '/e/roms/xbox360/game.iso',
      launcherDir: '/galleon/launch'
    }),
    ['/e/tools/launchers/xenia.sh', 'Z:/e/roms/xbox360/game.iso']
  )
  assert.deepEqual(
    emudeck.launch({
      exec: [],
      installRef: '/e/tools/launchers',
      system: 'scummvm',
      romPath: '/e/roms/scummvm/game',
      launcherDir: '/galleon/launch'
    }),
    ['/e/tools/launchers/scummvm.sh', '--path=/e/roms/scummvm/game', '--auto-detect']
  )
})

test('EmuDeck offers a choice where it ships more than one way to run a system', () => {
  // The point of asking: three Saturn cores of differing accuracy, and four
  // Switch emulators of which only some run any given game.
  assert.ok(launchVariants(emudeck, 'saturn').length > 1)
  assert.ok(launchVariants(emudeck, 'switch').length > 1)
  // Nothing to ask about here, so nothing should be asked.
  assert.equal(launchVariants(emudeck, 'gc').length, 1)
  assert.equal(launchVariants(emudeck, 'not-a-system').length, 0)
})

test("EmuDeck offers no Xbox emulator, since xemu's menu sits on Galleon's exit (ADR 0031)", () => {
  assert.equal(supportsSystem(emudeck, 'xbox'), false)
  assert.equal(launchVariants(emudeck, 'xbox').length, 0)
  assert.equal(supportsSystem(emudeck, 'xbox360'), true)
})

test('emulators with a single way to run a system offer no choice at all', () => {
  for (const system of ['snes', 'ps2']) {
    assert.equal(launchVariants(retrodeck, system).length, 0)
  }
  // One named core is nothing to ask about either.
  assert.equal(launchVariants(retroarch, 'snes').length, 1)
  assert.equal(launchVariants(retroarch, 'ps2').length, 0)
})

test('a chosen EmuDeck variant is the one that runs', () => {
  const argv = emudeck.launch({
    exec: [],
    installRef: '/e/tools/launchers',
    system: 'switch',
    romPath: '/e/roms/switch/game.nsp',
    variant: 'ryujinx',
    launcherDir: '/galleon/launch'
  })
  assert.deepEqual(argv, [
    '/e/tools/launchers/ryujinx.sh',
    '--fullscreen',
    '/e/roms/switch/game.nsp'
  ])
})

test('a variant that no longer exists refuses rather than substituting', () => {
  // A recorded choice can outlive the entry it named. Falling back to the
  // default would start a different emulator than the one asked for, and write
  // its saves somewhere the first one will not look.
  const argv = emudeck.launch({
    exec: [],
    installRef: '/e/tools/launchers',
    system: 'switch',
    romPath: '/e/roms/switch/game.nsp',
    variant: 'an-emulator-that-was-removed',
    launcherDir: '/galleon/launch'
  })
  assert.equal(argv, null)
})

test('EmuDeck declines a system it has no launcher for', () => {
  // Rather than sending it to whichever script happens to be first.
  assert.equal(
    emudeck.launch({
      exec: [],
      installRef: '/e/tools/launchers',
      system: 'psvita',
      romPath: '/e/roms/psvita/game',
      launcherDir: '/galleon/launch'
    }),
    null
  )
})

test('every EmuDeck launcher names a real script and consumes the ROM', () => {
  for (const [system, options] of Object.entries(EMUDECK_LAUNCHERS)) {
    assert.ok(options.length > 0, `${system} has no launcher`)
    const ids = options.map((option) => option.id)
    assert.equal(new Set(ids).size, ids.length, `${system} has duplicate variant ids`)
    for (const option of options) {
      assert.match(option.script, /\.sh$/, `${system}: ${option.id} is not a script`)
      assert.ok(
        option.args.some((arg) => arg.includes(ROM_PLACEHOLDER)),
        `${system}: ${option.id} never uses the ROM path`
      )
    }
  }
})

test('a scripts install builds its launcher path from the install ref', () => {
  // `exec` is empty for a `scripts` install — there is no one program to start,
  // so the descriptor names the script and it is the whole command.
  const argv = emudeck.launch({
    exec: [],
    installRef: '/e/tools/launchers',
    system: 'psx',
    romPath: '/e/roms/psx/game.chd',
    launcherDir: '/galleon/launch'
  })
  assert.equal(argv?.[0], '/e/tools/launchers/duckstation.sh')
  assert.ok(argv?.includes('/e/roms/psx/game.chd'), 'the ROM path is never passed')
})

test('EmuDeck opens its own configurator for the Run button', () => {
  // Not ES-DE: the button is for what only EmuDeck can do, and installing the
  // emulator behind a missing launcher is the first of those. `--no-sandbox`
  // is what EmuDeck's own desktop entry passes, and without it the Electron
  // app exits at startup wherever unprivileged user namespaces are restricted.
  assert.deepEqual(
    emudeck.open?.({ exec: [], installRef: '/e/tools/launchers', home: '/home/u' }),
    ['/home/u/Applications/EmuDeck.AppImage', '--no-sandbox']
  )
})

// ---------------------------------------------------------------------------
// Shape
// ---------------------------------------------------------------------------

test('the field list matches what the interface declares', () => {
  // The order below is copied from `types.ts`, so this catches a field added
  // to the interface that nobody added here — which would let the ordering
  // test below pass while ignoring the new field entirely.
  const source = readFileSync(new URL('./types.ts', import.meta.url), 'utf8')
  const from = source.indexOf('interface EmulatorFields')
  // Stop at the interface's own closing brace, which is the first `}` in
  // column zero — otherwise this reads on into what follows and asserts
  // against a union of the two.
  const body = source.slice(from, source.indexOf('\n}\n', from))
  const declared = [...body.matchAll(/^  (?:readonly )?([a-zA-Z]+)[?]?[:(]/gm)].map((m) => m[1])

  // `dirs` and `layout` are declared on `PathSource` instead, being one choice
  // between two shapes rather than two fields — so they are checked there and
  // left out of the list the interface itself carries.
  const pathSource = source.slice(source.indexOf('export type PathSource'))
  for (const field of ['dirs', 'layout']) {
    assert.ok(pathSource.includes(`${field}:`), `PathSource no longer declares ${field}`)
  }
  assert.deepEqual(
    declared,
    FIELD_ORDER.filter((field) => field !== 'dirs' && field !== 'layout')
  )
})

test("every emulator spells out every field, in the interface's order", () => {
  // Not style for its own sake. An absent optional field makes the reader of
  // one emulator guess what the default does, and a differing order makes two
  // emulators impossible to read side by side.
  for (const emulator of ALL_DESCRIPTORS) {
    assert.deepEqual(
      Object.keys(emulator),
      [...FIELD_ORDER],
      `${emulator.id} declares its fields in the wrong order, or is missing one`
    )
  }
})

test('the example emulator is documentation, not something RomMix will run', () => {
  // It exists to be type-checked and copied. Shipping it in the registry would
  // offer the user an emulator that does not exist.
  assert.equal(
    EMULATORS.some((emulator) => emulator.id === example.id),
    false
  )
  assert.equal(emulatorById('example'), null)
})

test("shadPS4 is launched on the game directory's eboot, not on the largest file", () => {
  // What `chooseLaunchFile` nominates for a PS4 game is one of its data files:
  // the entry point is small and named, so the descriptor names it.
  const argv = shadps4.launch({
    exec: ['flatpak', 'run', 'net.shadps4.shadPS4'],
    installRef: 'net.shadps4.shadPS4',
    system: 'ps4',
    romPath: '/roms/ps4/CUSA12345/data.psarc',
    launcherDir: '/galleon/launch'
  })
  assert.deepEqual(argv, [
    'flatpak',
    'run',
    'net.shadps4.shadPS4',
    '-f',
    'true',
    '/roms/ps4/CUSA12345/eboot.bin'
  ])
})

test('shadPS4 passes an eboot and a package through as they are', () => {
  const run = (romPath: string): string[] | null =>
    shadps4.launch({
      exec: ['/usr/bin/shadps4'],
      installRef: '/usr/bin/shadps4',
      system: 'ps4',
      romPath,
      launcherDir: '/galleon/launch'
    })

  assert.deepEqual(run('/roms/ps4/CUSA12345/eboot.bin'), [
    '/usr/bin/shadps4',
    '-f',
    'true',
    '/roms/ps4/CUSA12345/eboot.bin'
  ])
  // A package is shadPS4's to install; rewriting it to an eboot that does not
  // exist yet would turn "install this" into "file not found".
  assert.deepEqual(run('/roms/ps4/game.pkg'), [
    '/usr/bin/shadps4',
    '-f',
    'true',
    '/roms/ps4/game.pkg'
  ])
})

test('shadPS4 runs the PlayStation 4 and nothing else', () => {
  assert.equal(supportsSystem(shadps4, 'ps4'), true)
  assert.equal(supportsSystem(shadps4, 'ps3'), false)
  // The only emulator in the registry that covers it, so it is the default.
  assert.equal(defaultEmulatorFor('ps4'), 'shadps4')
})

test("a project publishing every platform as a zip offers only this one's", () => {
  // shadPS4's real asset names. No suffix separates them, which is what
  // `assetIncludes` is for.
  const source = {
    api: 'https://api.github.com/repos/shadps4-emu/shadPS4/releases',
    asset: /^shadps4-linux-.*\.zip$/i
  }
  assert.equal(isInstallableAsset('shadps4-linux-sdl-0.18.0.zip', source), true)
  assert.equal(isInstallableAsset('shadps4-macos-sdl-0.18.0.zip', source), false)
  assert.equal(isInstallableAsset('shadps4-win64-sdl-0.18.0.zip', source), false)
})

test('nothing under src/config imports a node builtin', () => {
  /**
   * The rule CONTRIBUTING states twice, held where `npm test` can see it.
   *
   * The registry is loaded by the renderer as well as by the main process, so a
   * `node:` import here is a bundle that fails — and anything that has to look at
   * the machine is meant to ask through the `SaveEnvironment` handed to `saves()`
   * instead. It holds today; this is what fails the moment it stops.
   */
  const root = join(import.meta.dirname, '..')
  const offenders: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(path)
      } else if (entry.name.endsWith('.ts') && !entry.name.includes('.test.')) {
        // The specifier, not the word: `node:` appears in prose in these files.
        if (/from\s+['"]node:|require\(['"]node:/.test(readFileSync(path, 'utf8'))) {
          offenders.push(relative(root, path))
        }
      }
    }
  }
  walk(root)
  assert.deepEqual(offenders, [])
})

test('DuckStation is found as the catalog AppImage first, then on Flathub', async () => {
  assert.deepEqual(
    duckstation.install.map((spec) => spec.kind),
    ['appimage', 'flatpak', 'binary']
  )
  const flatpak = duckstation.install.find((spec) => spec.kind === 'flatpak')
  assert.equal(flatpak?.kind === 'flatpak' && flatpak.appId, 'org.duckstation.DuckStation')

  // The file armadaOS's catalog leaves in ~/Applications, found the way every
  // AppImage is looked for.
  const appimage = duckstation.install.find((spec) => spec.kind === 'appimage')
  assert.ok(appimage?.kind === 'appimage')
  const dir = mkdtempSync(join(tmpdir(), 'duckstation-'))
  writeFileSync(join(dir, 'notes.txt'), '')
  assert.equal(await findMatchingFile(dir, appimage.patterns), null)
  writeFileSync(join(dir, 'DuckStation-arm64.AppImage'), '')
  assert.equal(
    await findMatchingFile(dir, appimage.patterns),
    join(dir, 'DuckStation-arm64.AppImage')
  )
})

test("ES-DE's find rules resolve DuckStation from the catalog's AppImage in a fake home", async () => {
  const { rules, unreadable } = await loadFindRules(
    join(import.meta.dirname, '..', '..', '..', 'packaging', 'es-de', 'linuxarm'),
    join(tmpdir(), 'galleon-no-custom-systems')
  )
  assert.deepEqual(unreadable, [])
  const home = mkdtempSync(join(tmpdir(), 'duckstation-home-'))
  // An empty PATH, so a duckstation the test machine happens to have is not what is found.
  const ctx = { home, pathVariable: '' }
  assert.equal(await findEmulator(rules, 'DUCKSTATION', ctx), null)

  mkdirSync(join(home, 'Applications'))
  writeFileSync(join(home, 'Applications', 'DuckStation-arm64.AppImage'), '')
  assert.deepEqual(await findEmulator(rules, 'DUCKSTATION', ctx), {
    emulator: 'DUCKSTATION',
    source: 'bundled',
    type: 'staticpath',
    entry: '~/Applications/DuckStation*.AppImage',
    path: join(home, 'Applications', 'DuckStation-arm64.AppImage')
  })
})

test('DuckStation downloads only its Linux AppImages', () => {
  const source = releaseSource(duckstation)
  assert.ok(source)
  assert.equal(isInstallableAsset('DuckStation-arm64.AppImage', source), true)
  assert.equal(isInstallableAsset('DuckStation-x64.AppImage', source), true)
  for (const name of ['duckstation-windows-x64-release.zip', 'duckstation-mac-release.zip']) {
    assert.equal(isInstallableAsset(name, source), false, name)
  }
})

test('DuckStation runs PlayStation games only', () => {
  assert.equal(supportsSystem(duckstation, 'psx'), true)
  assert.equal(supportsSystem(duckstation, 'ps2'), false)
})

test('DuckStation boots a .chd or an .m3u fullscreen, exits with the game, and ends options first', () => {
  const exec = ['/home/u/Applications/DuckStation-arm64.AppImage']
  for (const romPath of ['/roms/psx/Game (USA).chd', '/roms/psx/-Game (USA).m3u']) {
    assert.deepEqual(
      duckstation.launch({
        exec,
        installRef: exec[0],
        system: 'psx',
        romPath,
        launcherDir: '/galleon/launch'
      }),
      [...exec, '-batch', '-fullscreen', '-nogui', '--', romPath]
    )
  }
  const flatpak = ['flatpak', 'run', 'org.duckstation.DuckStation']
  assert.deepEqual(
    duckstation.launch({
      exec: flatpak,
      installRef: 'org.duckstation.DuckStation',
      system: 'psx',
      romPath: '/roms/psx/Game.chd',
      launcherDir: '/galleon/launch'
    }),
    [...flatpak, '-batch', '-fullscreen', '-nogui', '--', '/roms/psx/Game.chd']
  )
})

test("DuckStation's BIOS and memory cards are its own XDG folders", () => {
  assert.deepEqual(duckstation.dirs.bios, { base: 'data', path: 'duckstation/bios' })
  assert.deepEqual(duckstation.dirs.saves, { base: 'data', path: 'duckstation/memcards' })
  assert.equal(duckstation.dirs.states, undefined)
})

test('ARMSX2 is found as the catalog AppImage first, then on PATH', async () => {
  assert.deepEqual(
    armsx2.install.map((spec) => spec.kind),
    ['appimage', 'binary']
  )
  const appimage = armsx2.install.find((spec) => spec.kind === 'appimage')
  assert.ok(appimage?.kind === 'appimage')
  const dir = mkdtempSync(join(tmpdir(), 'armsx2-'))
  writeFileSync(join(dir, 'notes.txt'), '')
  assert.equal(await findMatchingFile(dir, appimage.patterns), null)
  writeFileSync(join(dir, 'ARMSX2.AppImage'), '')
  assert.equal(await findMatchingFile(dir, appimage.patterns), join(dir, 'ARMSX2.AppImage'))
})

test("ES-DE's find rules resolve ARMSX2 from the catalog's AppImage in a fake home", async () => {
  const { rules, unreadable } = await loadFindRules(
    join(import.meta.dirname, '..', '..', '..', 'packaging', 'es-de', 'linuxarm'),
    join(tmpdir(), 'galleon-no-custom-systems')
  )
  assert.deepEqual(unreadable, [])
  const home = mkdtempSync(join(tmpdir(), 'armsx2-home-'))
  // An empty PATH, so an armsx2 the test machine happens to have is not what is found.
  const ctx = { home, pathVariable: '' }
  assert.equal(await findEmulator(rules, 'ARMSX2', ctx), null)

  mkdirSync(join(home, 'Applications'))
  writeFileSync(join(home, 'Applications', 'ARMSX2.AppImage'), '')
  assert.deepEqual(await findEmulator(rules, 'ARMSX2', ctx), {
    emulator: 'ARMSX2',
    source: 'bundled',
    type: 'staticpath',
    entry: '~/Applications/ARMSX2*.AppImage',
    path: join(home, 'Applications', 'ARMSX2.AppImage')
  })
})

test('ARMSX2 downloads only its Linux AppImages', () => {
  const source = releaseSource(armsx2)
  assert.ok(source)
  assert.equal(isInstallableAsset('ARMSX2-v2.0-Linux-arm64-4K-pages.AppImage', source), true)
  for (const name of [
    'ARMSX2-v2.0-Linux-arm64-4K-pages.AppImage.zsync',
    'ARMSX2-v2.0-android.apk',
    'ARMSX2-v2.0-macos.zip'
  ]) {
    assert.equal(isInstallableAsset(name, source), false, name)
  }
})

test('ARMSX2 runs PlayStation 2 games only', () => {
  assert.equal(supportsSystem(armsx2, 'ps2'), true)
  assert.equal(supportsSystem(armsx2, 'psx'), false)
})

test('ARMSX2 boots an .iso or a .chd fullscreen, exits with the game, and ends options first', () => {
  const exec = ['/home/u/Applications/ARMSX2.AppImage']
  for (const romPath of ['/roms/ps2/Game (USA).iso', '/roms/ps2/-Game (USA).chd']) {
    assert.deepEqual(
      armsx2.launch({
        exec,
        installRef: exec[0],
        system: 'ps2',
        romPath,
        launcherDir: '/galleon/launch'
      }),
      [...exec, '-batch', '-fullscreen', '-nogui', '--', romPath]
    )
  }
})

test('ARMSX2 boots a cue/bin pair from its .bin', () => {
  const exec = ['/home/u/Applications/ARMSX2.AppImage']
  const launched = (romPath: string): string | undefined =>
    armsx2
      .launch({ exec, installRef: exec[0], system: 'ps2', romPath, launcherDir: '/galleon/launch' })
      ?.at(-1)
  assert.equal(launched('/roms/ps2/Game (USA).cue'), '/roms/ps2/Game (USA).bin')
  assert.equal(launched('/roms/ps2/GAME.CUE'), '/roms/ps2/GAME.BIN')
  assert.equal(launched('/roms/ps2/Game (USA).bin'), '/roms/ps2/Game (USA).bin')
  // Only the extension: a folder named like a descriptor is left alone.
  assert.equal(launched('/roms/ps2/Game.cue.d/Game.iso'), '/roms/ps2/Game.cue.d/Game.iso')
})

test("ARMSX2's BIOS and memory cards are its own config folders", () => {
  assert.deepEqual(armsx2.dirs.bios, { base: 'config', path: 'ARMSX2/bios' })
  assert.deepEqual(armsx2.dirs.saves, { base: 'config', path: 'ARMSX2/memcards' })
  assert.equal(armsx2.dirs.states, undefined)
})

test('Dolphin is found as the catalog flatpak first, then on PATH', () => {
  assert.deepEqual(
    dolphin.install.map((spec) => spec.kind),
    ['flatpak', 'binary']
  )
  assert.deepEqual(dolphin.install[0], { kind: 'flatpak', appId: 'org.DolphinEmu.dolphin-emu' })
  assert.equal(dolphin.findRule, 'DOLPHIN')
})

test('Dolphin runs GameCube and Wii games only', () => {
  assert.equal(supportsSystem(dolphin, 'gc'), true)
  assert.equal(supportsSystem(dolphin, 'wii'), true)
  assert.equal(supportsSystem(dolphin, 'ps2'), false)
})

test('Dolphin boots an .iso, an .rvz or a two-disc .m3u fullscreen without its main window', () => {
  const exec = ['flatpak', 'run', 'org.DolphinEmu.dolphin-emu']
  for (const [system, romPath] of [
    ['gc', '/roms/gc/Game (USA).iso'],
    ['wii', '/roms/wii/-Game (USA).rvz'],
    ['gc', '/roms/gc/Game (USA)/Game (USA).m3u']
  ]) {
    assert.deepEqual(
      dolphin.launch({
        exec,
        installRef: 'org.DolphinEmu.dolphin-emu',
        system,
        romPath,
        launcherDir: '/galleon/launch'
      }),
      [...exec, '-b', '-C', 'Dolphin.Display.Fullscreen=True', '-e', romPath]
    )
  }
})

test("Dolphin's memory cards are its own data folder, and it keeps no state or BIOS folder", () => {
  assert.deepEqual(dolphin.dirs.saves, { base: 'data', path: 'dolphin-emu/GC' })
  assert.equal(dolphin.dirs.states, undefined)
  assert.equal(dolphin.dirs.bios, undefined)
})

test('PPSSPP is found as the catalog flatpak first, then on PATH', () => {
  assert.deepEqual(
    ppsspp.install.map((spec) => spec.kind),
    ['flatpak', 'binary']
  )
  assert.deepEqual(ppsspp.install[0], { kind: 'flatpak', appId: 'org.ppsspp.PPSSPP' })
  assert.equal(ppsspp.findRule, 'PPSSPP')
})

test("PPSSPP's DLC goes on the memory stick its saves are on, under PSP/GAME", () => {
  assert.deepEqual(ppsspp.extras, {
    extensions: ['.edat'],
    dir: { base: 'config', path: 'ppsspp/PSP/GAME' },
    folder: 'psp-title-id'
  })
  // One memory stick: the same base, and the same PSP folder as SAVEDATA.
  assert.equal(ppsspp.dirs.saves?.base, ppsspp.extras?.dir.base)
  assert.equal(
    ppsspp.dirs.saves?.path.replace(/\/SAVEDATA$/, ''),
    ppsspp.extras?.dir.path.replace(/\/GAME$/, '')
  )
})

test('PPSSPP runs PSP games only', () => {
  assert.equal(supportsSystem(ppsspp, 'psp'), true)
  assert.equal(supportsSystem(ppsspp, 'psx'), false)
})

test('PPSSPP boots an .iso or a .cso fullscreen, and its pause menu exits', () => {
  const exec = ['flatpak', 'run', 'org.ppsspp.PPSSPP']
  for (const romPath of ['/roms/psp/Game (USA).iso', '/roms/psp/Game (USA).cso']) {
    assert.deepEqual(
      ppsspp.launch({
        exec,
        installRef: 'org.ppsspp.PPSSPP',
        system: 'psp',
        romPath,
        launcherDir: '/galleon/launch'
      }),
      [...exec, '--fullscreen', '--pause-menu-exit', romPath]
    )
  }
})

test('PPSSPP is handed the image inside a PSP game kept in a folder of its own', () => {
  const exec = ['flatpak', 'run', 'org.ppsspp.PPSSPP']
  const folder = '/roms/psp/Game (USA)'
  for (const [files, inner] of [
    [
      [
        { name: 'Game (USA).cso', sizeBytes: 900_000_000 },
        { name: 'cover.jpg', sizeBytes: 200_000 },
        { name: 'readme.txt', sizeBytes: 1_000 }
      ],
      'Game (USA).cso'
    ],
    [
      [
        { name: 'EBOOT.PBP', sizeBytes: 4_000_000 },
        { name: 'ICON0.PNG', sizeBytes: 20_000 }
      ],
      'EBOOT.PBP'
    ]
  ] as const) {
    const chosen = chooseLaunchFile(files, 'psp')
    assert.equal(chosen, inner)
    const romPath = `${folder}/${chosen}`
    assert.deepEqual(
      ppsspp
        .launch({
          exec,
          installRef: 'org.ppsspp.PPSSPP',
          system: 'psp',
          romPath,
          launcherDir: '/galleon/launch'
        })
        ?.at(-1),
      romPath
    )
  }
})

test("PPSSPP's saves are its own config folder, and it keeps no state or BIOS folder", () => {
  assert.deepEqual(ppsspp.dirs.saves, { base: 'config', path: 'ppsspp/PSP/SAVEDATA' })
  assert.equal(ppsspp.dirs.states, undefined)
  assert.equal(ppsspp.dirs.bios, undefined)
})

test('Flycast is found as the catalog flatpak first, then on PATH', () => {
  assert.deepEqual(
    flycast.install.map((spec) => spec.kind),
    ['flatpak', 'binary']
  )
  assert.deepEqual(flycast.install[0], { kind: 'flatpak', appId: 'org.flycast.Flycast' })
  assert.equal(flycast.findRule, 'FLYCAST')
})

test('Flycast runs Dreamcast games only', () => {
  assert.equal(supportsSystem(flycast, 'dreamcast'), true)
  assert.equal(supportsSystem(flycast, 'naomi'), false)
})

test('Flycast is handed a .chd, a .cdi or a .gdi alone, and nothing that would outlive the game', () => {
  const exec = ['flatpak', 'run', 'org.flycast.Flycast']
  for (const romPath of [
    '/roms/dreamcast/Game (USA).chd',
    '/roms/dreamcast/Game (USA).cdi',
    '/roms/dreamcast/Game (USA)/Game (USA).gdi'
  ]) {
    assert.deepEqual(
      flycast.launch({
        exec,
        installRef: 'org.flycast.Flycast',
        system: 'dreamcast',
        romPath,
        launcherDir: '/galleon/launch'
      }),
      // A mapping folder named this way is never written to `emu.cfg`.
      [...exec, '-config', 'config:Dreamcast.MappingsPath=/galleon/launch/mappings', romPath]
    )
  }
})

test("Flycast's VMUs and BIOS are its own data folder, and it keeps no state folder", () => {
  assert.deepEqual(flycast.dirs.saves, { base: 'data', path: 'flycast' })
  assert.deepEqual(flycast.dirs.bios, { base: 'data', path: 'flycast' })
  assert.equal(flycast.dirs.states, undefined)
})

test('melonDS is found as the catalog AppImage first, then on PATH', async () => {
  assert.deepEqual(
    melonds.install.map((spec) => spec.kind),
    ['appimage', 'binary']
  )
  const appimage = melonds.install.find((spec) => spec.kind === 'appimage')
  assert.ok(appimage?.kind === 'appimage')
  const dir = mkdtempSync(join(tmpdir(), 'melonds-'))
  writeFileSync(join(dir, 'notes.txt'), '')
  assert.equal(await findMatchingFile(dir, appimage.patterns), null)
  writeFileSync(join(dir, 'melonDS.AppImage'), '')
  assert.equal(await findMatchingFile(dir, appimage.patterns), join(dir, 'melonDS.AppImage'))
})

test("ES-DE's find rules resolve melonDS from the catalog's AppImage in a fake home", async () => {
  const { rules, unreadable } = await loadFindRules(
    join(import.meta.dirname, '..', '..', '..', 'packaging', 'es-de', 'linuxarm'),
    join(tmpdir(), 'galleon-no-custom-systems')
  )
  assert.deepEqual(unreadable, [])
  const home = mkdtempSync(join(tmpdir(), 'melonds-home-'))
  // An empty PATH, so a melonDS the test machine happens to have is not what is found.
  const ctx = { home, pathVariable: '' }
  assert.equal(await findEmulator(rules, 'MELONDS', ctx), null)

  mkdirSync(join(home, 'Applications'))
  writeFileSync(join(home, 'Applications', 'melonDS.AppImage'), '')
  assert.deepEqual(await findEmulator(rules, 'MELONDS', ctx), {
    emulator: 'MELONDS',
    source: 'bundled',
    type: 'staticpath',
    entry: '~/Applications/melonDS*.AppImage',
    path: join(home, 'Applications', 'melonDS.AppImage')
  })
})

test("melonDS downloads only the catalog fork's AppImages", () => {
  const source = releaseSource(melonds)
  assert.ok(source)
  assert.match(source.api, /\/virtudude\/melonDS\//)
  assert.equal(isInstallableAsset('melonDS-aarch64.AppImage', source), true)
  for (const name of [
    'melonDS-aarch64.AppImage.zsync',
    'melonDS-1.0-appimage-x86_64.zip',
    'melonDS-1.0-macOS-universal.zip'
  ]) {
    assert.equal(isInstallableAsset(name, source), false, name)
  }
})

test('melonDS runs Nintendo DS games only', () => {
  assert.equal(supportsSystem(melonds, 'nds'), true)
  assert.equal(supportsSystem(melonds, 'gba'), false)
})

test('melonDS boots a .nds full screen', () => {
  const exec = ['/home/u/Applications/melonDS.AppImage']
  const romPath = '/roms/nds/Game (USA).nds'
  assert.deepEqual(
    melonds.launch({
      exec,
      installRef: exec[0],
      system: 'nds',
      romPath,
      launcherDir: '/galleon/launch'
    }),
    [...exec, '-f', romPath]
  )
})

test('melonDS keeps no save, state or BIOS folder of its own', () => {
  assert.equal(melonds.dirs.saves, undefined)
  assert.equal(melonds.dirs.states, undefined)
  assert.equal(melonds.dirs.bios, undefined)
})

test('only ARMSX2, Dolphin and Flycast edit their own settings so far, each only the one key', () => {
  for (const descriptor of EMULATORS) {
    if (!['armsx2', 'dolphin', 'flycast'].includes(descriptor.id))
      assert.equal(descriptor.settingsEdits, undefined, descriptor.id)
  }
  assert.deepEqual(armsx2.settingsEdits?.({ system: 'ps2' }), [
    {
      file: 'ARMSX2/inis/PCSX2.ini',
      section: 'MemoryCards',
      key: 'Slot1_Filename',
      value: 'Shared.ps2',
      whenAbsent: 'add',
      folder: { path: 'ARMSX2/memcards/Shared.ps2', files: ['_pcsx2_superblock'] }
    }
  ])
  assert.deepEqual(flycast.settingsEdits?.({ system: 'dreamcast' }), [
    {
      file: 'flycast/emu.cfg',
      section: 'config',
      key: 'PerGameVmu',
      value: 'yes',
      whenAbsent: 'leave',
      folder: undefined
    }
  ])
  assert.deepEqual(dolphin.settingsEdits?.({ system: 'gc' }), [
    {
      file: 'dolphin-emu/Dolphin.ini',
      section: 'Core',
      key: 'SlotA',
      value: '8',
      whenAbsent: 'leave',
      folder: undefined
    }
  ])
})
