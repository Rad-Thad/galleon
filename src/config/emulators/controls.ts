/**
 * The pad controls each emulator gives the player while a game runs (M7-12),
 * as data, so the guide, the session settings that set them and the test
 * that keeps them clear of Galleon's own exit can all read one table.
 */

/** A button on the pad, by its place on a standard layout. */
export type PadButton =
  | 'a'
  | 'b'
  | 'x'
  | 'y'
  | 'l1'
  | 'r1'
  | 'l2'
  | 'r2'
  | 'l3'
  | 'r3'
  | 'select'
  | 'start'
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'home'

/** Buttons pressed together, either held for a while or just pressed. */
export interface PadCombo {
  buttons: readonly PadButton[]
  hold: boolean
}

/** What a binding does in the emulator, outside the game's own controls. */
export type PadAction = 'menu' | 'quit'

/**
 * One of an emulator's own controls: what it does, the buttons, and who sets
 * it. `session` is set by Galleon for the session (M7-02's settings), so it
 * is the same whatever the player's install says; `emulator` is the
 * emulator's own default, which Galleon leaves to it.
 */
export interface PadBinding extends PadCombo {
  action: PadAction
  setBy: 'session' | 'emulator'
  /** For a manager whose menus differ by launcher, the scripts this row covers. */
  scripts?: readonly string[]
}

/**
 * What leaves a game for Galleon: Start held (`SUSPENDED_HOLD_MS` in the
 * renderer's `gamepad.ts`), and Select with Start held, which M1-28 may turn
 * on. Both are kept clear whether or not it does, so the decision never has
 * to move an emulator's controls.
 */
export const EXIT_COMBOS: readonly PadCombo[] = [
  { buttons: ['start'], hold: true },
  { buttons: ['select', 'start'], hold: true }
]

/**
 * Whether pressing one combo presses the other too: either holds every
 * button of the other. A menu on Select with Start, or on Start alone, opens
 * on the way to the exit; an exit inside a menu combo leaves the game when
 * the menu was wanted. A hold and a press of the same buttons collide too,
 * since a hold starts as a press.
 */
export function combosCollide(one: PadCombo, other: PadCombo): boolean {
  // A control that is off presses nothing.
  if (one.buttons.length === 0 || other.buttons.length === 0) return false
  const within = (inner: PadCombo, outer: PadCombo): boolean =>
    inner.buttons.every((button) => outer.buttons.includes(button))
  return within(one, other) || within(other, one)
}

/** The exit combos `binding` collides with. */
export function exitCollisions(binding: PadCombo): readonly PadCombo[] {
  return EXIT_COMBOS.filter((exit) => combosCollide(binding, exit))
}

/**
 * RetroArch's gamepad combos by the number its config stores them as
 * (`input_menu_toggle_gamepad_combo`, `input_quit_gamepad_combo`), in the
 * order of its `INPUT_COMBO_*` list in `input/input_defines.h`. Zero is none.
 */
export const RETROARCH_COMBOS: readonly (PadCombo | null)[] = [
  null,
  { buttons: ['down', 'y', 'l1', 'r1'], hold: false },
  { buttons: ['l3', 'r3'], hold: false },
  { buttons: ['l1', 'r1', 'start', 'select'], hold: false },
  { buttons: ['start', 'select'], hold: false },
  { buttons: ['l3', 'r1'], hold: false },
  { buttons: ['l1', 'r1'], hold: false },
  { buttons: ['start'], hold: true },
  { buttons: ['select'], hold: true },
  { buttons: ['down', 'select'], hold: false },
  { buttons: ['l2', 'r2'], hold: false }
]

/** RetroArch and Flycast use the same session menu, including under EmuDeck. */
const stickMenu: PadBinding = {
  action: 'menu',
  buttons: ['l3', 'r3'],
  hold: false,
  setBy: 'session'
}

/**
 * Each emulator's controls, by descriptor id.
 *
 * RetroArch on Linux has no pad combo for its menu (`config.def.h`), which
 * leaves a player with only a pad no way into it, so the session gives it
 * both sticks pressed in: no game uses the two together, the shoulders are
 * games' own, and its combos with Start would open the menu on the way out.
 * Its quit combo stays off, so Galleon's exit is the one way out and the
 * session's saves are accounted for.
 *
 * Dolphin, DuckStation, ARMSX2 and shadPS4 bind their menu and quit hotkeys
 * to the keyboard only, and melonDS leaves every pad binding unset, so a pad
 * has neither. PPSSPP's SDL driver sends Guide as Back, which opens Pause
 * if unmapped, including with either manager's controls. As of v2.0.2 it
 * also sends the left trigger on the axis bound to Pause by default. Both
 * managers replace that default. See `CONTROLS_READ_AT` for the readings.
 *
 * Flycast opens its menu on Select, which an exit presses on its way, and
 * binds its own exit (`btn_escape`) only where a player's mapping does. A
 * session's mapping folder gives each pad Galleon knows its layout with the
 * menu on both sticks pressed in, as RetroArch's, and no exit (ADR 0019); a
 * pad Galleon knows nothing of keeps Flycast's default for that session.
 *
 * Eden's pad hotkeys hold Home with another button, or Start with Select, so
 * the session clears the ones that would fire on the way to the exit, or that
 * leave the game themselves (`EDEN_SESSION_CLEARED`), and the pad has neither.
 *
 * RetroDECK and EmuDeck run these emulators with settings of their own
 * (ADR 0020). RetroDECK's RetroArch opens its menu on both sticks pressed in
 * and quits on Start with Select, which the session turns off in RetroDECK's
 * `retroarch.cfg`. Its Xbox and PS3 menus still conflict with the exit;
 * their bindings are unresolved (#931), not covered by the RetroArch session.
 */
export const EMULATOR_CONTROLS: Readonly<Record<string, readonly PadBinding[]>> = {
  retroarch: [stickMenu, { action: 'quit', buttons: [], hold: false, setBy: 'session' }],
  dolphin: [
    { action: 'menu', buttons: [], hold: false, setBy: 'emulator' },
    { action: 'quit', buttons: [], hold: false, setBy: 'emulator' }
  ],
  duckstation: [
    { action: 'menu', buttons: [], hold: false, setBy: 'emulator' },
    { action: 'quit', buttons: [], hold: false, setBy: 'emulator' }
  ],
  ppsspp: [
    { action: 'menu', buttons: ['l2'], hold: false, setBy: 'emulator' },
    { action: 'menu', buttons: ['home'], hold: false, setBy: 'emulator' },
    { action: 'quit', buttons: [], hold: false, setBy: 'emulator' }
  ],
  melonds: [
    { action: 'menu', buttons: [], hold: false, setBy: 'emulator' },
    { action: 'quit', buttons: [], hold: false, setBy: 'emulator' }
  ],
  armsx2: [
    { action: 'menu', buttons: [], hold: false, setBy: 'emulator' },
    { action: 'quit', buttons: [], hold: false, setBy: 'emulator' }
  ],
  shadps4: [
    { action: 'menu', buttons: [], hold: false, setBy: 'emulator' },
    { action: 'quit', buttons: [], hold: false, setBy: 'emulator' }
  ],
  // The session's mapping folder moves its menu off Select (ADR 0019).
  flycast: [stickMenu, { action: 'quit', buttons: [], hold: false, setBy: 'session' }],
  // Its pause and its ways out are cleared for the session; see `EDEN_SESSION_CLEARED`.
  eden: [
    { action: 'menu', buttons: [], hold: false, setBy: 'session' },
    { action: 'quit', buttons: [], hold: false, setBy: 'session' }
  ],
  // Its RetroArch's menu is RetroDECK's own; its quit on Start with Select is
  // turned off for the session (ADR 0020).
  retrodeck: [
    { action: 'menu', buttons: ['l3', 'r3'], hold: false, setBy: 'emulator' },
    { action: 'menu', buttons: ['home'], hold: false, setBy: 'emulator' },
    { action: 'quit', buttons: [], hold: false, setBy: 'session' }
  ],
  // The menus left after the sessions in ADRs 0020–0026. RetroArch also
  // keeps EmuDeck's Select + R3 alongside the session's two-stick combo.
  emudeck: [
    { ...stickMenu, scripts: ['retroarch.sh', 'flycast.sh'] },
    {
      action: 'menu',
      buttons: ['select', 'r3'],
      hold: false,
      setBy: 'emulator',
      scripts: ['retroarch.sh', 'duckstation.sh', 'pcsx2-qt.sh', 'ppsspp.sh', 'bigpemu.sh']
    },
    {
      action: 'menu',
      buttons: ['home'],
      hold: false,
      setBy: 'emulator',
      scripts: ['rpcs3.sh', 'ppsspp.sh']
    },
    { action: 'quit', buttons: [], hold: false, setBy: 'session' }
  ]
}

/**
 * Where each entry of `EMULATOR_CONTROLS` was read: the emulator's release tag
 * and the source files that set its pad defaults, read as specification and
 * never copied, so an entry can be checked again when the emulator changes.
 */
export const CONTROLS_READ_AT: Readonly<Record<string, { tag: string; files: readonly string[] }>> =
  {
    retroarch: { tag: 'v1.22.2', files: ['input/input_defines.h', 'config.def.h'] },
    dolphin: { tag: '2609a', files: ['Source/Core/Core/HotkeyManager.cpp'] },
    duckstation: { tag: 'v0.1-12870', files: ['src/core/hotkeys.cpp'] },
    ppsspp: {
      tag: 'v2.0.2 (Flathub), v1.19.3 (Guide fallback)',
      files: [
        'Core/ControlMapper.cpp',
        'Core/KeyMapDefaults.cpp',
        'Core/KeyMap.cpp',
        'SDL/SDLJoystick.cpp',
        'UI/EmuScreen.cpp'
      ]
    },
    melonds: { tag: '1.1', files: ['src/frontend/qt_sdl/Config.cpp'] },
    armsx2: { tag: 'v6', files: ['pcsx2/SIO/Pad/Pad.cpp'] },
    shadps4: { tag: 'v.0.21.0', files: ['src/input/input_handler.cpp'] },
    flycast: {
      tag: 'v2.7',
      files: ['core/sdl/sdl_gamepad.cpp', 'core/input/mapping.cpp', 'core/input/gamepad_device.cpp']
    },
    retrodeck: {
      tag: 'components fcd0d72 (0.10.10b)',
      files: [
        'retroarch/rd_assets/rd_config/retroarch.cfg',
        'dolphin/rd_assets/rd_config/Hotkeys.ini',
        'duckstation/rd_assets/rd_config/settings.ini',
        'pcsx2/rd_assets/rd_config/PCSX2.ini',
        'ppsspp/rd_assets/rd_config/controls.ini',
        'melonds/rd_assets/rd_config/melonDS.toml'
      ]
    },
    emudeck: {
      tag: 'EmuDeck d181675, BigPEmu Linux 1.221',
      files: [
        'configs/org.libretro.RetroArch/config/retroarch/retroarch.cfg',
        'configs/org.DolphinEmu.dolphin-emu/config/dolphin-emu/Hotkeys.ini',
        'configs/duckstation/settings.ini',
        'configs/pcsx2qt/.config/PCSX2/inis/PCSX2.ini',
        'configs/eden/config/qt-config.ini',
        'configs/citron/config/qt-config.ini',
        'configs/org.yuzu_emu.yuzu/config/yuzu/qt-config.ini',
        'configs/org.ppsspp.PPSSPP/config/ppsspp/PSP/SYSTEM/controls.ini',
        'configs/com.github.Rosalie241.RMG/config/RMG/mupen64plus.cfg',
        'configs/org.scummvm.ScummVM/config/scummvm/scummvm.ini',
        'configs/org.flycast.Flycast/config/flycast/mappings/SDL_controller_neptune.cfg',
        'configs/rpcs3/input_configs/global/Default.yml',
        'configs/bigpemu/BigPEmuConfig.bigpcfg',
        'bigpemu/Strings/strings_en.txt'
      ]
    },
    eden: {
      tag: 'v0.2.1',
      files: [
        'src/qt_common/config/uisettings.cpp',
        'src/qt_common/config/qt_config.cpp',
        'src/frontend_common/config.cpp',
        'src/yuzu/hotkeys.cpp',
        'src/yuzu/main_window.cpp'
      ]
    }
  }

/**
 * Eden's pad hotkeys in its main window, by the name its settings file keeps
 * each under, with the buttons it gives them by default, in its own words:
 * Plus and Minus are Start and Select, and the face buttons are named by
 * their place on a Switch pad. The capture button's screenshot is left out,
 * since it is one button no exit holds.
 */
export const EDEN_PAD_HOTKEYS: Readonly<Record<string, string>> = {
  'Audio Mute/Unmute': 'Home+Dpad_Right',
  'Audio Volume Down': 'Home+Dpad_Down',
  'Audio Volume Up': 'Home+Dpad_Up',
  'Change Adapting Filter': 'Home+L',
  'Change Docked Mode': 'Home+X',
  'Change GPU Mode': 'Home+R',
  'Continue/Pause Emulation': 'Home+Plus',
  'Exit Eden': 'Home+Minus',
  Fullscreen: 'Home+B',
  'Load/Remove Amiibo': 'Home+A',
  'Restart Emulation': 'R+Plus+Minus',
  'Stop Emulation': 'L+Plus+Minus',
  'Toggle Framerate Limit': 'Home+Y'
}

/**
 * Eden's names for the buttons its hotkeys hold. A Switch pad's A is on the
 * right and its B at the bottom, the other way round from the standard layout
 * `PadButton` names, and the same for X and Y.
 */
const EDEN_BUTTONS: Readonly<Record<string, PadButton>> = {
  A: 'b',
  B: 'a',
  X: 'y',
  Y: 'x',
  L: 'l1',
  R: 'r1',
  ZL: 'l2',
  ZR: 'r2',
  Plus: 'start',
  Minus: 'select',
  Home: 'home',
  Dpad_Up: 'up',
  Dpad_Down: 'down',
  Dpad_Left: 'left',
  Dpad_Right: 'right'
}

/** One of Eden's hotkey sequences as a combo; Eden fires it on the press. */
export function edenCombo(sequence: string): PadCombo {
  const buttons = sequence
    .split('+')
    .filter((name) => name !== '')
    .map((name) => {
      const button = EDEN_BUTTONS[name]
      if (button === undefined) throw new Error(`Eden has no button ${name}`)
      return button
    })
  return { buttons, hold: false }
}

/** The hotkey that closes Eden, which yuzu and Citron each name for themselves. */
export const EDEN_EXIT_HOTKEY = 'Exit Eden'

/**
 * The hotkeys Eden's session clears from the pad: the ones that hold Start,
 * which an exit would press on its way (pausing, and stopping or restarting
 * with Plus and Minus), and Exit Eden, which collides with nothing but leaves
 * the game behind Galleon's back. Galleon's exit is then the pad's one way
 * out, as in every other emulator.
 */
export const EDEN_SESSION_CLEARED: readonly string[] = [
  'Continue/Pause Emulation',
  EDEN_EXIT_HOTKEY,
  'Restart Emulation',
  'Stop Emulation'
]

/**
 * What a cleared hotkey's sequence is set to: a name that is no button, which
 * Eden's parser skips, so the hotkey holds no button and never fires
 * (`ControllerShortcut::SetKey`). Not empty: Eden saves its hotkeys as it
 * closes paired with defaults in a different order (`SaveHotkeys` rebuilds
 * them sorted, `SaveShortcutValues` pairs them by place), and an empty value
 * paired with an empty default is written back as Eden's default, which would
 * then hide the player's own binding once the overlay put it back. This
 * matches no default at all, so Eden writes it back as set.
 */
export const EDEN_CLEARED_SEQUENCE = 'None'

/**
 * The key in Eden's `qt-config.ini`, under `[UI]`, that holds a main-window
 * hotkey's pad sequence: its group and name with each `/` a level and each
 * space `%20` (`Config::AdjustKey`).
 */
export function edenHotkeyKey(name: string): string {
  const adjust = (part: string): string => part.replaceAll('/', '\\').replaceAll(' ', '%20')
  return `Shortcuts\\${adjust('Main Window')}\\${adjust(name)}\\Controller_KeySeq`
}

/** The config key each of RetroArch's pad controls is set by. */
const RETROARCH_CONTROL_KEYS: Readonly<Record<PadAction, string>> = {
  menu: 'input_menu_toggle_gamepad_combo',
  quit: 'input_quit_gamepad_combo'
}

/**
 * RetroArch's settings for the bindings a session sets, keyed as its
 * `retroarch.cfg` keeps them, which has no sections.
 */
export function retroarchControlSettings(
  bindings: readonly PadBinding[]
): readonly { section: string; key: string; value: string }[] {
  return bindings
    .filter((binding) => binding.setBy === 'session')
    .map((binding) => ({
      section: '',
      key: RETROARCH_CONTROL_KEYS[binding.action],
      value: String(retroarchComboValue(binding))
    }))
}

/**
 * The number RetroArch's config stores for `combo`, or 0 for none; an error
 * for a combo it cannot be set to, since the table is what the session sets.
 */
export function retroarchComboValue(combo: PadCombo): number {
  if (combo.buttons.length === 0) return 0
  const same = (other: PadCombo | null): boolean =>
    other !== null &&
    other.hold === combo.hold &&
    other.buttons.length === combo.buttons.length &&
    other.buttons.every((button) => combo.buttons.includes(button))
  const index = RETROARCH_COMBOS.findIndex(same)
  if (index === -1) throw new Error(`RetroArch has no combo ${combo.buttons.join('+')}`)
  return index
}
