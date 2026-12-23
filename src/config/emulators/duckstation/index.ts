import { dirName, joinPath, perRom } from '../savepaths.ts'
import type {
  EmulatorDescriptor,
  LaunchFilesContext,
  SandboxContext,
  SandboxRecipe
} from '../types.ts'

/**
 * Files that switch DuckStation to a portable layout, rooted beside the
 * program instead of in the XDG folders.
 */
const PORTABLE_MARKERS = ['portable.txt', 'settings.ini']

// QtHost's SIGTERM handler requests a normal exit, including the confirmation
// dialog even with -batch -nogui. The hold already confirmed the player's exit.
const EXIT = { section: 'Main', key: 'ConfirmPowerOff', value: 'false' } as const
const SESSION = [EXIT] as const
const INI = 'duckstation/settings.ini'

function portable(path: string, exists: (path: string) => boolean): boolean {
  return PORTABLE_MARKERS.some((name) => exists(joinPath(dirName(path), name)))
}

function redirected(path: string, exists: (path: string) => boolean): boolean {
  return portable(path, exists) || exists(`${path}.home`) || exists(`${path}.config`)
}

/** Never overlay an unrelated desktop profile for a portable executable. */
function session(player?: LaunchFilesContext['player']) {
  if (!player) return SESSION
  const { env, install } = player
  if (install?.kind === 'appimage' || install?.kind === 'binary') {
    const target = player.installTarget
    if (
      !target ||
      redirected(target, env.exists) ||
      (target !== install.ref && redirected(install.ref, env.exists))
    )
      return []
  }
  const root = player.configHomeSet ? player.configDir : joinPath(player.home, '.local/share')
  return root && player.canOverlay?.(joinPath(root, INI)) ? SESSION : []
}

/**
 * DuckStation started in its sandbox, on a settings file written there.
 *
 * With `XDG_CONFIG_HOME` set, DuckStation keeps everything under
 * `$XDG_CONFIG_HOME/duckstation`, which the self-test points into the sandbox.
 * The settings file then names the BIOS, memory card and save state folders
 * the sandbox holds, and answers the two first-run questions DuckStation would
 * otherwise ask in a window of its own: the setup wizard and the launcher
 * shortcut.
 *
 * A portable marker beside the AppImage would root DuckStation there, in the
 * owner's folder, whatever the environment says, so its presence declines the
 * sandbox. DuckStation looks for the marker beside the AppImage file a link
 * leads to; a marker beside the link declines too, so the sandbox never rests
 * on which of the two a build reads. Only the AppImage is started: a binary
 * install is a distro's or a build's, whose layout the recipe has not been
 * checked against.
 */
function sandboxRecipe(ctx: SandboxContext): SandboxRecipe | null {
  if (ctx.installKind !== 'appimage') return null
  if (
    portable(ctx.installRef, ctx.owner.env.exists) ||
    portable(ctx.installTarget, ctx.owner.env.exists)
  )
    return null
  const { folders } = ctx
  const settings = [
    '[Main]',
    'SetupWizardIncomplete = false',
    'NoDesktopFile = true',
    `${EXIT.key} = ${EXIT.value}`,
    '',
    '[BIOS]',
    `SearchDirectory = ${folders.bios}`,
    '',
    '[MemoryCards]',
    `Directory = ${folders.saves}`,
    '',
    '[Folders]',
    `SaveStates = ${folders.states}`,
    ''
  ].join('\n')
  return {
    args: [],
    env: {},
    unset: [],
    needs: [],
    strays: [],
    bios: null,
    needsBios: true,
    files: [{ path: 'config/duckstation/settings.ini', content: settings }]
  }
}

/**
 * DuckStation — a PlayStation emulator, and what armadaOS's catalog installs
 * for PS1.
 *
 *  - The catalog puts it in `~/Applications` as an AppImage, so that route is
 *    tried first; the Flathub build is the second way to have it.
 *  - It covers **exactly one system**, which is what the per-system pin in
 *    `settings.systemEmulators` is for.
 *  - It needs a **BIOS dump**, which it looks for in its own `bios` folder.
 *  - Its memory cards are **per game** and named after the game —
 *    `Suikoden II_1.mcd` — which the stem matcher pairs with the ROM. The
 *    matcher strips region tags, which is what lets a multi-disc `.m3u` find
 *    the card written under the bare title.
 *
 * It follows the XDG layout (`~/.local/share/duckstation`), which the flatpak
 * build takes inside its own tree.
 *
 * Flags and their meanings are read from duckstation's `qthost.cpp` at the
 * commit docs/research/armada_integration.md pins.
 */
export const duckstation: EmulatorDescriptor = {
  id: 'duckstation',
  name: 'DuckStation',
  dispatch: 'rommix',
  install: [
    {
      kind: 'appimage',
      // The catalog's and the project's own builds are both
      // `DuckStation-<arch>.AppImage`; a copy renamed to drop the arch still
      // starts with the name.
      patterns: ['duckstation*.appimage'],
      release: {
        api: 'https://api.github.com/repos/stenzek/duckstation/releases',
        // Anchored, so the Windows and macOS archives on the same page are
        // never offered. The architecture is chosen from the name at download
        // time — see `builtForThisMachine`.
        asset: /^DuckStation-[\w-]+\.AppImage$/i
      }
    },
    { kind: 'flatpak', appId: 'org.duckstation.DuckStation' },
    { kind: 'binary', names: ['duckstation-qt'] }
  ],
  findRule: 'DUCKSTATION',
  homepage: 'https://www.duckstation.org',
  systems: ['psx'],
  variants: undefined,
  ownsLibrary: false,
  dirs: {
    // DuckStation has no ROM folder of its own: its game list is the
    // directories the user adds. RomMix's own folder is the honest answer.
    roms: { base: 'library', path: '' },
    saves: { base: 'data', path: 'duckstation/memcards' },
    bios: { base: 'data', path: 'duckstation/bios' }
    // No `states`: DuckStation names a state after the disc's serial rather
    // than the ROM, so nothing here could pair one with a game.
  },
  // Fixed by the XDG layout; nothing here reads DuckStation's settings file.
  layout: undefined,
  // Games are booted by path, so a multi-file game keeps the folder of its
  // own that holds a disc set together.
  flatLibrary: false,
  // Games launch by path; DuckStation's own list is not what RomMix uses.
  needsRomFolders: false,
  saves: (ctx) => ({
    saves: ctx.paths.saves ? perRom(ctx.paths.saves) : null,
    states: null
  }),
  // Every dump goes where DuckStation looks; it identifies them by content.
  bios: ({ paths }) => paths.bios,
  biosStagingNote: undefined,
  // DuckStation is one emulator, not a core loader.
  core: undefined,
  setupNotes: [],
  env: undefined,
  // `exec` alone opens DuckStation's game list.
  open: undefined,
  /**
   * `-batch` so DuckStation exits when the game is powered off, `-fullscreen`
   * so it does not open in a window over RomMix's, and `-nogui` so its main
   * window never shows and it exits on shutdown — the process ending is how
   * RomMix knows the game is over. `--` ends the options, so a ROM whose name
   * begins with a dash is still read as the file to boot.
   */
  launch: ({ exec, romPath }) => [...exec, '-batch', '-fullscreen', '-nogui', '--', romPath],
  sandbox: sandboxRecipe,
  launchFiles: undefined,
  sessionSettings: (_ctx, player) => session(player),
  sessionHeldBack: undefined,
  // Core::GetBaseSettingsPath follows XDG_CONFIG_HOME when absolute,
  // otherwise ~/.local/share, not XDG_DATA_HOME.
  sessionIni: ({ configHomeSet }) => ({
    base: configHomeSet ? 'config' : 'localShare',
    path: INI
  }),
  launchLog: undefined,
  padNamesFromOutput: undefined,
  padDefaultedFromOutput: undefined,
  settingsEdits: undefined,
  extras: undefined,
  commands: undefined
}
