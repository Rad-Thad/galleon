import { joinPath, shared } from '../savepaths.ts'
import { checkedSessionSettings } from '../session.ts'
import type {
  EmulatorDescriptor,
  LaunchFile,
  LaunchFilesContext,
  SandboxContext,
  SandboxRecipe,
  SessionSetting
} from '../types.ts'
import { flycastPadDefaultedInLog, flycastPadNamesFromLog } from './mapping.ts'
import { FLYCAST_SESSION_MAPPINGS, flycastSessionMappingFiles } from './padfiles.ts'

/**
 * A session's settings as `-config <section>:<key>=<value>`, one pair of
 * arguments each, which Flycast holds as virtual values it never writes to
 * `emu.cfg` (`core/cfg/cl.cpp`). The `window` section is refused: Flycast
 * writes the window's own state back into `emu.cfg` when it closes, whatever
 * started it (see `flycast.launch`). A `,` would end the setting and start
 * another, and a `'` opens a quote that drops what was read before it
 * (`parseConfigOption`), so neither is given.
 */
function sessionArgs(session: readonly SessionSetting[] | undefined): string[] {
  return checkedSessionSettings(session).flatMap(({ section, key, value }) => {
    const quoting = [section, key, value].some((part) => /[,']/.test(part))
    if (section === '' || section.toLowerCase() === 'window' || quoting) {
      throw new Error(`session settings refused: not for Flycast: ${section}:${key}`)
    }
    return ['-config', `${section}:${key}=${value}`]
  })
}

/**
 * The session's mapping folder as `-config config:Dreamcast.MappingsPath=`,
 * which Flycast searches for a pad's mapping before its own `mappings/` and
 * saves a changed mapping into (ADR 0019, point 3). A path Flycast would read
 * as more than one folder (a `;`, or a leading `"`) or that `sessionArgs`
 * would refuse is left out, and Flycast's own mappings apply for the session,
 * as for a pad Galleon has no file for.
 */
function mappingsArgs(launcherDir: string): string[] {
  const folder = joinPath(launcherDir, FLYCAST_SESSION_MAPPINGS)
  if (/[,';]/.test(folder) || folder.startsWith('"')) return []
  return ['-config', `config:Dreamcast.MappingsPath=${folder}`]
}

/**
 * The session's mapping folder (see `flycastSessionMappingFiles`), built from
 * the player's own files in Flycast's config folder and Steam's SDL mapping,
 * for those pads and for the ones earlier sessions' output named.
 */
function sessionFiles(ctx: LaunchFilesContext): readonly LaunchFile[] {
  const { player } = ctx
  return flycastSessionMappingFiles({
    player:
      player?.configDir == null
        ? undefined
        : { configDir: joinPath(player.configDir, 'flycast'), env: player.env },
    padNames: ctx.padNames ?? [],
    sdlControllerConfig: ctx.sdlControllerConfig
  })
}

/**
 * Flycast started in its sandbox.
 *
 * On Linux Flycast saves `emu.cfg`, VMUs, flash and states in `flycast`
 * under `XDG_CONFIG_HOME` and `XDG_DATA_HOME`, which the sandbox points
 * inside itself (`find_user_config_dir` and `find_user_data_dir` in
 * `core/linux-dist/main.cpp`). It also reads from folders beyond them:
 *
 *  - `emu.cfg` is read from the first config folder that has one, and the
 *    system ones (`/etc/flycast`, `/etc/xdg/flycast` or `XDG_CONFIG_DIRS`)
 *    come after the user's, so the sandbox writes its own, which then
 *    outranks any whose save or VMU paths lead out of the sandbox
 *    (`get_readonly_config_path` in `core/stdclass.cpp`). It sets the window
 *    fullscreen, which Flycast writes back only into that same file.
 *  - A VMU missing from the data folder is looked for in the data and config
 *    folders `XDG_DATA_DIRS` and `XDG_CONFIG_DIRS` name, and one found there
 *    is moved into the data folder and the original deleted (`getVmuPath` in
 *    `core/oslib/oslib.cpp`, `maple_sega_vmu` in `core/hw/maple/maple_devs.cpp`).
 *    Both are removed, so only the XDG defaults are left, which the owner
 *    cannot write to, and a session's own folders, such as flatpak's exports
 *    under `HOME`, are never searched.
 *  - `FLYCAST_BIOS_PATH` adds a BIOS folder, so it is removed too, and the
 *    sandbox's copies of the owner's files are found where Flycast looks
 *    first: its data folder.
 *
 * Without `dc_boot.bin` Flycast boots the game through its HLE BIOS, and a
 * first start opens no window before the game, since the config folder is
 * always set on Linux (`flycast_init` in `core/nullDC.cpp`).
 *
 * The flatpak takes the same recipe. Inside it `XDG_DATA_DIRS` and
 * `XDG_CONFIG_DIRS` are flatpak's own, and no folder of the owner's is
 * mounted writable (see `planSandbox`), so a VMU found anywhere outside the
 * sandbox is never deleted from it.
 */
function sandboxRecipe(ctx: SandboxContext): SandboxRecipe | null {
  if (ctx.installKind !== 'binary' && ctx.installKind !== 'flatpak') return null
  return {
    args: [],
    env: {},
    unset: ['XDG_DATA_DIRS', 'XDG_CONFIG_DIRS', 'FLYCAST_BIOS_PATH'],
    needs: [],
    strays: [],
    bios: 'data/flycast',
    needsBios: false,
    files: [{ path: 'config/flycast/emu.cfg', content: '[window]\nfullscreen = yes\n' }]
  }
}

/** One VMU per game in port A1; see `flycast.settingsEdits`. */
const FLYCAST_PER_GAME_VMU = {
  section: 'config',
  key: 'PerGameVmu',
  value: 'yes',
  whenAbsent: 'leave',
  folder: undefined
} as const

/**
 * Flycast — the Dreamcast emulator, and what armadaOS's catalog installs for
 * it, from Flathub.
 *
 *  - The flatpak is tried first, as the catalog's route; a `flycast` on PATH
 *    is the user's own.
 *  - It runs with or without a **BIOS**: `dc_boot.bin` is looked for in its
 *    data folder, and without it Flycast boots games through its own HLE
 *    BIOS. It reads and writes the flash there as `dc_nvmem.bin`, so a
 *    `dc_flash.bin` (the libretro core's name) placed beside it is kept but
 *    not read.
 *  - The VMU in port A1 is **one per game** while `PerGameVmu` is on, and
 *    Galleon keeps it on (see `flycast.settingsEdits`); the other ports'
 *    VMUs are shared by every game. Neither is synced yet, and its states stay on
 *    the device.
 *
 * It follows the XDG layout (`~/.local/share/flycast` for data,
 * `~/.config/flycast` for `emu.cfg`), which the flatpak build takes inside
 * its own tree.
 *
 * The command line is read from Flycast at the commit
 * docs/research/armada_integration.md pins (0d9853df): `core/cfg/cl.cpp`
 * (`parseCommandLine` takes the first argument not beginning with a dash as
 * the content, `.chd`, `.cdi`, `.gdi` and `.cue` alike), `core/ui/gui.cpp`
 * (content given on the command line starts at once, and the pause menu's
 * button then reads "Exit" and ends the process) and `core/oslib/oslib.cpp`
 * (`findFlash` falls back to the data folder for the BIOS files) and
 * `core/hw/flashrom/nvmem.cpp` (the `dc_` prefix and the file names).
 */
export const flycast: EmulatorDescriptor = {
  id: 'flycast',
  name: 'Flycast',
  dispatch: 'rommix',
  install: [
    { kind: 'flatpak', appId: 'org.flycast.Flycast' },
    { kind: 'binary', names: ['flycast'] }
  ],
  findRule: 'FLYCAST',
  homepage: 'https://github.com/flyinghead/flycast',
  systems: ['dreamcast'],
  variants: undefined,
  ownsLibrary: false,
  dirs: {
    // Flycast's game list is the folders the user adds; RomMix's own folder is
    // the honest answer.
    roms: { base: 'library', path: '' },
    saves: { base: 'data', path: 'flycast' },
    bios: { base: 'data', path: 'flycast' }
    // No `states`: Flycast keeps them loose in its data folder beside the
    // VMUs and the BIOS, and they stay on the device.
  },
  // Fixed by the XDG layout; nothing here reads Flycast's `emu.cfg`.
  layout: undefined,
  // Games are booted by path, so a `.gdi` keeps the folder holding its tracks.
  flatLibrary: false,
  needsRomFolders: false,
  saves: (ctx) => ({
    saves: ctx.paths.saves ? shared(ctx.paths.saves) : null,
    states: null,
    unsyncableReason: 'saves.flycastStandalone'
  }),
  // Both dumps go where Flycast looks once its own BIOS paths come up empty.
  bios: ({ paths }) => paths.bios,
  biosStagingNote: undefined,
  core: undefined,
  setupNotes: [],
  env: undefined,
  // `exec` alone opens Flycast's game list.
  open: undefined,
  /**
   * The content alone. Started that way Flycast's pause menu exits rather
   * than returning to its game list, so the process ending is how RomMix
   * knows the game is over. No fullscreen setting is passed: Flycast writes
   * its window's state back into `emu.cfg` when the window closes
   * (`sdl_window_destroy` in `core/sdl/sdl.cpp`), so even a transient
   * `-config window:fullscreen` would change the user's own setting, and in
   * Game Mode gamescope shows the window full screen anyway. A session's
   * settings and its mapping folder (`mappingsArgs`) come before the
   * content. Flycast has no
   * `--` to end its options; the ROM path is absolute, so it never begins
   * with a dash.
   */
  launch: ({ exec, romPath, session, launcherDir }) => [
    ...exec,
    ...sessionArgs(session),
    ...mappingsArgs(launcherDir),
    romPath
  ],
  sandbox: sandboxRecipe,
  launchFiles: sessionFiles,
  sessionSettings: undefined,
  sessionHeldBack: undefined,
  sessionIni: undefined,
  launchLog: undefined,
  /**
   * The pads Flycast names as it opens them (ADR 0019, point 5), printed to
   * its console unless the player's `emu.cfg` turns that off.
   */
  padNamesFromOutput: flycastPadNamesFromLog,
  /**
   * Flycast's line when it finds no mapping file for a pad and builds its
   * own default (`resetMappingToDefault`), the case ADR 0019, point 6
   * leaves the menu on Select.
   */
  padDefaultedFromOutput: flycastPadDefaultedInLog,
  /**
   * ADR 0005 chose a VMU per game for the Dreamcast, the shape Argosy's
   * Dreamcast handler converts from (SPEC.md). `PerGameVmu` in `[config]` is
   * on by Flycast's own default, so a file without it is left alone, and one
   * a user turned it off in gets it back. Flycast writes booleans as `yes`
   * and `no` and reads its keys with their case (`core/cfg/option.cpp`,
   * `core/cfg/ini.h`, `getVmuPath` in `core/oslib/oslib.cpp`).
   */
  settingsEdits: () => [{ file: 'flycast/emu.cfg', ...FLYCAST_PER_GAME_VMU }],
  extras: undefined,
  commands: undefined
}
