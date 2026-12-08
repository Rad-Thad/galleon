import { joinPath, shared } from '../savepaths.ts'
import { checkedSessionSettings } from '../session.ts'
import type { EmulatorDescriptor, SandboxContext, SandboxRecipe, SessionSetting } from '../types.ts'

/** Every launch's own `-C` value; see `dolphin.launch`. */
const FULLSCREEN = 'Dolphin.Display.Fullscreen=True'

/**
 * A session's settings as `-C <System>.<Section>.<Key>=<Value>`, each its own
 * argument, which Dolphin holds for that start only and never saves. A
 * setting's `section` is `<System>.<Section>`. What every launch sets is not
 * for a session to change, in any case, since Dolphin matches sections and
 * keys case-blind. A value with `=` is refused: Dolphin reads it only up to
 * the next one (`CommandLineConfigLayerLoader`).
 */
function sessionArgs(session: readonly SessionSetting[] | undefined): string[] {
  return checkedSessionSettings(session).flatMap(({ section, key, value }) => {
    const own = FULLSCREEN.toLowerCase().startsWith(`${section}.${key}=`.toLowerCase())
    if (!/^[^.]+\.[^.]+$/.test(section) || own || value.includes('=')) {
      throw new Error(`session settings refused: not for Dolphin: ${section}.${key}`)
    }
    return ['-C', `${section}.${key}=${value}`]
  })
}

/**
 * Dolphin started in its sandbox, on a user folder there.
 *
 * `-u` names the user folder Dolphin keeps everything in, and it outranks
 * every other way Dolphin picks one (a `portable.txt` beside the program,
 * `DOLPHIN_EMU_USERPATH`, the XDG roots): `UICommon::SetUserDirectory` takes
 * a given path before it looks at anything else. The folder sits where the
 * XDG layout would put it in the sandbox. Its settings file answers the
 * usage-statistics question, which Dolphin asks in a window of its own on a
 * first start even in batch mode (`DolphinQt/Main.cpp`), and turns off the
 * confirmation before a stop: Dolphin takes SIGTERM as a close of its main
 * window, and `MainWindow::RequestStop` asks "Do you want to stop the current
 * emulation?" in a modal box while `[Interface] ConfirmStop` is on, its
 * default, so a stop would wait on a window nobody answers and end killed
 * (dolphin-emu/dolphin 2787b29f8b4577981cf27f087ecfca8203d19341,
 * `Source/Core/DolphinQt/MainWindow.cpp`).
 *
 * The flatpak takes the same recipe: `-u` leaves the folders its build would
 * pick inside its own tree nothing to decide, and `planSandbox` grants the
 * sandbox to it.
 */
function sandboxRecipe(ctx: SandboxContext): SandboxRecipe | null {
  if (ctx.installKind !== 'binary' && ctx.installKind !== 'flatpak') return null
  const user = joinPath(ctx.folders.data, 'dolphin-emu')
  const settings = [
    '[Analytics]',
    'PermissionAsked = True',
    'Enabled = False',
    '[Interface]',
    'ConfirmStop = False',
    ''
  ].join('\n')
  return {
    args: ['-u', user],
    env: {},
    unset: [],
    needs: [],
    strays: [],
    bios: null,
    needsBios: false,
    files: [{ path: 'data/dolphin-emu/Config/Dolphin.ini', content: settings }]
  }
}

/** Slot A as a GCI folder; see `dolphin.settingsEdits`. */
const DOLPHIN_SLOT_A = {
  section: 'Core',
  key: 'SlotA',
  value: '8',
  whenAbsent: 'leave',
  folder: undefined
} as const

/**
 * Dolphin — the GameCube and Wii emulator, and what armadaOS's catalog
 * installs for both, from Flathub.
 *
 *  - The flatpak is tried first, as the catalog's route; a `dolphin-emu` on
 *    PATH is the user's own.
 *  - It covers **two systems** with one install.
 *  - It needs **no BIOS**: a GameCube IPL dump is optional, and Dolphin starts
 *    a game without one.
 *  - Its GameCube memory cards are **shared** by every game of a region and
 *    the Wii keeps one NAND for every title, so nothing in them can be
 *    attributed to one ROM; its states are named after the game's ID rather
 *    than the ROM. Neither is synced.
 *
 * It follows the XDG layout (`~/.local/share/dolphin-emu`), which the flatpak
 * build takes inside its own tree.
 *
 * Flags, the `-C` syntax and the fullscreen key are read from Dolphin at the
 * commit docs/research/armada_integration.md pins (e6f3ae17):
 * `UICommon/CommandLineParse.cpp` (`CreateParser` and
 * `CommandLineConfigLayerLoader`, which splits `<System>.<Section>.<Key>=<Value>`),
 * `Common/Config/Config.cpp` (`System::Main` is named `Dolphin`) and
 * `Core/Config/MainSettings.cpp` (`MAIN_FULLSCREEN` is `Display`/`Fullscreen`).
 */
export const dolphin: EmulatorDescriptor = {
  id: 'dolphin',
  name: 'Dolphin',
  dispatch: 'rommix',
  install: [
    { kind: 'flatpak', appId: 'org.DolphinEmu.dolphin-emu' },
    { kind: 'binary', names: ['dolphin-emu'] }
  ],
  findRule: 'DOLPHIN',
  homepage: 'https://dolphin-emu.org',
  systems: ['gc', 'wii'],
  variants: undefined,
  ownsLibrary: false,
  dirs: {
    // Dolphin's game list is the folders the user adds; RomMix's own folder is
    // the honest answer.
    roms: { base: 'library', path: '' },
    saves: { base: 'data', path: 'dolphin-emu/GC' }
    // No `states`: a state is named after the game's ID, which nothing here
    // can pair with a ROM. No `bios`: Dolphin needs none.
  },
  // Fixed by the XDG layout.
  layout: undefined,
  // Games are booted by path, so a multi-file game keeps its own folder.
  flatLibrary: false,
  needsRomFolders: false,
  saves: (ctx) => ({
    saves: ctx.paths.saves ? shared(ctx.paths.saves) : null,
    states: null,
    unsyncableReason: 'saves.dolphinStandalone'
  }),
  bios: undefined,
  biosStagingNote: undefined,
  core: undefined,
  setupNotes: [],
  env: undefined,
  // `exec` alone opens Dolphin's game list.
  open: undefined,
  /**
   * `-b` so Dolphin shows no main window and exits when the game stops — the
   * process ending is how RomMix knows the game is over — and fullscreen set
   * for this start only, since `-C` values are never saved, so the render
   * window does not open over RomMix's. The ROM is the value of `-e`, so a
   * name beginning with a dash is still read as the file. Dolphin reads a
   * `.m3u` itself and changes discs from it (`Core/Boot/Boot.cpp`).
   */
  launch: ({ exec, romPath, session }) => [
    ...exec,
    '-b',
    '-C',
    FULLSCREEN,
    ...sessionArgs(session),
    '-e',
    romPath
  ],
  sandbox: sandboxRecipe,
  launchFiles: undefined,
  sessionSettings: undefined,
  sessionHeldBack: undefined,
  sessionIni: undefined,
  launchLog: undefined,
  padNamesFromOutput: undefined,
  padDefaultedFromOutput: undefined,
  /**
   * Slot A a GCI folder, so a GameCube save is one file per game, the shape
   * Argosy syncs (ADR 0005). Dolphin's default already is one
   * (`MAIN_SLOT_A` in `Core/Config/MainSettings.cpp`), so only a file that
   * names another device is changed. The value is
   * `ExpansionInterface::EXIDeviceType::MemoryCardFolder`, which Dolphin
   * writes as its number (`Core/HW/EXI/EXI_Device.h`).
   */
  settingsEdits: ({ system }) =>
    system === 'gc' ? [{ file: 'dolphin-emu/Dolphin.ini', ...DOLPHIN_SLOT_A }] : [],
  extras: undefined,
  commands: undefined
}
