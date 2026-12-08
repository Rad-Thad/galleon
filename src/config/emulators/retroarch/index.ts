import { coreForSystem, systemsWithCore } from '../../systems.ts'
import {
  CORE_OPTION_SECTION,
  playerOptionsFile,
  readCoreOptionsConfig,
  sessionOptionsFile
} from '../coreoptions.ts'
import { EMULATOR_CONTROLS, retroarchComboValue } from '../controls.ts'
import { hardcoreRefuses } from '../hardcore.ts'
import {
  coreLibraryName,
  hardcoreOn,
  libretroCore,
  libretroSavePaths,
  readLibretroConfig
} from '../libretro.ts'
import { joinPath } from '../savepaths.ts'
import type { SaveContext } from '../savepaths.ts'
import { checkedSessionSettings } from '../session.ts'
import type {
  CoreContext,
  EmulatorCommands,
  EmulatorDescriptor,
  LaunchFile,
  LaunchFilesContext,
  LaunchLog,
  LaunchVariant,
  RequiredCore,
  SandboxContext,
  SandboxRecipe,
  SessionSetting
} from '../types.ts'

const RETROARCH_APP_ID = 'org.libretro.RetroArch'

/**
 * The cores the player may pick between for a system, each the core Argosy
 * runs for it on Android or one its saves are compared against (M2-08), so a
 * system can be played in the same core on both devices. The first is the one
 * `coreForSystem` maps, so a launch with no choice recorded runs it.
 *
 * Every core here is one the buildbot publishes for Linux on aarch64, which
 * `registry.test.ts` checks against a copy of its index.
 */
const CORE_CHOICES: Readonly<Record<string, readonly LaunchVariant[]>> = (() => {
  const snes9x = [{ id: 'snes9x', label: 'Snes9x' }]
  const mgba = [{ id: 'mgba', label: 'mGBA' }]
  const psx = [
    { id: 'swanstation', label: 'SwanStation' },
    { id: 'pcsx_rearmed', label: 'PCSX ReARMed' },
    { id: 'mednafen_psx_hw', label: 'Beetle PSX HW' }
  ]
  const ppsspp = [{ id: 'ppsspp', label: 'PPSSPP' }]
  const dolphin = [{ id: 'dolphin', label: 'Dolphin' }]
  const flycast = [{ id: 'flycast', label: 'Flycast' }]
  return {
    snes: snes9x,
    snesna: snes9x,
    sfc: snes9x,
    satellaview: snes9x,
    sufami: snes9x,
    gba: mgba,
    psx,
    psp: ppsspp,
    gc: dolphin,
    wii: dolphin,
    dreamcast: flycast,
    naomi: flycast,
    atomiswave: flycast
  }
})()

/**
 * The core a launch runs: the chosen variant, else the system's mapped core.
 *
 * A recorded choice that is not among the system's cores is no core at all,
 * not the default: running a game in a core other than the one asked for puts
 * its save where the chosen one would never look.
 */
function chosenCore(system: string, variant: string | undefined): string | null {
  if (variant === undefined) return coreForSystem(system)
  return (CORE_CHOICES[system] ?? []).some((choice) => choice.id === variant) ? variant : null
}

/**
 * Where standalone RetroArch's config might be.
 *
 * `configDir` is whichever root the probe settled on for the install it found —
 * the flatpak's own tree, or the XDG one for a distro package — so it is the
 * first and usually only candidate. The bare XDG path follows it for the case
 * where RomMix found the flatpak but the user also has a native RetroArch whose
 * config is the populated one.
 */
function configCandidates(ctx: CoreContext): readonly string[] {
  return [...ownConfig(ctx), joinPath(ctx.home, '.config', 'retroarch', 'retroarch.cfg')]
}

/** The config of the install the probe found, and no other. */
function ownConfig(ctx: CoreContext): readonly string[] {
  return ctx.configDir ? [joinPath(ctx.configDir, 'retroarch', 'retroarch.cfg')] : []
}

/**
 * The core this game needs, and the folder RetroArch will look for it in.
 *
 * From `libretro_directory` rather than the templated `dirs`, because that is
 * the directory RetroArch searches when `launch` names a core by file name —
 * install it anywhere else and the bare name resolves to nothing, which is
 * the fatal "path is not set" this exists to prevent.
 */
function requiredCore(
  ctx: CoreContext,
  candidates: readonly string[] = configCandidates(ctx)
): RequiredCore | null {
  return libretroCore(
    readLibretroConfig(ctx.env, candidates, ctx.home),
    chosenCore(ctx.system, ctx.variant),
    joinPath(ctx.configDir, 'retroarch', 'cores') || null
  )
}

/** The config every launch appends to the player's own; see `LAUNCH_SETTINGS`. */
const LAUNCH_APPEND = 'retroarch-append.cfg'

/**
 * What every launch needs from RetroArch that its own config may not say.
 *
 * `quit_on_close_content` "2" quits when the player closes the game, but only
 * for a RetroArch started with content on the command line, so the player is
 * back in RomMix rather than in RetroArch's menu, and RetroArch started on its
 * own still keeps its menu. Saving the config on exit writes every setting in
 * force, the appended ones too, into `retroarch.cfg` (`config_save_file` in
 * its `configuration.c`), so it is off for these sessions: the player's file
 * is never edited by a launch.
 */
const LAUNCH_SETTINGS = 'quit_on_close_content = "2"\nconfig_save_on_exit = "false"\n'

/**
 * The file RetroArch logs to in `log_dir` when it logs to a file without a
 * time in its name (`retroarch_log_file_init` in `retroarch.c`).
 */
const LOG_FILE = 'retroarch.log'

/**
 * Where a launch has RetroArch log, so its shader errors can be read once the
 * game is over (`LAUNCH_LOG`). Into Galleon's own launch folder, as the file
 * RetroArch names when it logs without a time in the name, with verbose
 * logging on, without which RetroArch opens no log file at all
 * (`rarch_log_file_init` in `verbosity.c`). The player's own logging comes
 * back with their config, since a launch never saves it.
 */
function launchLogSettings(launcherDir: string): string {
  return (
    `log_dir = "${launcherDir}"\n` +
    'log_to_file = "true"\nlog_to_file_timestamp = "false"\nlog_verbosity = "true"\n'
  )
}

/**
 * The lines RetroArch logs when a shader it was asked for cannot be used, and
 * it runs the game without one: a preset, a pass or a texture it cannot find
 * or read, and a shader that does not compile in the video driver's language.
 * Read from `video_shader_parse.c`, `shader_vulkan.cpp`, `slang_process.cpp`
 * and `shader_glsl.c`, as spec. The on-screen "failed to apply" message is
 * never logged, so these are what tell.
 */
const LAUNCH_LOG: LaunchLog = {
  file: LOG_FILE,
  problems: [
    { problem: 'shader-missing', pattern: String.raw`\[Shaders\]: No Preset located at` },
    { problem: 'shader-missing', pattern: String.raw`\[Shaders\]: Couldn't parse shader source` },
    {
      problem: 'shader-missing',
      pattern: String.raw`\[Shaders\]: Could not read the #reference preset`
    },
    { problem: 'shader-missing', pattern: String.raw`\[Shaders\]: Cannot find path to texture` },
    { problem: 'shader-missing', pattern: String.raw`\[(Vulkan|GL)\]: Failed to load LUTs?\b` },
    { problem: 'shader-failed', pattern: String.raw`\[Vulkan\]: Failed to compile shader` },
    { problem: 'shader-failed', pattern: String.raw`\[ERROR\] \[slang\]:` },
    { problem: 'shader-failed', pattern: 'Failed to compile (vertex|fragment) shader' },
    { problem: 'shader-failed', pattern: 'Failed to link program' },
    { problem: 'shader-failed', pattern: 'Failed to load GLSL shader' },
    { problem: 'shader-failed', pattern: String.raw`\[GL\]: Failed to parse GLSL shader` },
    { problem: 'shader-failed', pattern: 'shader is not (modern|core compatible)' }
  ]
}

/** The file a session's core options are read from, in the launch folder (ADR 0018). */
const SESSION_CORE_OPTIONS = 'retroarch-core-options.cfg'

/**
 * What points RetroArch at `SESSION_CORE_OPTIONS`: the global options file is
 * the one read, and game, folder and per-core files are not looked for
 * (`runloop_init_core_options_path` in `runloop.c`), since the player's own
 * are already in it.
 */
function coreOptionsSettings(launcherDir: string): string {
  return (
    `core_options_path = "${joinPath(launcherDir, SESSION_CORE_OPTIONS)}"\n` +
    'global_core_options = "true"\ngame_specific_options = "false"\n'
  )
}

/**
 * The keys of `LAUNCH_SETTINGS`, the launch's log and the core options file,
 * which no session may set.
 */
const LAUNCH_KEYS = (LAUNCH_SETTINGS + launchLogSettings('') + coreOptionsSettings(''))
  .split('\n')
  .filter(Boolean)
  .map((line) => line.split(' = ')[0])

/**
 * A session's frontend settings as lines of the appended config, after
 * `LAUNCH_SETTINGS`. RetroArch's config has no sections, and what every launch
 * needs is not for a session to change. Core options go elsewhere
 * (`sessionCoreOptions`).
 */
function appendedSession(session: readonly SessionSetting[]): string {
  return session
    .filter(({ section }) => section !== CORE_OPTION_SECTION)
    .map(({ section, key, value }) => {
      if (section !== '' || LAUNCH_KEYS.includes(key)) {
        throw new Error(`session settings refused: not for RetroArch: ${key}`)
      }
      return `${key} = "${value}"\n`
    })
    .join('')
}

/**
 * The options file for a session's core options (ADR 0018): the file
 * RetroArch would have read for this game and core, from the player's own
 * config, with the session's options on top. Without a config RetroArch has
 * no options file of the player's to read either.
 */
function sessionCoreOptions(
  options: readonly SessionSetting[],
  system: string,
  variant: string | undefined,
  player: Pick<SaveContext, 'home' | 'configDir' | 'env' | 'romPath'> | undefined
): string {
  const library = coreLibraryName(chosenCore(system, variant))
  if (player === undefined || library === null) {
    throw new Error(`session settings refused: no core options for ${library ?? system}`)
  }
  const ctx = { system, home: player.home, configDir: player.configDir, env: player.env }
  const configPath = configCandidates(ctx).find((path) => player.env.text(path) !== null)
  if (configPath === undefined) return sessionOptionsFile(null, options)
  const config = readCoreOptionsConfig(player.env.text(configPath) ?? '', configPath, player.home)
  const source = playerOptionsFile(player.env, config, library, player.romPath)
  return sessionOptionsFile(player.env.text(source), options)
}

/**
 * The session's core options RetroAchievements' hardcore mode forbids, while
 * the player's config has it on (M7-11). Loading a core with one set would
 * turn hardcore off for the game, so a launch leaves them out instead.
 * Without the player's install there is nothing to read; `sessionFiles`
 * refuses core options then anyway.
 */
function hardcoreHeldBack(ctx: LaunchFilesContext): readonly SessionSetting[] {
  const options = checkedSessionSettings(ctx.session).filter(
    ({ section }) => section === CORE_OPTION_SECTION
  )
  const { player } = ctx
  if (options.length === 0 || player === undefined) return []
  const config = readLibretroConfig(
    player.env,
    configCandidates({ system: ctx.system, ...player }),
    player.home
  )
  if (!hardcoreOn(config)) return []
  const core = chosenCore(ctx.system, ctx.variant)
  return options.filter(({ key, value }) => hardcoreRefuses(core, key, value))
}

/**
 * A session's appended config, and its core options file when it has core
 * options, without those `hardcoreHeldBack` leaves out.
 */
function sessionFiles(ctx: LaunchFilesContext): readonly LaunchFile[] {
  const held = hardcoreHeldBack(ctx)
  const session = checkedSessionSettings(ctx.session).filter((setting) => !held.includes(setting))
  const options = session.filter(({ section }) => section === CORE_OPTION_SECTION)
  const append = LAUNCH_SETTINGS + launchLogSettings(ctx.launcherDir) + appendedSession(session)
  if (options.length === 0) return [{ name: LAUNCH_APPEND, content: append }]
  return [
    { name: LAUNCH_APPEND, content: append + coreOptionsSettings(ctx.launcherDir) },
    {
      name: SESSION_CORE_OPTIONS,
      content: sessionCoreOptions(options, ctx.system, ctx.variant, ctx.player)
    }
  ]
}

/** The config key each of RetroArch's pad controls is set by. */
const CONTROL_KEYS = {
  menu: 'input_menu_toggle_gamepad_combo',
  quit: 'input_quit_gamepad_combo'
} as const

/**
 * The session's settings for RetroArch's pad controls, from
 * `EMULATOR_CONTROLS` (M7-12), so what the guide says and what RetroArch is
 * told cannot drift apart.
 */
function controlSettings(): readonly SessionSetting[] {
  return (EMULATOR_CONTROLS.retroarch ?? [])
    .filter((binding) => binding.setBy === 'session')
    .map((binding) => ({
      section: '',
      key: CONTROL_KEYS[binding.action],
      value: String(retroarchComboValue(binding))
    }))
}

/**
 * Variables RetroArch reads after its config, each replacing a folder the
 * config named; read from `config_load_file` in its `configuration.c`.
 */
const FOLDER_OVERRIDES = [
  'LIBRETRO_DIRECTORY',
  'LIBRETRO_ASSETS_DIRECTORY',
  'LIBRETRO_AUTOCONFIG_DIRECTORY',
  'LIBRETRO_CHEATS_DIRECTORY',
  'LIBRETRO_DATABASE_DIRECTORY',
  'LIBRETRO_SYSTEM_DIRECTORY',
  'LIBRETRO_VIDEO_FILTER_DIRECTORY',
  'LIBRETRO_VIDEO_SHADER_DIRECTORY'
]

/**
 * The folder RetroArch's Unix start-up makes for its default cache folder
 * before any config is read; `frontend/drivers/platform_unix.c` names the
 * path outright, so neither `cache_directory` nor a variable moves it. A
 * flatpak makes it in the `/tmp` of its own sandbox, which no grant shares
 * with the host's, so there it never appears and its clearing finds nothing.
 */
const STARTUP_TEMP = '/tmp/retroarch-tmp'

/**
 * RetroArch's network commands (`command.c`'s list). A disc is changed with
 * the tray open, as on the console: open it, take the next disc, close it.
 */
const COMMANDS: EmulatorCommands = {
  port: 55355,
  actions: { 'next-disc': ['DISK_EJECT_TOGGLE', 'DISK_NEXT', 'DISK_EJECT_TOGGLE'] },
  log: {
    file: `data/logs/${LOG_FILE}`,
    // `disk_control_set_index` in `disk_control_interface.c` logs the disc it
    // put in the tray as `[Disc]: Setting disc in tray: <n>/<count>`, with
    // the image's label after it when the core has one.
    confirms: { 'next-disc': String.raw`\[Disc\]: Setting disc in tray: (\d+)/(\d+)` }
  }
}

/**
 * RetroArch started on a config of the sandbox's own, with the folders it
 * writes to named in an appended one.
 *
 * `--config` alone is not enough: RetroArch takes its save, state and system
 * folders from the config, and an empty one falls back to defaults that can
 * sit beside the game. The appended config is the one `launch` names, which
 * the self-test reads from the sandbox's root: it carries every launch's
 * `LAUNCH_SETTINGS`, then names every folder RetroArch writes and keeps saves
 * and states out of the game's folder. Cores are the owner's, read where
 * RetroArch would load them from, which a flatpak is granted read-only
 * through `needs`; without a
 * core for the system, or without its file, there is nothing to start. A
 * folder variable inherited from the session would win over the appended
 * config, so none reaches it.
 */
function sandboxRecipe(ctx: SandboxContext): SandboxRecipe | null {
  // The flatpak's cores are found only through its own config: a core built
  // for the host, named by a native RetroArch's, may not load in its runtime.
  // The core is the one the launch names (`launch` takes the same variant).
  const owner = { system: ctx.system, ...ctx.owner, variant: ctx.variant }
  if (ctx.installKind === 'flatpak' && !owner.configDir) return null
  const core = requiredCore(
    owner,
    ctx.installKind === 'flatpak' ? ownConfig(owner) : configCandidates(owner)
  )
  if (core === null) return null
  const { folders } = ctx
  const config = joinPath(folders.config, 'retroarch')
  const settings: Record<string, string> = {
    libretro_directory: core.dir,
    savefile_directory: folders.saves,
    savestate_directory: folders.states,
    system_directory: folders.bios,
    savefiles_in_content_dir: 'false',
    savestates_in_content_dir: 'false',
    systemfiles_in_content_dir: 'false',
    screenshots_in_content_dir: 'false',
    core_options_path: joinPath(config, 'retroarch-core-options.cfg'),
    content_history_path: joinPath(config, 'content_history.lpl'),
    playlist_directory: joinPath(config, 'playlists'),
    screenshot_directory: joinPath(folders.data, 'screenshots'),
    cache_directory: joinPath(folders.data, 'cache'),
    log_dir: joinPath(folders.data, 'logs'),
    // Into `log_dir`'s `LOG_FILE`, informational lines included, where the
    // self-test reads what a command did (`COMMANDS.log`).
    log_to_file: 'true',
    log_to_file_timestamp: 'false',
    log_verbosity: 'true',
    // English, whatever the session's locale: the line `COMMANDS.log`
    // confirms a command by is translated into the interface's language.
    user_language: '0',
    // The listener `commands` speaks to. RetroArch binds it on every
    // interface, so it is turned on here, for the sandbox's run, and nowhere
    // else.
    network_cmd_enable: 'true',
    network_cmd_port: String(COMMANDS.port)
  }
  const append =
    LAUNCH_SETTINGS +
    Object.entries(settings)
      .map(([key, value]) => `${key} = "${value}"\n`)
      .join('')
  return {
    args: ['--config', joinPath(config, 'retroarch.cfg')],
    env: {},
    unset: FOLDER_OVERRIDES,
    needs: [joinPath(core.dir, core.fileName)],
    strays: [STARTUP_TEMP],
    bios: null,
    needsBios: false,
    files: [
      { path: 'config/retroarch/retroarch.cfg', content: '' },
      { path: LAUNCH_APPEND, content: append }
    ]
  }
}

/**
 * Standalone RetroArch.
 *
 * Unlike RetroDECK it has no system resolution of its own, so RomMix maps the
 * ES-DE system to a libretro core explicitly — which makes the set of systems
 * it can run exactly the set that has a core mapping. Declaring `systems` from
 * the mapping rather than by hand keeps the two from drifting apart.
 *
 * RetroArch has no ROM root of its own either, so its games go in RomMix's
 * folder alongside the other emulators that have nowhere natural to put them,
 * and RetroArch's own history handles the rest.
 */
export const retroarch: EmulatorDescriptor = {
  id: 'retroarch',
  name: 'RetroArch',
  dispatch: 'rommix',
  install: [
    { kind: 'flatpak', appId: RETROARCH_APP_ID },
    { kind: 'binary', names: ['retroarch'] }
  ],
  findRule: 'RETROARCH',
  homepage: 'https://www.retroarch.com',
  systems: systemsWithCore(),
  // See `CORE_CHOICES`.
  variants: (system) => CORE_CHOICES[system] ?? [],
  ownsLibrary: false,
  dirs: {
    roms: { base: 'library', path: '' },
    saves: { base: 'config', path: 'retroarch/saves' },
    states: { base: 'config', path: 'retroarch/states' },
    bios: { base: 'config', path: 'retroarch/system' }
  },
  // RetroArch's folders are fixed by its packaging, so there is no config file
  // to discover them from and no library root to relocate.
  layout: undefined,
  // It reads its ROM folders recursively, so a multi-file game may keep a
  // folder of its own.
  flatLibrary: false,
  // RetroArch loads a game from wherever it is pointed at, and it runs a
  // hundred systems: a folder made for each of them would be a hundred empty
  // directories against one game.
  needsRomFolders: false,
  /**
   * Straight from `retroarch.cfg`, because every part of the answer lives
   * there: the two roots, whether saves are sorted into a folder per core or
   * per content directory, and whether they go beside the ROM instead. The
   * declared `dirs` above are only the fallback for a RetroArch that has never
   * written a config.
   *
   * The core is the one RomMix names on the command line in `launch`, so the
   * save location and the process that writes it can never disagree.
   */
  saves: (ctx) =>
    libretroSavePaths(
      ctx,
      readLibretroConfig(ctx.env, configCandidates(ctx), ctx.home),
      chosenCore(ctx.system, ctx.variant),
      { saves: ctx.paths.saves, states: ctx.paths.states }
    ),
  // Its system folder takes any firmware file dropped in.
  bios: undefined,
  biosStagingNote: undefined,
  // See `requiredCore`.
  core: requiredCore,
  // Nothing: the one setup step RetroArch really needs — a core for the system
  // being played — RomMix now performs itself, from `core` above.
  setupNotes: [],
  env: undefined,
  // `exec` alone starts RetroArch with no content.
  open: undefined,
  /**
   * `-f` because RomMix is a front end for a television.
   *
   * RetroArch otherwise restores whatever window geometry its config remembers,
   * which on a first run is a small window opening on top of RomMix's own
   * fullscreen one — a game started from the couch lands in a corner. The flag
   * is documented as "start the program in fullscreen regardless of config
   * setting", takes no argument, and applies to that session only, so someone
   * who prefers windowed play still has it when they start RetroArch
   * themselves. The same reasoning as Eden's `-f`.
   */
  launch: ({ exec, system, romPath, variant, launcherDir }) => {
    const core = chosenCore(system, variant)
    if (!core) return null
    return [
      ...exec,
      '-f',
      '-L',
      `${core}_libretro.so`,
      '--appendconfig',
      joinPath(launcherDir, LAUNCH_APPEND),
      romPath
    ]
  },
  sandbox: sandboxRecipe,
  launchFiles: sessionFiles,
  sessionSettings: controlSettings,
  sessionHeldBack: hardcoreHeldBack,
  sessionIni: undefined,
  launchLog: LAUNCH_LOG,
  padNamesFromOutput: undefined,
  padDefaultedFromOutput: undefined,
  settingsEdits: undefined,
  extras: undefined,
  commands: COMMANDS
}
