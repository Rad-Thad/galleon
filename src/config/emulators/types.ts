/**
 * The shape of an emulator entry.
 *
 * Everything RomMix needs to drive an emulator is declared here rather than
 * decided in the code that uses it: where ROMs are written, which process is
 * spawned, where saves and BIOS files live, and how the save tree is laid out.
 * Those have different natural keys — ROMs belong to a *platform*, a process to
 * a *platform + emulator* pair, and BIOS layout to the emulator alone — so a
 * single "which emulator" preference cannot express them.
 *
 * Every field is required, including the ones that are usually empty. An
 * optional field lets an emulator quietly inherit a default that is written
 * nowhere near it, and the reader of `eden/index.ts` then has to know what `open`
 * does when absent in order to know what Eden does. Spelling out `open:
 * undefined` costs a line and answers the question in place — and makes adding
 * a field to this interface a compile error in every emulator rather than a
 * silent behaviour change in three of them.
 *
 * A descriptor is pure data plus one argv builder, so it can be unit-tested
 * without touching the filesystem. Anything that has to look at the machine —
 * is it installed, where did it put its config — is the main process's job, in
 * `src/main/emulators.ts`.
 */

import type { Text } from '@shared/i18n'
import type { SaveContext, SaveEnvironment, SavePaths } from './savepaths.ts'

/** Stable identifier for an emulator, e.g. 'retrodeck'. Persisted in settings. */
export type EmulatorId = string

/**
 * Who decides which emulator core actually runs a game.
 *
 * `self` means the program is handed the system and resolves the emulator from
 * its own configuration — RetroDECK reading its es_systems.xml. `rommix` means
 * RomMix names it, as with RetroArch, where the libretro core is chosen here
 * and passed on the command line.
 *
 * The distinction is *who chooses*, not how the program markets itself:
 * RetroArch is plainly a frontend for libretro cores, yet it belongs on the
 * `rommix` side because RomMix picks the core.
 */
export type EmulatorDispatch = 'self' | 'rommix'

/**
 * Where an emulator publishes the builds RomMix can download. Only
 * Forgejo/Gitea-shaped APIs are modelled — Eden's own Forgejo, and GitHub,
 * whose release payload carries the same names.
 */
export interface ReleaseSource {
  /** Endpoint returning the release list. */
  api: string
  /**
   * Matches the file name of a usable download, and nothing else on the
   * release page. Anchor it: Eden ships `.AppImage.zsync` update files beside
   * every `.AppImage`, and shadPS4 ships macOS and Windows zips beside the
   * Linux one.
   */
  asset: RegExp
}

/**
 * How the program might be installed. Tried in order, first hit wins.
 *
 * Each entry answers both halves of "can this emulator be here": how to
 * recognise an install of that kind, and how to obtain one. They are the same
 * question — where a program comes from is what decides how it is found — and
 * split, an emulator both on Flathub and published as an AppImage can only
 * offer whichever half the screen happens to check.
 *
 * What "obtain" means follows the kind, so a descriptor cannot describe a
 * route RomMix has no way to take:
 *
 *  - `flatpak`   installed from Flathub by app id.
 *  - `appimage`  downloaded from the project's own releases. A loose file in a
 *                download folder rather than something on PATH, so it is also
 *                looked for by name — both the copy RomMix fetched and one the
 *                user put there themselves.
 *  - `binary`    found on PATH. Whatever put it there — a distro package, a
 *                build — is not something RomMix can drive.
 *  - `scripts`   a directory of launchers rather than one program, which is
 *                what a configurator like EmuDeck leaves behind. Its location
 *                comes out of the emulator's own configuration, so it is named
 *                relative to something `layout` discovered: `from` is a path
 *                key or extra, `path` hangs off it.
 *
 * An emulator whose every route is `binary` or `scripts` is one the user
 * installs themselves, and the Settings screen says exactly that rather than
 * offering a button that cannot work.
 */
export type InstallSpec =
  | { kind: 'flatpak'; appId: string }
  | { kind: 'appimage'; patterns: readonly string[]; release: ReleaseSource }
  | { kind: 'binary'; names: readonly string[] }
  | { kind: 'scripts'; dir: { from: string; path: string } }

/**
 * An install that was actually found. `ref` is a flatpak app id, the path of a
 * program, or — for `scripts` — the directory the launchers live in.
 */
export interface ResolvedInstall {
  kind: 'flatpak' | 'binary' | 'appimage' | 'scripts'
  ref: string
  /**
   * Where the application's own files are, for the emulators that ship
   * configuration RomMix has to read — RetroDECK's bundled ES-DE system list is
   * the one that matters. Only a flatpak has one; asking flatpak for it covers
   * system and user installs, either architecture, and any branch.
   */
  location?: string
  /**
   * The ES-DE find rule that located it, when one did. The pre-flight check
   * names it, so a wrong pick on armadaOS can be traced to the rule and the
   * file that holds it rather than guessed at.
   */
  foundBy?: FoundBy
}

/** Which find rule located an install, as the rule's own file states it. */
export interface FoundBy {
  rule: string
  type: string
  /** The entry as written, `~` and `*` and all. */
  entry: string
  /** ES-DE's bundled file, or Armada's `custom_systems` override of it. */
  source: 'bundled' | 'custom'
}

/**
 * Base directory a path template hangs off. `config` and `data` follow the
 * install kind: a flatpak keeps them under ~/.var/app/<app id>/, a native
 * install under the XDG roots. `library` is the folder the game library is
 * kept in (see `Settings.libraryRoot`), for emulators that have nowhere of
 * their own to keep ROMs.
 */
export type DirBase = 'home' | 'config' | 'data' | 'library'

export interface DirSpec {
  base: DirBase
  /** Relative to the base; '' means the base directory itself. */
  path: string
}

/** Some settings live in ~/.local/share even with XDG_DATA_HOME set elsewhere. */
export type SessionIniSpec = DirSpec | { base: 'localShare'; path: string }

export interface EmulationPaths {
  home: string | null
  roms: string | null
  saves: string | null
  states: string | null
  bios: string | null
}

/**
 * One configuration file an emulator records its folder layout in.
 *
 * Emulators that let the user choose where their library lives — RetroDECK's
 * SD card, EmuDeck's Emulation folder — cannot have their paths written as
 * templates, because the answer is on the user's disk rather than in this
 * table. What *is* a fixed fact is where they write that answer down and what
 * they call each key, so that is what a descriptor declares; reading the file
 * is the main process's job and knows nothing about which emulator it is.
 */
interface LayoutFile {
  /** Where the file is, resolved like any other path template. */
  file: DirSpec
  /** Our path names -> what this file calls them. */
  keys: Partial<Record<keyof EmulationPaths, string>>
  /**
   * Other values worth reading out, for things that are not one of our paths —
   * EmuDeck's tools directory, which is where its launchers live.
   */
  extras?: Readonly<Record<string, string>>
  /**
   * The name that has to be present for this file to count as usable. An older
   * format that happens to exist but says nothing is skipped rather than
   * believed.
   */
  requires: string
  /**
   * Names this file may leave out, resolved below the `home` it does carry.
   * A library on an SD card would otherwise fall back to one in the home
   * directory.
   */
  defaults?: Readonly<Record<string, string>>
}

/**
 * `key=value` shell, as EmuDeck writes, or JSON, as RetroDECK does.
 *
 * A union rather than one shape with a format beside it, because `section` —
 * the property the values sit under — is a JSON idea and is silently ignored
 * anywhere else. Declared on the shell shape it would read as a claim the
 * reader never honours.
 */
export type LayoutSource =
  | (LayoutFile & { format: 'shell' })
  | (LayoutFile & {
      format: 'json'
      /** The property holding the values, e.g. RetroDECK's `paths`. */
      section?: string
    })

export interface LayoutDiscovery {
  /** Tried in order; the first that carries its `requires` name wins. */
  readonly sources: readonly LayoutSource[]
  /**
   * Names below the library root, for when the user points RomMix at one.
   *
   * An emulator that owns its library keeps that library in one relocatable
   * tree — the whole point of RetroDECK's SD-card option and EmuDeck's
   * `Emulation` folder. Told where that tree is, RomMix derives the rest from
   * these names rather than asking for four paths and letting them drift apart.
   *
   * A user-set root is believed outright: the configuration files are not read
   * at all for that emulator, because "the answer is on disk" and "the user
   * corrected us" cannot both win, and the correction is the newer fact.
   */
  readonly relative?: Readonly<Record<string, string>>
  /**
   * Where things are when no configuration file says.
   *
   * Applied only to paths that actually exist: a guessed location that happens
   * to be right is useful, and one that is merely plausible is worse than
   * admitting the layout is unknown — it turns "this has never been set up"
   * into a silent install into a folder nothing reads.
   */
  readonly fallback?: {
    base: DirBase
    paths: Readonly<Record<string, string>>
  }
}

/** Extensions and patterns that identify save data on disk. */
export interface SaveFileConventions {
  /** Battery-save extensions, lowercase and including the dot. */
  saveExtensions: readonly string[]
  /** Matches a save state; libretro numbers them `.state1`, `.state2`, … */
  statePattern: RegExp
  /**
   * The save extensions whose files are written one per console slot.
   *
   * A memory card is the only save data a console has more than one of at a
   * time, so it is the only kind an emulator numbers — and the number is what
   * separates a card from the ROM it is named after. Nowhere else, which is
   * the point: a separator and a digit are how half the world writes a sequel,
   * and taking them for a slot on a battery save hands one game another's.
   */
  slotExtensions: readonly string[]
  /**
   * Save extensions that accompany a save rather than being one.
   *
   * A clock file is written beside a battery save and is no use without it, so
   * it is still synced — but it can never be the file the shared slot pairs
   * on. One slot holds one copy, and a device whose battery save has been
   * deleted would otherwise put its clock file there, where it hides the real
   * save from every other client that reads the slot.
   */
  companionExtensions: readonly string[]
  /** How deep below a save root to look before giving up. */
  maxDepth: number
}

/**
 * One of several ways an emulator can run a system.
 *
 * Some emulators offer a real choice for a platform — three Saturn cores of
 * differing accuracy, four Switch emulators of which only some run a given
 * game. Picking silently would be a guess, so a descriptor that has more than
 * one option says so and RomMix asks before the first launch.
 */
export interface LaunchVariant {
  /** Stable id, persisted in settings once the user has chosen. */
  id: string
  /** What to call it on screen, e.g. 'Kronos'. */
  label: string
  /** Short qualifier shown beside the label, e.g. 'RetroArch'. */
  note?: string
  /**
   * A file this variant needs, below the install directory.
   *
   * Where the options are somebody else's arrangement rather than RomMix's own,
   * the list here is a *copy* of which emulators their installer set up and
   * under what names — and it goes stale on their release cadence, not RomMix's.
   * EmuDeck has changed its default Switch emulator three times in two years.
   *
   * Naming the file turns the claim into something the probe can check. A
   * variant whose launcher is not on disk is not offered, so an emulator the
   * user declined to install, or one upstream has since renamed, reads as an
   * option that is absent rather than one that dies at exec with nothing on
   * screen to connect it to.
   *
   * Undefined means the variant is a fact about the emulator rather than about
   * the machine — a libretro core RetroArch will load on demand — and is always
   * offered. Only a `scripts` install resolves this, being the only kind whose
   * `ref` is a directory, and also the only kind RomMix did not choose itself.
   */
  requires?: string
}

export interface LaunchContext {
  /**
   * argv prefix that starts the program. Empty for a `scripts` install, where
   * the launcher to run depends on the system and the descriptor names it.
   */
  exec: readonly string[]
  /** What the probe resolved: an app id, a program, or a launcher directory. */
  installRef: string
  /** ES-DE system directory name, e.g. 'snes'. */
  system: string
  romPath: string
  /** The chosen `LaunchVariant`, when the emulator offers more than one. */
  variant?: string
  /**
   * A folder of RomMix's own for this emulator, where its `launchFiles` are
   * written before every launch, so `launch` can name them.
   */
  launcherDir: string
  /**
   * The settings this session gives the emulator (`sessionSettings`), which
   * `launch` puts on the command line in the emulator's own syntax. Absent or
   * empty when there are none.
   */
  session?: readonly SessionSetting[]
}

/** What `launchFiles` and `sessionHeldBack` are told about a launch. */
export type LaunchFilesContext = Pick<
  LaunchContext,
  'system' | 'variant' | 'session' | 'launcherDir'
> & {
  /**
   * The player's install and the game, for a file built from the player's
   * own settings, such as a session's core options (ADR 0018). Absent where
   * none are read; a session that needs them is then refused rather than
   * built without the player's settings.
   */
  player?: Pick<SaveContext, 'home' | 'configDir' | 'env' | 'romPath'> & {
    /** The install actually being launched, including a link's target for portable mode. */
    install?: ResolvedInstall | null
    readonly installTarget?: string | null
    configHomeSet?: boolean
    /** Only ordinary, unlinked files can be replaced for a session. */
    overlayPath?: (spec: SessionIniSpec) => string | null
  }
  /**
   * The SDL controller mappings Galleon's environment hands to the programs
   * it starts (`SDL_GAMECONTROLLERCONFIG`, which Steam sets for the games it
   * starts), for a file built from a pad's layout (ADR 0019). Absent when
   * the environment has none.
   */
  sdlControllerConfig?: string
  /**
   * The pads earlier sessions of this emulator opened, as its own output
   * named them (`padNamesFromOutput`), for a file kept per pad (ADR 0019).
   * Absent or empty when none are known yet.
   */
  padNames?: readonly string[]
  /**
   * The USB vendor and product of the input devices Galleon can read, by the
   * device's name, for a pad the SDL mappings know by GUID rather than by
   * the name the emulator gave it (ADR 0027). Absent when none were read.
   */
  padIds?: ReadonlyMap<string, { vendor: number; product: number }>
}

/**
 * One setting Galleon gives an emulator for a single session (M7-02).
 *
 * It lasts for that session only: it goes on the command line, or into a
 * file of Galleon's own the emulator appends to its config, and the player's
 * own settings files are left as they are. `section` is what the emulator's
 * own syntax names before the key: `''` for RetroArch, whose config has none,
 * and `CORE_OPTION_SECTION` for a libretro core option, which RetroArch reads
 * from an options file of the launch's own (ADR 0018).
 */
export interface SessionSetting {
  section: string
  key: string
  value: string
}

/**
 * One key of an emulator's own settings file, set before a launch.
 *
 * For a setting a save needs that nothing on the command line can give for a
 * single start, such as a memory card kept as a folder. Only that key's value
 * changes, in the file the emulator already has: a fresh or partial settings
 * file would bring back first-run dialogs the pad cannot answer (ADR 0005).
 */
export interface SettingsEdit {
  /** The file, relative to the install's `configDir`. */
  file: string
  section: string
  key: string
  value: string
  /**
   * What a file without the key gets: `leave` when the emulator's own default
   * is already the value, `add` when it is not.
   */
  whenAbsent: 'leave' | 'add'
  /**
   * A folder the value names, which has to be one before the key is set.
   *
   * For an emulator that decides what the value is by what is on disk, as
   * PCSX2 makes a memory card a folder card only when its name is a folder
   * and creates a card file of that name otherwise.
   */
  folder: SettingsFolder | undefined
}

/** A folder `SettingsEdit.folder` makes when nothing is there yet. */
export interface SettingsFolder {
  /** The folder, relative to the install's `configDir`. */
  path: string
  /** Plain file names created empty inside it, as the emulator itself does. */
  files: readonly string[]
}

/** What a launch's log can tell the player; see `EmulatorDescriptor.launchLog`. */
export type LaunchProblem = 'shader-missing' | 'shader-failed'

export interface LaunchLog {
  /** A plain file name in `launcherDir`, never a path. */
  readonly file: string
  /** Regular expressions over one line each, and the problem a match means. */
  readonly problems: readonly { readonly problem: LaunchProblem; readonly pattern: string }[]
}

/** A file RomMix writes into `LaunchContext.launcherDir` before a launch. */
export interface LaunchFile {
  /** A plain file name, never a path. */
  name: string
  content: string
  /**
   * A plain folder name in `launcherDir` the file goes in, for an emulator
   * that reads a whole folder, such as Flycast's pad mappings. Every such
   * folder is removed before a launch writes its files, so nothing an earlier
   * session left there, or the emulator saved there, is read again.
   */
  folder?: string
}

/**
 * Everything a descriptor is told about one BIOS file it might be given.
 *
 * Deliberately the same shape as `SaveContext` minus the game: the two
 * questions turn out to need the same facts, because both are answered by
 * whichever emulator a frontend dispatches the system to, and that is read off
 * disk rather than declared.
 */
export interface BiosContext {
  /** ES-DE system the file belongs to, e.g. 'dreamcast'. */
  system: string
  /** The file exactly as RomM holds it, e.g. 'dc_boot.bin'. */
  fileName: string
  /** The roots the probe discovered for this emulator. */
  paths: EmulationPaths
  /** The emulator's own config and data roots, as `saves` is given them. */
  configDir: string | null
  dataDir: string | null
  /**
   * Where the emulator's *own* files were deployed, when RomMix knows.
   *
   * The interesting one for a frontend: RetroDECK ships a manifest per bundled
   * component listing every BIOS file it knows about and where that component
   * wants it, which beats any table RomMix could keep of its conclusions.
   */
  installDir: string | null
  /** The user's real home directory. */
  home: string
  env: SaveEnvironment
}

/**
 * The directory one BIOS file is to be copied into — absolute, and usually
 * inside `paths.bios` but not necessarily: RetroDECK files a GameCube IPL
 * under its *saves* tree, because that is where Dolphin reads it from.
 *
 * `null` means this emulator cannot be given the file at all, and it goes to
 * RomMix's own `bios/<system>` folder instead, where the user can point the
 * emulator's own installer at it — Eden's firmware is a few hundred NCA files
 * that have to be *registered* into the NAND by Eden itself, and copying them
 * into the tree by hand produces a NAND it does not believe in. The file is
 * still fetched from RomM and still has a definite home; RomMix simply stops
 * short of the step only the emulator can perform.
 */
export type BiosTarget = string | null

/**
 * What a descriptor is told in order to name the core a launch needs: the
 * variant too, since for RetroArch the variant is the core.
 */
export type CoreContext = Pick<SaveContext, 'system' | 'home' | 'configDir' | 'env' | 'variant'>

/**
 * A libretro core a launch needs and the install does not ship.
 *
 * RetroArch's packages contain no cores at all — its flatpak carries core *info*
 * files and not one `.so` — and a missing core is not fetched on demand
 * either: `-L` naming a core that is not on disk is a fatal error, not a
 * download. The only thing that installs one is a user walking RetroArch's
 * Online Updater menu, which is exactly the trip to a second program that a
 * Big Picture front end exists to avoid. So RomMix installs the core itself,
 * and this is what it needs to know to do it.
 */
export interface RequiredCore {
  /** Core file base name without `_libretro.so` — e.g. `mupen64plus_next`. */
  readonly id: string
  /** What the core calls itself, for messages — e.g. `Mupen64Plus-Next`. */
  readonly name: string
  /** The directory the emulator loads cores from. */
  readonly dir: string
  /** The file inside it, which is `<id>_libretro.so`. */
  readonly fileName: string
  /**
   * Where the libretro buildbot publishes builds for this machine, with a
   * trailing slash; `<buildbotUrl><fileName>.zip` is the archive.
   *
   * Read from `core_updater_buildbot_cores_url`, which RetroArch writes for the
   * platform it is running on and is therefore already correct. Null when no
   * config has been written yet, and the installer supplies a default — this
   * module is loaded by the renderer, which has no `process.arch` to build one
   * from.
   */
  readonly buildbotUrl: string | null
}

/**
 * The folders a self-test sandbox gives one emulator, all below the test home.
 *
 * On the device the self-test starts real emulators beside the owner's own
 * setup, so everything an emulator would write — its settings, its data, its
 * saves and states — has to land here rather than in the owner's folders.
 * `bios` holds the sandbox's own copies of the owner's BIOS files, so a write
 * beside them never reaches the owner's.
 */
export interface SandboxFolders {
  readonly root: string
  readonly config: string
  readonly data: string
  readonly saves: string
  readonly states: string
  readonly bios: string
}

/** What a descriptor is told when asked how to keep one launch inside a sandbox. */
export interface SandboxContext {
  /** ES-DE system of the game about to start. */
  readonly system: string
  /** How the emulator was installed; a recipe can differ by kind. */
  readonly installKind: ResolvedInstall['kind']
  /**
   * The install's own path. An emulator that switches to a portable layout
   * when a marker file sits beside its program would leave the sandbox, so its
   * recipe looks there first.
   */
  readonly installRef: string
  /**
   * `installRef` with every link followed, and the same when it is no link.
   * A program usually finds the files beside it through this path, so a
   * recipe looks for a marker beside both.
   */
  readonly installTarget: string
  /**
   * The way of running the system the launch asks for (a `LaunchVariant`'s
   * id), or undefined for the emulator's own choice.
   */
  readonly variant?: string
  readonly folders: SandboxFolders
  /**
   * The owner's own install, to read from and never to write: where a recipe
   * finds what the sandbox borrows rather than holds, such as RetroArch's
   * cores. `dataDir` is the owner's data root for this install, as the probe
   * found it.
   */
  readonly owner: Omit<CoreContext, 'system'> & { readonly dataDir: string | null }
}

/**
 * How to start an emulator so that it reads and writes only its sandbox.
 *
 * `XDG_CONFIG_HOME`, `XDG_DATA_HOME` and the other XDG roots are always pointed
 * into the sandbox by the self-test, so a recipe names only what an emulator
 * reads from somewhere else: a command-line option such as Dolphin's user
 * folder, or a config file it is given on the command line, which goes in
 * `files` and is written before the start.
 */
export interface SandboxRecipe {
  /** Placed right after the program, before the game's own arguments. */
  readonly args: readonly string[]
  /** Merged over the XDG roots and the descriptor's own `env`. */
  readonly env: Readonly<Record<string, string>>
  /**
   * Variables removed from the environment the emulator inherits, for an
   * emulator that lets one override a folder its config names. The XDG roots
   * are never removed.
   */
  readonly unset: readonly string[]
  /**
   * Files of the owner's the emulator cannot start without, such as
   * RetroArch's core: a start without one fails for a reason the launch check
   * did not set out to test, so it is skipped instead.
   */
  readonly needs: readonly string[]
  /**
   * Folders outside the sandbox the emulator makes on every start, whatever
   * its config and environment say, such as RetroArch's temporary folder. The
   * self-test removes each one afterwards if it was not there before and is
   * still empty; see `clearStrays`.
   */
  readonly strays: readonly string[]
  /**
   * Where in the sandbox the copies of the owner's BIOS files go, for an
   * emulator that reads them from a folder of its own it cannot be told about,
   * such as Eden's keys. Null for `folders.bios`.
   */
  readonly bios: string | null
  /**
   * The emulator cannot start a game without a BIOS dump of its own, such as
   * a console's: a start with none would stop at the emulator's own error, so
   * the launch check is skipped as `missing-bios` when no file of the owner's
   * reached the sandbox's BIOS folder.
   */
  readonly needsBios: boolean
  /** Written whole before the start; `path` is relative to `folders.root`. */
  readonly files: readonly { readonly path: string; readonly content: string }[]
}

interface EmulatorFields {
  // -- identity ------------------------------------------------------------------

  readonly id: EmulatorId
  readonly name: string
  readonly dispatch: EmulatorDispatch

  // -- finding and installing it -------------------------------------------------

  readonly install: readonly InstallSpec[]
  /**
   * The name of ES-DE's `<emulator>` find rule for this program, when there is
   * one. armadaOS's store installs where those rules look, so the rule is tried
   * before `install` and finds the copy ES-DE itself would launch.
   */
  readonly findRule: string | undefined
  /**
   * The project's own page: where the program comes from, what it is, and how
   * to set it up by hand.
   *
   * Carried by every emulator, not only the ones RomMix cannot install. For
   * those it is the whole answer — "not installed" with an address beats "not
   * installed" and a dead end — and for the rest it is still the one thing a
   * settings row can offer someone who wants to know what they are looking at.
   */
  readonly homepage: string | undefined

  // -- what it runs --------------------------------------------------------------

  /**
   * ES-DE systems this emulator runs.
   *
   * Always a concrete list, even for a frontend that resolves the emulator
   * itself: "it decides for itself" reads as "everything", and RetroDECK ships
   * no Switch emulator, so a Switch ROM sent to it fails at launch. A list that
   * can be wrong and corrected beats a claim that cannot be checked.
   */
  readonly systems: readonly string[]
  /**
   * The ways this emulator can run a system. Absent, or one entry, means there
   * is nothing to ask about.
   */
  variants: ((system: string) => readonly LaunchVariant[]) | undefined

  // -- where its files go --------------------------------------------------------

  /**
   * True when the emulator owns a folder layout that RomMix has to discover
   * rather than create — which also means it is unusable until the emulator
   * has been run at least once and that layout exists.
   */
  readonly ownsLibrary: boolean
  /**
   * True when this emulator's game list reads one directory and does not
   * descend into it.
   *
   * A multi-file game is normally unpacked into a folder of its own, which
   * keeps a disc set together and is what ES-DE and RetroDECK expect. Eden
   * scans its game directories flat, so a game in a subfolder is simply not
   * there as far as it is concerned — the same failure as the missing
   * extension, and just as invisible from RomMix, which would go on reporting
   * the game as downloaded and playable.
   *
   * Such an emulator gets every file loose in the system folder instead.
   */
  readonly flatLibrary: boolean
  /**
   * True when this emulator sees games only in folders it has been given.
   *
   * Eden's Game Directories, shadPS4's install folders: the emulator ships
   * with no library, so the first thing a fresh install asks for is a folder,
   * and the setup notes say which one. A folder that does not exist yet cannot
   * be chosen in a file dialog — so RomMix makes the system folders under
   * `dirs.roms` when it installs one of these, and the answer is there to be
   * given.
   *
   * False where the emulator brings its own tree, and false for one that opens
   * a game from anywhere it is pointed at: a folder for every system RetroArch
   * *might* run is dozens of empty directories nobody asked for.
   */
  readonly needsRomFolders: boolean

  // -- saves ---------------------------------------------------------------------

  /**
   * Where this emulator keeps the save data for one game.
   *
   * A question rather than a declaration, because the answer depends on things
   * a table cannot hold: which core RetroArch last loaded, which of RetroDECK's
   * bundled emulators ES-DE will hand the system to, which Switch profile owns
   * a save. See `savepaths.ts` for what the answer means and what the
   * descriptor is allowed to look at while producing it.
   */
  saves(ctx: SaveContext): SavePaths

  // -- bios ----------------------------------------------------------------------

  /**
   * Where this emulator wants one BIOS file copied — see `BiosTarget`.
   *
   * Absent means `paths.bios` itself takes everything, which is what a BIOS
   * folder normally is and is why most descriptors leave it undefined. Asked
   * per file rather than declared per emulator because the answer varies
   * within one: Eden takes `prod.keys` into its `keys/` folder and cannot take
   * a firmware dump at all, and RetroDECK's answer depends on which of its
   * bundled components ES-DE hands the system to — `bios/` for a libretro core,
   * `bios/dc/` for Flycast, `saves/gc/dolphin/EU/` for a GameCube IPL.
   *
   * A question rather than a table for the same reason `saves` is one: the
   * answer is in the emulator's own data, and a copy of its conclusions here
   * goes stale on its next release.
   */
  readonly bios: ((ctx: BiosContext) => BiosTarget) | undefined
  /**
   * What to tell the user about files that had to be staged rather than
   * installed. Shown on the BIOS screen beside the folder they went to.
   *
   * A catalogue key, not a sentence — see `Text` in `@shared/i18n`. A descriptor
   * is a pure function of an install and has no language to write one in.
   */
  readonly biosStagingNote: Text | undefined

  // -- cores ---------------------------------------------------------------------

  /**
   * The core this game needs, for an emulator that loads its emulation rather
   * than containing it.
   *
   * Beside `bios` because it is the same kind of obligation — a file that has
   * to be in place before the game will start — and the same kind of answer: a
   * question per game, because which core runs a system is not something a
   * single value per emulator can hold.
   *
   * Only standalone RetroArch answers. RetroDECK and EmuDeck run libretro cores
   * too, but both ship the cores with the distribution, so there is never one
   * missing for RomMix to fetch. Null means no core is mapped to this system —
   * the same condition `launch` returns null for.
   */
  readonly core: ((ctx: CoreContext) => RequiredCore | null) | undefined

  // -- what the user has to do themselves ----------------------------------------

  /**
   * Steps the user has to perform inside the emulator itself, which RomMix can
   * neither do nor verify from outside.
   *
   * Not documentation for its own sake: each one is a thing that, left undone,
   * makes RomMix look broken — the game is downloaded and RomMix says so, but
   * the emulator's own list is empty, or the game starts unpatched. Saying so
   * once, where the game is, is the difference between a setup step and a bug
   * report.
   *
   * Catalogue keys, as `biosStagingNote` is.
   */
  readonly setupNotes: readonly Text[]

  // -- running it ----------------------------------------------------------------

  /**
   * Environment the emulator needs in order to start, merged over RomMix's own.
   * For things the emulator will not do for itself — not for tuning.
   */
  readonly env: Readonly<Record<string, string>> | undefined
  /**
   * argv to start the emulator on its own, for the Run button.
   *
   * Only needed where that is not simply `exec`. A `scripts` install has no one
   * program to start — EmuDeck is a folder of launchers, and the thing to open
   * is the configurator that put them there, which is what the button is for:
   * the setup RomMix cannot do, including installing the emulator behind a
   * launcher it reported as missing.
   *
   * `home` is given because that program need not be anywhere below
   * `installRef`, and for EmuDeck it is not.
   */
  open:
    ((ctx: { exec: readonly string[]; installRef: string; home: string }) => string[]) | undefined
  /** argv to start this game, or null when the emulator cannot run the system. */
  launch(ctx: LaunchContext): string[] | null
  /**
   * How the self-test keeps this emulator inside a sandbox — see
   * `SandboxRecipe`.
   *
   * Undefined, or null for one context, means the emulator cannot be kept out
   * of the owner's folders, and the self-test does not start it at all: a
   * launch check that is skipped costs a result, one that ran against the
   * owner's settings and saves costs the owner's trust.
   */
  readonly sandbox: ((ctx: SandboxContext) => SandboxRecipe | null) | undefined

  /**
   * Files of RomMix's own the launch reads, such as a config appended to the
   * emulator's, written fresh before every launch so the emulator's own files
   * are never edited to get the behaviour RomMix needs.
   */
  readonly launchFiles: ((ctx: LaunchFilesContext) => readonly LaunchFile[]) | undefined

  /**
   * What a session of this system gives the emulator (see `SessionSetting`),
   * which `launch` or `launchFiles` passes on from `LaunchContext.session`, or
   * which go into `sessionIni`. Undefined for an emulator that takes none; a
   * descriptor that declares them has to pass every one of them on.
   */
  readonly sessionSettings:
    | ((
        ctx: Pick<LaunchContext, 'system' | 'variant'>,
        player?: LaunchFilesContext['player']
      ) => readonly SessionSetting[])
    | undefined

  /**
   * The settings of a session this launch leaves out, from what the player's
   * own install says, such as core options RetroAchievements' hardcore mode
   * forbids while the player has it on (M7-11). The descriptor leaves them
   * out of what it passes on too; the launcher tells the player. Undefined
   * for an emulator that never leaves one out.
   */
  readonly sessionHeldBack: ((ctx: LaunchFilesContext) => readonly SessionSetting[]) | undefined

  /**
   * The emulator's own settings file that takes this launch's
   * `sessionSettings`, for an emulator that reads its settings from nowhere
   * else: no command line for them and no file to append. Each key is
   * journalled before it is set and put back when the session ends, or as
   * Galleon next starts when the session never reached its end. Null for a
   * launch whose settings go on its command line instead, as a manager's
   * launcher for an emulator that takes them there (ADR 0021). `configHomeSet`
   * distinguishes an explicit XDG_CONFIG_HOME (including Flatpak's) from
   * the usual fallback to .config. The self-test uses its own sandbox files,
   * never the player's. Undefined for an emulator that never takes one.
   */
  readonly sessionIni:
    | ((
        ctx: Pick<LaunchContext, 'system' | 'variant'> & { configHomeSet?: boolean }
      ) => SessionIniSpec | null)
    | undefined

  /**
   * The log a launch has the emulator write into `launcherDir` (its
   * `launchFiles` turn it on), read once the emulator has exited for what the
   * player should hear about, such as a shader that failed to load and left
   * the game running without one. Undefined for an emulator whose log is not
   * read.
   */
  readonly launchLog: LaunchLog | undefined

  /**
   * The names of the pads the emulator says it opened, from one line of what
   * it printed during a session. Galleon keeps them in its own store and
   * hands them to later launches as `LaunchFilesContext.padNames`, for an
   * emulator that keeps a file per pad. Undefined for an emulator whose
   * output is not read for pads.
   */
  readonly padNamesFromOutput: ((line: string) => readonly string[]) | undefined

  /**
   * Whether one line of the emulator's output says it gave a pad its own
   * default layout because no file for that pad was found, so a session's
   * per-pad file was not the one read. Read by the self-test's
   * `pads.<emulator>` check, which needs `padNamesFromOutput` as well.
   * Undefined for an emulator whose output is not read for pads.
   */
  readonly padDefaultedFromOutput: ((line: string) => boolean) | undefined

  /**
   * Keys of the emulator's own settings that a launch needs, set in the file
   * it already has before every launch. A file that is not there is left
   * missing rather than started fresh.
   */
  readonly settingsEdits:
    ((ctx: Pick<LaunchContext, 'system' | 'variant'>) => readonly SettingsEdit[]) | undefined

  /**
   * Files a game carries that this emulator reads from a folder of its own
   * rather than from beside the game, such as DLC on a memory stick. They are
   * copied there under the game's own folder and removed with the game.
   */
  readonly extras: GameExtras | undefined

  /**
   * Commands the running emulator takes from Galleon as datagrams, where its
   * sandbox turns them on (see `EmulatorCommands`).
   */
  readonly commands: EmulatorCommands | undefined
}

/** What Galleon may ask of a running emulator. */
export type EmulatorAction = 'next-disc'

/**
 * Commands a running emulator listens for on a UDP port.
 *
 * Galleon sends them only to loopback. The emulator's listener may answer on
 * every interface, so only the sandbox recipe turns it on, for the
 * self-test's own run, never a player's launch. An action can take several
 * datagrams, sent in order.
 */
export interface EmulatorCommands {
  readonly port: number
  readonly actions: Readonly<Partial<Record<EmulatorAction, readonly string[]>>>
  /** Send one datagram from inside a Flatpak's private network namespace. */
  readonly flatpakCommand?: (datagram: string, host: string, port: number) => string[]
  /**
   * Where the sandboxed emulator says what an action did, for the self-test
   * to read: its log file, relative to the sandbox's root, which its sandbox
   * recipe has it write, and per action a regular expression for the line
   * that confirms it. For `next-disc` the expression's first two groups are
   * the disc now in the tray and how many there are, counted from one.
   */
  readonly log:
    | {
        readonly file: string
        readonly confirms: Readonly<Partial<Record<EmulatorAction, string>>>
      }
    | undefined
}

/**
 * Where a game's extras go: `dir/<folder>/<file>`.
 *
 * `folder` says what names the game's folder, since the emulator finds the
 * extras by it and nothing else:
 *
 *  - `psp-title-id`: the title id in the disc's `PARAM.SFO`, which is the
 *    folder a PSP looks for a game's DLC in. It has to be the id of this very
 *    release, so it is read from the disc rather than guessed from its name.
 */
export interface GameExtras {
  /** The extensions that make a file an extra, lower case, with the dot. */
  readonly extensions: readonly string[]
  /** The folder the games' folders go in, resolved as `dirs` are. */
  readonly dir: DirSpec
  readonly folder: 'psp-title-id'
}

/**
 * Where this emulator's folders come from, which is one answer and not two.
 *
 * Either RomMix resolves path templates against the install it found, or the
 * emulator wrote the layout down itself because the user chose where it goes —
 * and templates cannot express a path that lives on somebody's disk. The probe
 * consults `layout` first and never reads `dirs` when it is there, so a
 * descriptor carrying both is a set of templates that quietly do nothing.
 *
 * Both names are still spelled out either way, as every other field is: the
 * emulator that declares no templates says so with an empty `dirs`.
 */
export type PathSource =
  | {
      /**
       * Path templates, resolved against whichever install was found.
       *
       * `roms` is where this emulator's games are written, and every emulator
       * declares one — the same rule saves follow. It is deliberately not a
       * single shared library: a game placed in the tree its emulator already
       * scans is still there when that emulator is started on its own, which a
       * central RomMix-only folder would quietly prevent.
       */
      readonly dirs: Partial<Record<keyof EmulationPaths, DirSpec>>
      readonly layout: undefined
    }
  | {
      readonly dirs: Record<string, never>
      readonly layout: LayoutDiscovery
    }

/**
 * An emulator entry: everything above, plus where its folders come from.
 *
 * The fields are declared in `EmulatorFields` and the pair in `PathSource`,
 * because the pair is a choice between two shapes rather than two independent
 * fields — see `PathSource`.
 */
export type EmulatorDescriptor = EmulatorFields & PathSource

/** A descriptor plus what probing the machine found out about it. */
export interface EmulatorState {
  id: EmulatorId
  name: string
  dispatch: EmulatorDispatch
  /** Installed, and usable right now. */
  available: boolean
  install: ResolvedInstall | null
  paths: EmulationPaths
  /**
   * The emulator's own config and data roots for the install that was found —
   * inside `~/.var/app/<id>/` for a flatpak, the XDG roots otherwise.
   *
   * Not part of `paths`, which holds the emulation directories a frontend
   * records for itself. Save resolution needs both and neither implies the
   * other: RetroDECK keeps its library at `~/retrodeck` and the `retroarch.cfg`
   * governing where libretro saves land inside its flatpak tree.
   */
  configDir: string | null
  dataDir: string | null
  /** Why it is not available, phrased for the diagnostics panel. */
  unavailableReason: string | null
}
