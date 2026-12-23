import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  CONTROLS_READ_AT,
  EDEN_CLEARED_SEQUENCE,
  EDEN_PAD_HOTKEYS,
  EDEN_SESSION_CLEARED,
  EMULATOR_CONTROLS,
  EXIT_COMBOS,
  RETROARCH_COMBOS,
  combosCollide,
  edenCombo,
  edenHotkeyKey,
  exitCollisions,
  retroarchComboValue
} from './controls.ts'
import { EMULATORS } from './index.ts'
import { eden } from './eden/index.ts'
import { retroarch } from './retroarch/index.ts'
import { retrodeck } from './retrodeck/index.ts'
import {
  EMUDECK_DOLPHIN_HOTKEYS,
  EMUDECK_FLYCAST_CONFIG,
  EMUDECK_LAUNCHERS,
  EMUDECK_RETROARCH_APPEND,
  emuDeckLaunchers,
  emudeck
} from './emudeck/index.ts'
import { flycastSessionMapping } from './flycast/mapping.ts'
import { FLYCAST_SESSION_MAPPINGS } from './flycast/padfiles.ts'
import { flycastSessionDefaultMapping, parseSdlControllerConfig } from './flycast/sdl.ts'
import type { SaveEnvironment } from './savepaths.ts'

test('no emulator binding collides with the exit combo', () => {
  for (const [id, bindings] of Object.entries(EMULATOR_CONTROLS)) {
    for (const binding of bindings) {
      assert.deepEqual(exitCollisions(binding), [], `${id} ${binding.action}`)
    }
  }
})

test('the bindings cover exactly the emulators Galleon offers', () => {
  assert.deepEqual(Object.keys(EMULATOR_CONTROLS).sort(), EMULATORS.map(({ id }) => id).sort())
})

test('every entry says where it was read, and every reading has an entry', () => {
  assert.deepEqual(Object.keys(CONTROLS_READ_AT).sort(), Object.keys(EMULATOR_CONTROLS).sort())
  for (const [id, { tag, files }] of Object.entries(CONTROLS_READ_AT)) {
    assert.ok(tag.length > 0, id)
    assert.ok(files.length > 0, id)
  }
})

test('each entry gives its menus and one quit, including when unbound', () => {
  for (const [id, bindings] of Object.entries(EMULATOR_CONTROLS)) {
    assert.ok(
      bindings.some(({ action }) => action === 'menu'),
      id
    )
    assert.deepEqual(
      bindings.filter(({ action }) => action === 'quit').map(({ buttons }) => buttons),
      [[]],
      id
    )
    // Only their sessions carry the table's controls (see each sessionSettings,
    // and Flycast's launchFiles).
    if (!['retroarch', 'eden', 'flycast', 'retrodeck', 'emudeck'].includes(id))
      assert.ok(
        bindings.every(({ setBy }) => setBy === 'emulator'),
        id
      )
  }
  // A pad gets no hotkey of its own in these on Linux.
  for (const id of ['dolphin', 'duckstation', 'melonds', 'armsx2', 'shadps4', 'eden']) {
    assert.ok(
      EMULATOR_CONTROLS[id].every(({ buttons }) => buttons.length === 0),
      id
    )
  }
})

test('a combo collides when either holds every button of the other', () => {
  const combo = (buttons: string[], hold = false) => ({ buttons, hold }) as never
  // Start alone opens a menu on the way to the exit.
  assert.equal(combosCollide(combo(['start']), EXIT_COMBOS[0]), true)
  // Select with Start pressed is Select with Start held, begun.
  assert.equal(combosCollide(combo(['select', 'start']), EXIT_COMBOS[1]), true)
  // A menu combo holding Start leaves the game when the menu was wanted.
  assert.equal(combosCollide(combo(['l1', 'r1', 'start', 'select']), EXIT_COMBOS[0]), true)
  assert.equal(combosCollide(combo(['select'], true), EXIT_COMBOS[1]), true)
  assert.equal(combosCollide(combo(['l3', 'r3']), EXIT_COMBOS[0]), false)
  // A control that is off presses nothing.
  assert.equal(combosCollide(combo([]), EXIT_COMBOS[0]), false)
  assert.equal(combosCollide(combo(['down', 'select']), EXIT_COMBOS[1]), false)
  assert.deepEqual(exitCollisions(combo(['start'], true)), [EXIT_COMBOS[0], EXIT_COMBOS[1]])
})

test("RetroArch's combos: the ones with Start collide, and the table's values round-trip", () => {
  const colliding = RETROARCH_COMBOS.flatMap((combo, index) =>
    combo !== null && exitCollisions(combo).length > 0 ? [index] : []
  )
  // Start with Select and the shoulders, Start with Select, Start held, Select held.
  assert.deepEqual(colliding, [3, 4, 7, 8])
  RETROARCH_COMBOS.forEach((combo, index) => {
    if (combo !== null) assert.equal(retroarchComboValue(combo), index)
  })
  assert.equal(retroarchComboValue({ buttons: [], hold: false }), 0)
  assert.equal(retroarchComboValue({ buttons: ['r3', 'l3'], hold: false }), 2)
  assert.throws(
    () => retroarchComboValue({ buttons: ['a', 'b'], hold: false }),
    /RetroArch has no combo a\+b/
  )
})

test("RetroArch's session sets its menu and quit combos from the table", () => {
  assert.deepEqual(retroarch.sessionSettings?.({ system: 'snes' }), [
    { section: '', key: 'input_menu_toggle_gamepad_combo', value: '2' },
    { section: '', key: 'input_quit_gamepad_combo', value: '0' }
  ])
  const [append] = retroarch.launchFiles?.({
    system: 'psx',
    variant: 'pcsx_rearmed',
    session: retroarch.sessionSettings?.({ system: 'psx', variant: 'pcsx_rearmed' }),
    launcherDir: '/galleon/launch'
  }) ?? [{ content: '' }]
  assert.ok(append.content.includes('input_menu_toggle_gamepad_combo = "2"\n'))
  assert.ok(append.content.includes('input_quit_gamepad_combo = "0"\n'))
})

test('PPSSPP keeps the Guide fallback when a manager replaces its left-trigger pause', () => {
  const menus = (id: string, script?: string) =>
    EMULATOR_CONTROLS[id]
      .filter(({ action, scripts }) => action === 'menu' && (!script || scripts?.includes(script)))
      .map(({ buttons }) => buttons)
  assert.deepEqual(menus('ppsspp'), [['l2'], ['home']])
  assert.ok(menus('retrodeck').some((buttons) => buttons.length === 1 && buttons[0] === 'home'))
  assert.deepEqual(menus('emudeck', 'ppsspp.sh'), [['select', 'r3'], ['home']])
})

test("RetroDECK's session turns its RetroArch's quit combo off in RetroDECK's own file", () => {
  // Start with Select, RetroDECK's own, collides with both exits.
  assert.equal(RETROARCH_COMBOS[4] !== null && exitCollisions(RETROARCH_COMBOS[4]).length, 2)
  assert.deepEqual(retrodeck.sessionSettings?.({ system: 'snes' }), [
    { section: '', key: 'input_quit_gamepad_combo', value: '0' }
  ])
  // A standalone emulator's system gets the same: it never reads the file.
  assert.deepEqual(
    retrodeck.sessionSettings?.({ system: 'gc' }),
    retrodeck.sessionSettings?.({ system: 'snes' })
  )
  assert.deepEqual(retrodeck.sessionIni?.({ system: 'snes' }), {
    base: 'config',
    path: 'retroarch/retroarch.cfg'
  })
  // The menu RetroDECK gives RetroArch is the one Galleon's own session sets.
  assert.deepEqual(
    EMULATOR_CONTROLS.retrodeck.find(({ action }) => action === 'menu')?.buttons,
    EMULATOR_CONTROLS.retroarch.find(({ action }) => action === 'menu')?.buttons
  )
})

test("EmuDeck's RetroArch launcher gets both quits off and Galleon's menu for the session", () => {
  // EmuDeck's exit, Select (its hotkey button) with Start, collides with both.
  assert.equal(exitCollisions({ buttons: ['select', 'start'], hold: false }).length, 2)
  const expected = [
    { section: '', key: 'input_menu_toggle_gamepad_combo', value: '2' },
    { section: '', key: 'input_quit_gamepad_combo', value: '0' },
    { section: '', key: 'input_exit_emulator_btn', value: 'nul' }
  ]
  // EmuDeck's default for the system, and a core chosen among several.
  assert.deepEqual(emudeck.sessionSettings?.({ system: 'snes' }), expected)
  assert.deepEqual(emudeck.sessionSettings?.({ system: 'saturn', variant: 'yabause' }), expected)
  // A standalone launcher takes none of RetroArch's settings, and a choice
  // that no longer exists takes nothing.
  assert.ok(!emudeck.sessionSettings?.({ system: 'gc' }).some(({ section }) => section === ''))
  assert.deepEqual(emudeck.sessionSettings?.({ system: 'gb', variant: 'mgba' }), [])
  assert.deepEqual(emudeck.sessionSettings?.({ system: 'snes', variant: 'gone' }), [])

  const files = (system: string, variant?: string) =>
    emudeck.launchFiles?.({
      system,
      variant,
      session: emudeck.sessionSettings?.({ system, variant }),
      launcherDir: '/galleon/launch'
    })
  // The menu is the one Galleon's own RetroArch session sets, and the
  // appended settings are never saved into EmuDeck's own file.
  assert.deepEqual(files('snes'), [
    {
      name: EMUDECK_RETROARCH_APPEND,
      content:
        'config_save_on_exit = "false"\n' +
        'input_menu_toggle_gamepad_combo = "2"\n' +
        'input_quit_gamepad_combo = "0"\n' +
        'input_exit_emulator_btn = "nul"\n'
    }
  ])
  assert.deepEqual(files('gc'), [])
  assert.deepEqual(files('gb', 'mgba'), [])
  // What is not RetroArch's, or what every launch needs, is not a session's.
  for (const setting of [
    { section: 'Core', key: 'probe', value: 'on' },
    { section: '', key: 'config_save_on_exit', value: 'true' }
  ]) {
    assert.throws(
      () =>
        emudeck.launchFiles?.({
          system: 'snes',
          session: [setting],
          launcherDir: '/galleon/launch'
        }),
      /session settings refused: not for RetroArch/
    )
  }
  // The command line names the file it was given, before the core.
  const argv = emudeck.launch({
    exec: [],
    installRef: '/e/tools/launchers',
    system: 'saturn',
    variant: 'yabause',
    romPath: '/e/roms/saturn/game.chd',
    launcherDir: '/galleon/launch'
  })
  assert.deepEqual(argv?.slice(1, 4), [
    '--appendconfig',
    `/galleon/launch/${EMUDECK_RETROARCH_APPEND}`,
    '-L'
  ])
})

test("EmuDeck's Dolphin launcher gets its pad exit and stop cleared in Dolphin's own hotkeys", () => {
  // EmuDeck's `General/Exit`, Select with Start, collides with both exits.
  assert.equal(exitCollisions({ buttons: ['select', 'start'], hold: false }).length, 2)
  const expected = [
    { section: 'Hotkeys', key: 'General/Exit', value: '' },
    { section: 'Hotkeys', key: 'General/Stop', value: '' }
  ]
  for (const system of ['gc', 'wii']) {
    assert.deepEqual(emudeck.sessionSettings?.({ system }), expected)
    assert.deepEqual(emudeck.sessionSettings?.({ system, variant: 'dolphin' }), expected)
    assert.equal(emudeck.sessionIni?.({ system }), EMUDECK_DOLPHIN_HOTKEYS)
    // Dolphin's arguments are the launcher's own: nothing of the session.
    assert.deepEqual(
      emudeck.launch({
        exec: [],
        installRef: '/e/tools/launchers',
        system,
        romPath: '/e/roms/game.rvz',
        launcherDir: '/galleon/launch',
        session: expected
      }),
      ['/e/tools/launchers/dolphin-emu.sh', '-b', '-e', '/e/roms/game.rvz']
    )
  }
  // The flatpak EmuDeck runs, below the home folder.
  assert.deepEqual(EMUDECK_DOLPHIN_HOTKEYS, {
    base: 'home',
    path: '.var/app/org.DolphinEmu.dolphin-emu/config/dolphin-emu/Hotkeys.ini'
  })
  // Every other launcher, and a choice that no longer exists, takes no file.
  assert.equal(emudeck.sessionIni?.({ system: 'snes' }), null)
  assert.equal(emudeck.sessionIni?.({ system: 'switch', variant: 'ryujinx' }), null)
  assert.equal(emudeck.sessionIni?.({ system: 'gc', variant: 'gone' }), null)
  assert.deepEqual(emudeck.sessionSettings?.({ system: 'gc', variant: 'gone' }), [])
})

test("EmuDeck's DuckStation and PCSX2 launchers get their pad exit cleared in their own files", () => {
  // EmuDeck's `PowerOff` and `ShutdownVM`, Select with Start, collide with both exits.
  assert.equal(exitCollisions({ buttons: ['select', 'start'], hold: false }).length, 2)
  assert.deepEqual(emudeck.sessionSettings?.({ system: 'psx' }), [
    { section: 'Hotkeys', key: 'PowerOff', value: '' }
  ])
  assert.deepEqual(emudeck.sessionIni?.({ system: 'psx' }), {
    base: 'data',
    path: 'duckstation/settings.ini'
  })
  assert.deepEqual(emudeck.sessionSettings?.({ system: 'ps2' }), [
    { section: 'Hotkeys', key: 'ShutdownVM', value: '' }
  ])
  assert.deepEqual(emudeck.sessionIni?.({ system: 'ps2', variant: 'pcsx2' }), {
    base: 'config',
    path: 'PCSX2/inis/PCSX2.ini'
  })
  // Their arguments are the launcher's own: nothing of the session.
  for (const [system, script] of [
    ['psx', 'duckstation.sh'],
    ['ps2', 'pcsx2-qt.sh']
  ] as const) {
    assert.deepEqual(
      emudeck.launch({
        exec: [],
        installRef: '/e/tools/launchers',
        system,
        romPath: '/e/roms/game.chd',
        launcherDir: '/galleon/launch',
        session: emudeck.sessionSettings?.({ system })
      }),
      [`/e/tools/launchers/${script}`, '-batch', '-fullscreen', '-nogui', '/e/roms/game.chd']
    )
  }
  // A standalone with no pad exit of EmuDeck's takes no file.
  assert.equal(emudeck.sessionIni?.({ system: 'nds', variant: 'melonds' }), null)
  assert.deepEqual(emudeck.sessionSettings?.({ system: 'nds', variant: 'melonds' }), [])
})

test("EmuDeck's PPSSPP launcher gets its pad exit cleared in PPSSPP's own controls", () => {
  // EmuDeck's `Exit App`, PPSSPP's SDL codes for Select with Start, collides with both exits.
  assert.equal(exitCollisions({ buttons: ['select', 'start'], hold: false }).length, 2)
  assert.deepEqual(emudeck.sessionSettings?.({ system: 'psp' }), [
    { section: 'ControlMapping', key: 'Exit App', value: '' }
  ])
  // The flatpak EmuDeck runs, below the home folder.
  assert.deepEqual(emudeck.sessionIni?.({ system: 'psp' }), {
    base: 'home',
    path: '.var/app/org.ppsspp.PPSSPP/config/ppsspp/PSP/SYSTEM/controls.ini'
  })
  // Its arguments are the launcher's own: nothing of the session.
  assert.deepEqual(
    emudeck.launch({
      exec: [],
      installRef: '/e/tools/launchers',
      system: 'psp',
      romPath: '/e/roms/psp/game.iso',
      launcherDir: '/galleon/launch',
      session: emudeck.sessionSettings?.({ system: 'psp' })
    }),
    ['/e/tools/launchers/ppsspp.sh', '-f', '-g', '/e/roms/psp/game.iso']
  )
})

test("EmuDeck's Eden, Citron and yuzu launchers get Eden's session under each one's name for its exit", () => {
  // Their exits and stops in EmuDeck's copies, Plus and Minus, collide with both exits.
  for (const sequence of ['Minus+Plus', 'L+Plus+Minus', 'R+Plus+Minus'])
    assert.equal(exitCollisions(edenCombo(sequence)).length, 2, sequence)
  const keys = (settings: readonly { key: string }[] | undefined): string[] =>
    (settings ?? []).map(({ key }) => key)
  // EmuDeck's default for the system is Eden, and takes Eden's own session.
  assert.deepEqual(
    emudeck.sessionSettings?.({ system: 'switch' }),
    eden.sessionSettings?.({ system: 'switch' })
  )
  for (const [variant, exit] of [
    ['eden', 'Exit%20Eden'],
    ['citron', 'Exit%20citron'],
    ['yuzu', 'Exit%20yuzu']
  ] as const) {
    const settings = emudeck.sessionSettings?.({ system: 'switch', variant })
    assert.deepEqual(emudeck.sessionIni?.({ system: 'switch', variant }), {
      base: 'config',
      path: `${variant}/qt-config.ini`
    })
    // The same hotkeys as Eden's session, with only the exit's name its own.
    assert.deepEqual(
      keys(settings),
      keys(eden.sessionSettings?.({ system: 'switch' })).map((key) =>
        key.replace('Exit%20Eden', exit)
      )
    )
    assert.ok(
      keys(settings).includes(`Shortcuts\\Main%20Window\\${exit}\\Controller_KeySeq`),
      variant
    )
    for (const { key, value } of settings ?? [])
      assert.equal(value, key.endsWith('\\default') ? 'false' : EDEN_CLEARED_SEQUENCE, key)
    // Their arguments are the launcher's own: nothing of the session.
    assert.deepEqual(
      emudeck.launch({
        exec: [],
        installRef: '/e/tools/launchers',
        system: 'switch',
        variant,
        romPath: '/e/roms/switch/game.nsp',
        launcherDir: '/galleon/launch',
        session: settings
      }),
      [`/e/tools/launchers/${variant}.sh`, '-f', '-g', '/e/roms/switch/game.nsp']
    )
  }
  // Ryujinx binds no pad exit of EmuDeck's, and takes no file.
  assert.deepEqual(emudeck.sessionSettings?.({ system: 'switch', variant: 'ryujinx' }), [])
})

test("EmuDeck's RMG launcher gets its pad shutdown cleared in its first pad's profile", () => {
  // EmuDeck's `Hotkey_Shutdown`, back with start, collides with both exits.
  assert.equal(exitCollisions({ buttons: ['select', 'start'], hold: false }).length, 2)
  const section = `Rosalie's Mupen GUI - Input Plugin User Profile "steamdeck"`
  assert.deepEqual(emudeck.sessionSettings?.({ system: 'n64', variant: 'rmg' }), [
    { section, key: 'Hotkey_Shutdown_InputType', value: '' },
    { section, key: 'Hotkey_Shutdown_Name', value: '' },
    { section, key: 'Hotkey_Shutdown_Data', value: '' },
    { section, key: 'Hotkey_Shutdown_ExtraData', value: '' }
  ])
  // The flatpak EmuDeck runs, below the home folder.
  assert.deepEqual(emudeck.sessionIni?.({ system: 'n64', variant: 'rmg' }), {
    base: 'home',
    path: '.var/app/com.github.Rosalie241.RMG/config/RMG/mupen64plus.cfg'
  })
  // Its arguments are the launcher's own: nothing of the session.
  assert.deepEqual(
    emudeck.launch({
      exec: [],
      installRef: '/e/tools/launchers',
      system: 'n64',
      variant: 'rmg',
      romPath: '/e/roms/n64/game.z64',
      launcherDir: '/galleon/launch',
      session: emudeck.sessionSettings?.({ system: 'n64', variant: 'rmg' })
    }),
    [
      '/e/tools/launchers/rosaliesmupengui.sh',
      '--fullscreen',
      '--nogui',
      '--quit-after-emulation',
      '/e/roms/n64/game.z64'
    ]
  )
})

test("EmuDeck's ScummVM launcher keeps its Global Main Menu off Start for the session", () => {
  // ScummVM's own default opens the menu on Start, which holding Start presses first.
  assert.equal(exitCollisions({ buttons: ['start'], hold: false }).length, 2)
  assert.deepEqual(emudeck.sessionSettings?.({ system: 'scummvm' }), [
    { section: 'keymapper', key: 'keymap_global_MENU', value: 'C+F5' }
  ])
  // The flatpak EmuDeck runs, below the home folder.
  assert.deepEqual(emudeck.sessionIni?.({ system: 'scummvm' }), {
    base: 'home',
    path: '.var/app/org.scummvm.ScummVM/config/scummvm/scummvm.ini'
  })
  // Its arguments are the launcher's own: nothing of the session.
  assert.deepEqual(
    emudeck.launch({
      exec: [],
      installRef: '/e/tools/launchers',
      system: 'scummvm',
      romPath: '/e/roms/scummvm/game',
      launcherDir: '/galleon/launch',
      session: emudeck.sessionSettings?.({ system: 'scummvm' })
    }),
    ['/e/tools/launchers/scummvm.sh', '--path=/e/roms/scummvm/game', '--auto-detect']
  )
})

test("EmuDeck's Azahar, Lime3DS, Citra and Xenia launchers take no session: a pad gets nothing of theirs", () => {
  // Their pad hotkeys are unbound, keyboard only, or off while a game runs (ADR 0026).
  for (const [system, variant, script] of [
    ['n3ds', 'azahar', 'azahar.sh'],
    ['n3ds', 'lime3ds', 'lime3ds.sh'],
    ['n3ds', 'citra', 'citra.sh'],
    ['xbox360', 'xenia', 'xenia.sh']
  ]) {
    // An unknown variant would take no session either, so each is checked to be offered.
    assert.equal(emuDeckLaunchers(system).find(({ id }) => id === variant)?.script, script, variant)
    assert.deepEqual(emudeck.sessionSettings?.({ system, variant }), [], variant)
    assert.equal(emudeck.sessionIni?.({ system, variant }), null, variant)
  }
})

test("EmuDeck's menu bindings cover the launchers that have one, including both RetroArch routes", () => {
  const menus = EMULATOR_CONTROLS.emudeck.filter(({ action }) => action === 'menu')
  const buttons = (script: string) =>
    menus.filter((menu) => menu.scripts?.includes(script)).map((menu) => menu.buttons)
  const scripts = new Set(
    Object.values(EMUDECK_LAUNCHERS)
      .flat()
      .map(({ script }) => script)
  )
  // An added launcher needs its hotkeys read even when it has no pad menu.
  const without = [
    'azahar.sh',
    'cemu.sh',
    'citra.sh',
    'citron.sh',
    'dolphin-emu.sh',
    'eden.sh',
    'lime3ds.sh',
    'melonds.sh',
    'mgba.sh',
    'rosaliesmupengui.sh',
    'ryujinx.sh',
    'scummvm.sh',
    'supermodel.sh',
    'xenia.sh',
    'yuzu.sh'
  ]
  assert.deepEqual([...scripts].filter((script) => !buttons(script).length).sort(), without)
  for (const menu of menus) {
    for (const script of menu.scripts ?? []) assert.ok(scripts.has(script), script)
  }
  assert.deepEqual(buttons('retroarch.sh'), [
    ['l3', 'r3'],
    ['select', 'r3']
  ])
  assert.deepEqual(buttons('flycast.sh'), [['l3', 'r3']])
  assert.deepEqual(buttons('rpcs3.sh'), [['home']])
  for (const script of ['duckstation.sh', 'pcsx2-qt.sh', 'bigpemu.sh']) {
    assert.deepEqual(buttons(script), [['select', 'r3']], script)
  }
})

test("EmuDeck's BigPEmu needs no quit overlay and keeps its own menu", () => {
  const choice = { system: 'atarijaguar', variant: 'bigpemu' }
  const launcher = emuDeckLaunchers(choice.system).find(({ id }) => id === choice.variant)
  assert.equal(launcher?.script, 'bigpemu.sh')
  assert.deepEqual(emudeck.sessionSettings?.(choice), [])
  assert.equal(emudeck.sessionIni?.(choice), null)
  assert.deepEqual(emudeck.launchFiles?.({ ...choice, launcherDir: '/galleon/launch' }), [])
})

/** Steam's SDL mapping for its virtual pad, with Back (Select) on button 6. */
const STEAM_PAD =
  '03000000de280000ff11000001000000,Steam Virtual Gamepad,a:b0,b:b1,back:b6,dpdown:h0.4,dpleft:h0.8,dpright:h0.2,dpup:h0.1,guide:b8,leftshoulder:b4,leftstick:b9,lefttrigger:a2,leftx:a0,lefty:a1,rightshoulder:b5,rightstick:b10,righttrigger:a5,rightx:a3,righty:a4,start:b7,x:b2,y:b3,platform:Linux,'

/** A machine holding only `files`, by absolute path. */
function filesOnly(files: Record<string, string>): SaveEnvironment {
  return {
    exists: (path) => path in files,
    dirs: () => [],
    files: (path) =>
      Object.keys(files)
        .filter((file) => file.startsWith(`${path}/`) && !file.slice(path.length + 1).includes('/'))
        .map((file) => file.slice(path.length + 1)),
    text: (path) => files[path] ?? null,
    head: () => null,
    newest: () => 0
  }
}

test("EmuDeck's Flycast launcher gets Flycast's session mapping folder, its menu off Select", () => {
  // EmuDeck's mappings, like Flycast's default, open the menu on Select,
  // which Select with Start presses first.
  assert.equal(exitCollisions({ buttons: ['select'], hold: false }).length, 1)
  // A layout of EmuDeck's in the flatpak's own folder, below the home folder.
  const own = [
    '[digital]',
    'bind0 = 0:btn_a',
    'bind1 = 6:btn_menu',
    'bind2 = 7:btn_start',
    '',
    '[emulator]',
    'mapping_name = Steam Virtual Gamepad',
    'version = 3',
    ''
  ].join('\n')
  const home = '/home/p'
  const env = filesOnly({
    [`${home}/${EMUDECK_FLYCAST_CONFIG}/mappings/SDL_Steam Virtual Gamepad.cfg`]: own
  })
  const files = (system: string, variant: string | undefined, padNames: string[] = []) =>
    emudeck.launchFiles?.({
      system,
      variant,
      session: emudeck.sessionSettings?.({ system, variant }),
      launcherDir: '/galleon/launch',
      player: { home, configDir: `${home}/.config`, env, romPath: '/e/roms/game' },
      sdlControllerConfig: STEAM_PAD,
      padNames
    })
  const [steam] = parseSdlControllerConfig(STEAM_PAD)
  const session = {
    name: 'SDL_Steam Virtual Gamepad.cfg',
    folder: FLYCAST_SESSION_MAPPINGS,
    content: flycastSessionMapping(own, { l3: 9, r3: 10 })
  }
  assert.ok(session.content?.includes('9,10:btn_menu'))
  assert.ok(!session.content?.includes('6:btn_menu'))
  for (const system of ['dreamcast', 'naomi', 'naomi2', 'atomiswave']) {
    assert.deepEqual(files(system, 'flycast-standalone'), [session], system)
  }
  // EmuDeck's default for the Dreamcast is RetroArch's core, which takes
  // RetroArch's session and no mapping folder.
  assert.ok(files('dreamcast', undefined)?.every(({ folder }) => folder === undefined))
  assert.deepEqual(files('psx', undefined), [])
  // A pad an earlier session named, with no file of EmuDeck's, gets
  // Flycast's default from Steam's mapping.
  const steamOnly = (padNames: string[]) =>
    emudeck.launchFiles?.({
      system: 'naomi2',
      launcherDir: '/galleon/launch',
      player: { home, configDir: `${home}/.config`, env: filesOnly({}), romPath: '/e/roms/g' },
      sdlControllerConfig: STEAM_PAD,
      padNames
    })
  assert.deepEqual(steamOnly(['Steam Virtual Gamepad']), [
    {
      name: 'SDL_Steam Virtual Gamepad.cfg',
      folder: FLYCAST_SESSION_MAPPINGS,
      content: flycastSessionDefaultMapping(steam)
    }
  ])
  assert.deepEqual(steamOnly([]), [])
  // The launcher passes the folder on to Flycast, before the game.
  assert.deepEqual(
    emudeck.launch({
      exec: [],
      installRef: '/e/tools/launchers',
      system: 'atomiswave',
      romPath: '/e/roms/atomiswave/game.zip',
      launcherDir: '/galleon/launch'
    }),
    [
      '/e/tools/launchers/flycast.sh',
      '-config',
      `config:Dreamcast.MappingsPath=/galleon/launch/${FLYCAST_SESSION_MAPPINGS}`,
      '/e/roms/atomiswave/game.zip'
    ]
  )
  // A launch folder Flycast would read as two folders gets none.
  assert.deepEqual(
    emudeck.launch({
      exec: [],
      installRef: '/e/tools/launchers',
      system: 'naomi',
      variant: 'flycast-standalone',
      romPath: '/e/roms/naomi/game.zip',
      launcherDir: '/galleon;launch'
    }),
    ['/e/tools/launchers/flycast.sh', '/e/roms/naomi/game.zip']
  )
  // EmuDeck's Flycast names its pads as Galleon's does, for the next launch.
  assert.deepEqual(
    emudeck.padNamesFromOutput?.(
      "SDL: Opened joystick 0 on port 0: 'Steam Virtual Gamepad' unique_id=sdl_steam"
    ),
    ['Steam Virtual Gamepad']
  )
  assert.equal(emudeck.padDefaultedFromOutput, undefined)
})

test("Eden's session clears each pad hotkey an exit would fire, and its own way out", () => {
  assert.deepEqual(edenCombo('L+Plus+Minus'), { buttons: ['l1', 'start', 'select'], hold: false })
  assert.deepEqual(edenCombo('Home+A'), { buttons: ['home', 'b'], hold: false })
  assert.deepEqual(edenCombo(''), { buttons: [], hold: false })
  assert.throws(() => edenCombo('Home+Capture'), /Eden has no button Capture/)
  const colliding = Object.entries(EDEN_PAD_HOTKEYS)
    .filter(([, sequence]) => exitCollisions(edenCombo(sequence)).length > 0)
    .map(([name]) => name)
  assert.deepEqual(colliding, ['Continue/Pause Emulation', 'Restart Emulation', 'Stop Emulation'])
  // Exit Eden collides with nothing, and is cleared all the same.
  assert.deepEqual([...EDEN_SESSION_CLEARED].sort(), [...colliding, 'Exit Eden'].sort())
  // What the session leaves on the pad holds Home, which no exit presses.
  for (const [name, sequence] of Object.entries(EDEN_PAD_HOTKEYS)) {
    if (!EDEN_SESSION_CLEARED.includes(name))
      assert.ok(edenCombo(sequence).buttons.includes('home'), name)
  }
})

test("Eden's session sets each cleared hotkey to no button, and not its default, under [UI]", () => {
  assert.equal(
    edenHotkeyKey('Continue/Pause Emulation'),
    'Shortcuts\\Main%20Window\\Continue\\Pause%20Emulation\\Controller_KeySeq'
  )
  const settings = eden.sessionSettings?.({ system: 'switch' }) ?? []
  assert.equal(settings.length, EDEN_SESSION_CLEARED.length * 2)
  for (const name of EDEN_SESSION_CLEARED) {
    const key = edenHotkeyKey(name)
    assert.deepEqual(
      settings.filter((setting) => setting.key.startsWith(key)),
      [
        { section: 'UI', key: `${key}\\default`, value: 'false' },
        { section: 'UI', key, value: EDEN_CLEARED_SEQUENCE }
      ],
      name
    )
  }
  // It holds no button, and equals no default Eden could pair it with on close.
  assert.throws(() => edenCombo(EDEN_CLEARED_SEQUENCE), /Eden has no button/)
  assert.notEqual(EDEN_CLEARED_SEQUENCE, '')
  assert.ok(!Object.values(EDEN_PAD_HOTKEYS).includes(EDEN_CLEARED_SEQUENCE))
  assert.deepEqual(eden.sessionIni?.({ system: 'switch' }), {
    base: 'config',
    path: 'eden/qt-config.ini'
  })
})
