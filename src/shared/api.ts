import type {
  ConflictChoice,
  BiosPlatform,
  BiosReport,
  BiosSyncResult,
  ConnectionStatus,
  DiagnosticsReport,
  DriveSpace,
  PerfState,
  PowerHint,
  PerfSummary,
  PowerAction,
  DownloadItem,
  InstalledRom,
  LibraryFolderChange,
  LibraryFolderChoice,
  LibraryMovePlan,
  LibraryMoveResult,
  LaunchChoice,
  LaunchResult,
  LibrarySyncResult,
  RommCollection,
  RommVirtualCollection,
  RommPlatform,
  RommRom,
  RommRomPage,
  SteamGameEntry,
  RomQuery,
  RomUserStatus,
  EmulatorAsset,
  EmulatorInstallProgress,
  EmulatorRelease,
  EmulatorState,
  RootLocation,
  StartOnBoot,
  UpdateStatus,
  SaveAsset,
  SaveDeleteScope,
  SavePushPreview,
  SavesUploadState,
  SavesWaiting,
  SaveSyncResult,
  Settings,
  StockLibraryOffer,
  AuthMode,
  WatchEnded,
  WatchPlayAnswer
} from './types/index.ts'
import type { GameFile } from './gamefiles.ts'
import type { PairingPoll, PairingStarted } from './pairing.ts'

/** What `keyboard.osk` asks the page to open: which typing, on which layout. */
export interface KeyboardPreview {
  name: 'search' | 'address'
  layout: 'text' | 'url' | 'number'
}

/** Payload for `server:connect`. */
export interface ConnectPayload {
  baseUrl: string
  mode: AuthMode
  username?: string
  password?: string
  /** A long-lived `rmm_...` client token, when mode is 'token'. */
  token?: string
}

/** Under a Steam overlay Galleon is visible, but the pad belongs to Steam. */
export type FocusState = 'foreground' | 'overlay' | 'background'

/**
 * What has the screen, emitted on `running:state` so the UI can put an overlay
 * in front of it.
 *
 * Not `GameState`: a game is the usual answer but not the only one — an
 * emulator opened on its own from the Emulators page is in front of RomMix in
 * exactly the same way, and the overlay exists for that fact rather than for
 * the game.
 */
export interface RunningState {
  running: boolean
  romId: number | null
  /**
   * The emulator's name when it was started on its own, with no game — the Run
   * button on the Emulators page — and null when a game is what is running.
   *
   * Both need the same overlay for the same reason: something else has the
   * screen and RomMix is behind it. Without one, starting an emulator to add a
   * ROM folder left the user inside it with nothing of RomMix's on screen and
   * no way back short of closing the emulator by hand.
   */
  emulator?: string | null
  /**
   * What the launch is doing while the emulator is not up yet, ready to show,
   * or null once it is running.
   *
   * A launch is normally instant enough to need no commentary. Installing a
   * missing libretro core is the exception: it is a download of several
   * megabytes between pressing Play and anything appearing, and without a word
   * about it the front end looks hung at precisely the moment it is doing the
   * work that stops the game from failing to start.
   */
  stage?: string | null
  /**
   * The name of the Steam game Galleon handed to Steam, or null.
   *
   * Steam runs it, so nothing tells Galleon when it ends: the overlay stays up
   * until the player says they are back (`running.stop`), and saying so never
   * touches Steam's game. See `SteamSession`.
   */
  steam?: string | null
}

/** Progress of a libretro core download, while a launch waits on it. */
export interface CoreProgress {
  /** The core's own name, e.g. `Mupen64Plus-Next`. */
  core: string
  receivedBytes: number
  /** Zero when the server declares no length. */
  totalBytes: number
}

/** Emitted while a long "check everything" pass is running. */
export interface SyncProgress {
  checked: number
  total: number
}

/** Emitted while BIOS files are being fetched. */
export interface BiosProgress {
  /** Files finished so far, and how many this run is fetching. */
  done: number
  total: number
  /** The file arriving now. */
  fileName: string | null
  /**
   * The console it belongs to.
   *
   * A BIOS file name says nothing on its own — `bios7.bin` and `prod.keys` are
   * equally opaque unless you already know them — so the dialog names the
   * console the same way the rest of this screen does, mark and all.
   */
  platform: { name: string; slug: string; system: string | null } | null
  /**
   * How much of that file is here.
   *
   * `totalBytes` is zero where neither the response nor RomM's own record says
   * how big it is, which is the screen's cue to report what has arrived rather
   * than draw a bar that cannot move.
   */
  receivedBytes: number
  totalBytes: number
}

/**
 * Emitted while a save transfer the user asked for is running.
 *
 * The two directions can say different things about themselves, and the screen
 * draws whichever is on offer rather than pretending both are.
 */
export interface SaveProgress {
  romId: number
  direction: 'pull' | 'push'
  /** The file on the wire, or null before the first one is chosen. */
  fileName: string | null
  /** Files moved so far. */
  done: number
  /**
   * How many files the run will move, or null where that is not yet known.
   *
   * A push settles its list before the first byte, so it can be counted. A pull
   * cannot: what the server offers is weighed one file at a time — a copy this
   * device already holds is skipped without being fetched — so a total taken
   * from the server's list would be a bar that stops half way on a run that
   * did everything it had to.
   */
  total: number | null
  /**
   * How much of that file has arrived. Zero for a push, which hands the file to
   * `fetch` whole and is told nothing until the server answers.
   */
  receivedBytes: number
  totalBytes: number
}

/**
 * The surface exposed to the renderer on `window.rommix`.
 * Every method crosses the context bridge and is therefore asynchronous.
 */
export interface RomMixBridge {
  server: {
    status(): Promise<ConnectionStatus>
    connect(payload: ConnectPayload): Promise<ConnectionStatus>
    disconnect(): Promise<void>
    startPairing(baseUrl: string): Promise<PairingStarted>
    pollPairing(deviceCode: string, baseUrl: string): Promise<PairingPoll>
    /** Stock RomMix's sign-in to offer, while no server is set; null when there is none. */
    rommixOffer(): Promise<{ baseUrl: string } | null>
    /** Sign in with stock RomMix's sign-in, its files only read. */
    importRommix(): Promise<ConnectionStatus>
    /**
     * Every change in whether RomM is reachable, pushed rather than asked for.
     *
     * This is what makes offline a mode rather than a failure: a handheld
     * carried out of range asks the server nothing, so nothing would ever
     * notice — and the interface has to put a different set of screens up when
     * it happens, and take them down again when the network comes back.
     */
    onStatus(listener: (status: ConnectionStatus) => void): () => void
  }
  library: {
    platforms(): Promise<RommPlatform[]>
    collections(): Promise<RommCollection[]>
    /** The shelves RomM derives from metadata. Empty where the server has none. */
    virtualCollections(): Promise<RommVirtualCollection[]>
    /**
     * How many games each of these platforms holds under a search term, keyed
     * by platform id. A platform the server did not count is absent.
     */
    platformCounts(platformIds: number[], search: string): Promise<Record<number, number>>
    roms(query: RomQuery): Promise<RommRomPage>
    rom(id: number): Promise<RommRom>
    /**
     * Seconds this game has been played, added up over every session RomM
     * holds for it — this machine's and every other device's alike.
     */
    playTime(romId: number): Promise<number>
    /** Whether this game is in the user's favourites on RomM. */
    favourite(romId: number): Promise<boolean>
    /** Put it in or take it out; resolves to the state it ended up in. */
    setFavourite(romId: number, favourite: boolean): Promise<boolean>
    /** How far through the game the user says they are. Null clears it. */
    setStatus(romId: number, status: RomUserStatus | null): Promise<void>
    /**
     * Put a game in one of the user's own collections, or take it out.
     *
     * Membership is read from `collections()`, which carries every collection's
     * `rom_ids`, so there is no per-game question to ask the server.
     */
    setCollection(romId: number, collectionId: number, member: boolean): Promise<void>
    installed(): Promise<InstalledRom[]>
    /**
     * Every file of an installed game, with the size it has on this disk.
     * Empty for a game that is not installed.
     */
    files(romId: number): Promise<GameFile[]>
    /** The folders the library can be moved to, the one in use marked. */
    folders(): Promise<LibraryFolderChoice[]>
    /** What moving the library to that folder would carry; nothing moves. */
    planMove(libraryRoot: string): Promise<LibraryMovePlan>
    /**
     * Move the games, then the library. The folder changes only once every
     * game is there; a move that stops part-way can be asked for again.
     */
    move(libraryRoot: string): Promise<LibraryFolderChange>
    /**
     * Stock RomMix's games, from before Galleon, when there are any for the
     * server signed in to: how many are not in the index, and what moving them
     * into the library would carry.
     */
    stock(): Promise<StockLibraryOffer | null>
    /** Record stock RomMix's games where they are; how many were. */
    adoptStock(): Promise<number>
    /** Adopt stock RomMix's games, then move them into the library. */
    moveStock(): Promise<LibraryMoveResult>
    /**
     * Check every ROM on the server against the disk: forget what has been
     * deleted, adopt what is there. Slow by design, so it is a button.
     */
    sync(): Promise<LibrarySyncResult>
    onSyncProgress(listener: (progress: SyncProgress) => void): () => void
    /** The installed list changed — a download finished, or a ROM was adopted. */
    onInstalledChanged(listener: (installed: InstalledRom[]) => void): () => void
    /** ROMs found already on disk rather than downloaded. */
    onAdopted(listener: (entries: InstalledRom[]) => void): () => void
  }
  saves: {
    /**
     * Every save and state this game has, on RomM and on this device, one row
     * per file name with a sync state each.
     */
    list(romId: number): Promise<SaveAsset[]>
    /**
     * Which games have saves on this device that RomM has not been given.
     *
     * Recomputed on every call against RomM as it is now, so a game with
     * nothing left outstanding drops off the list rather than lingering.
     */
    waiting(): Promise<SavesWaiting[]>
    /** The same list, pushed whenever it changes. */
    onWaiting(listener: (waiting: SavesWaiting[]) => void): () => void
    /**
     * The games a reconnection sent the saves for, on its own.
     *
     * Raised only when something moved. The counterpart to `onWaiting`, which
     * is what it would not send on its own — and which is shown on the game
     * rather than announced.
     */
    onSent(listener: (romIds: number[]) => void): () => void
    /**
     * Whether every save this boot produced is on RomM: what Home shows, so
     * the player knows whether it is safe to restart into another system.
     */
    uploadState(): Promise<SavesUploadState>
    /** The same, pushed whenever it changes. */
    onUploadState(listener: (state: SavesUploadState) => void): () => void
    /**
     * How a pull or a push is getting on, while it runs.
     *
     * Only the transfers asked for by hand raise it: the automatic pass around
     * a launch has the launch curtain in front of it, which is already saying
     * what is happening.
     */
    onProgress(listener: (progress: SaveProgress) => void): () => void
    /** Fetch newer remote saves now, ignoring the automatic-sync preference. */
    pull(romId: number): Promise<SaveSyncResult>
    /** Send every local save for this game to RomM, not only this session's. */
    push(romId: number): Promise<SaveSyncResult>
    /**
     * The same list `push` would send, without sending it — for the
     * confirmation dialog behind the `confirmSavePush` setting.
     */
    pushPreview(romId: number): Promise<SavePushPreview>
    /**
     * Send exactly the files a confirmation dialog approved, by local path.
     *
     * Also how the automatic push completes: when confirmation is on, the
     * launch result carries the session's files instead of uploading them.
     */
    pushSelected(romId: number, paths: string[]): Promise<SaveSyncResult>
    /**
     * Settle one conflict: keep this device's file over RomM's, or RomM's copy
     * over this device's. Skipping is not a call. See `ConflictChoice`.
     */
    resolve(romId: number, choice: ConflictChoice): Promise<SaveSyncResult>
    /**
     * Delete one asset from one end of the sync — this device, or RomM.
     *
     * `id` is RomM's, or null for a file only this device has — which is what
     * `fileName` identifies, since such a row has no server id to name it by.
     * Rejects when the named end does not hold the file.
     */
    remove(
      romId: number,
      kind: 'save' | 'state',
      id: number | null,
      fileName: string,
      scope: SaveDeleteScope
    ): Promise<void>
  }
  bios: {
    /** Per platform: what is needed, what the server holds, what is in place. */
    list(): Promise<BiosReport>
    /** One platform's row, cheap enough for a game page. Null when unknowable. */
    platform(platformId: number): Promise<BiosPlatform | null>
    /**
     * `confirmedUnverified` is the player's answer for a file RomM has not
     * verified; without it such a file is refused. See `biosInstallStep`.
     */
    install(firmwareId: number, confirmedUnverified?: boolean): Promise<string>
    /**
     * Install every BIOS file the server holds that is not already in place —
     * for one platform, or for the whole library when no platform is named.
     */
    syncAll(platformId?: number | null): Promise<BiosSyncResult>
    onProgress(listener: (progress: BiosProgress) => void): () => void
  }
  downloads: {
    list(): Promise<DownloadItem[]>
    start(romId: number): Promise<DownloadItem>
    /**
     * Start a waiting transfer now, interrupting whatever is on the wire and
     * letting it carry on afterwards. See `DownloadManager.promote`.
     */
    promote(romId: number): Promise<void>
    /**
     * Stop a transfer, keeping what has arrived so it can be finished later.
     * `start` is what resumes it. See `DownloadState`.
     */
    pause(romId: number): Promise<void>
    /** Stop it and throw away the part that arrived. */
    cancel(romId: number): Promise<void>
    clearFinished(): Promise<void>
    uninstall(romId: number): Promise<void>
    onUpdate(listener: (items: DownloadItem[]) => void): () => void
  }
  game: {
    /**
     * The ways this game can be run, and whether the user has already chosen.
     * Fewer than two options means there is nothing to ask about.
     */
    variants(romId: number): Promise<LaunchChoice>
    /** `variant` is remembered for the platform once passed. */
    launch(romId: number, variant?: string): Promise<LaunchResult>
  }
  /** The Steam games installed on this machine, started through Steam itself. */
  steam: {
    games(): Promise<SteamGameEntry[]>
    /** Hand the game to Steam; the overlay goes up for it. */
    launch(appid: string): Promise<void>
  }
  /** A Jellyfin item played full screen in mpv, one at a time. */
  watch: {
    /** Starts nothing unless it answers `started`; `resumeSeconds` is where the server says it resumes. */
    play(itemId: string, resumeSeconds: number): Promise<WatchPlayAnswer>
    /** Stops what is playing; where it stopped comes on `onEnded`. */
    stop(): Promise<void>
    /** Told once per playback, after Galleon has the screen again. */
    onEnded(listener: (end: WatchEnded) => void): () => void
  }
  /**
   * Whatever is in front of RomMix, and the way to close it.
   *
   * Its own namespace rather than part of `game`, because neither member is
   * about a game: an emulator opened to change a setting in raises the same
   * state and is closed by the same call.
   */
  running: {
    /** Ask it to quit, and let it save. */
    stop(): Promise<void>
    /**
     * Close it outright, losing whatever it has not written.
     *
     * The way out of an emulator that will not answer: one that raises its own
     * confirmation dialog off-screen, or has hung. Offered only after `stop`
     * has been given time to work.
     */
    forceStop(): Promise<void>
    onState(listener: (state: RunningState) => void): () => void
  }
  focus: {
    /**
     * Whether Galleon has the screen. Told on each change only: until the
     * first, it has. While another app has it the renderer's loops sleep.
     */
    onState(listener: (state: FocusState) => void): () => void
  }
  updates: {
    /** What RomMix knows about its own version right now. */
    status(): Promise<UpdateStatus>
    /** Ask GitHub now, whatever the policy says. */
    check(): Promise<UpdateStatus>
    /** Fetch the new image and put it beside the running one. */
    download(): Promise<UpdateStatus>
    /** Restart into the version already downloaded. Never happens on its own. */
    restart(): Promise<void>
    /**
     * Go back to the build kept from before the last update, while
     * `UpdateStatus.rollback` offers it. Ends this run.
     */
    goBack(): Promise<void>
    /** Turn the offer to go back down, and stay on this build. */
    keepBuild(): Promise<UpdateStatus>
    /**
     * Every state the update passes through, checks and downloads included.
     *
     * This is what makes a new version a notification: the check runs on a
     * timer in the main process, so without it the news would only ever reach
     * someone who opened Settings.
     */
    onStatus(listener: (status: UpdateStatus) => void): () => void
  }
  system: {
    settings(): Promise<Settings>
    updateSettings(patch: Partial<Settings>): Promise<Settings>
    /**
     * What the last probe found, without probing again — see the
     * `emulators:states` handler.
     */
    emulatorStates(): Promise<EmulatorState[]>
    /** Releases RomMix could install for an emulator that ships as a download. */
    emulatorReleases(id: string): Promise<EmulatorRelease[]>
    /** Download an asset and adopt it as that emulator's executable. */
    installEmulator(id: string, asset: EmulatorAsset): Promise<string>
    /** Install an emulator that ships as a flatpak, from Flathub. */
    installEmulatorFlatpak(id: string): Promise<void>
    /** Start an emulator on its own, so it can be set up. Returns the command. */
    runEmulator(id: string): Promise<string>
    onInstallProgress(listener: (progress: EmulatorInstallProgress) => void): () => void
    diagnostics(): Promise<DiagnosticsReport>
    /** Write a problem report into the root's `reports/` folder and return its path. */
    report(): Promise<string>
    /**
     * How much room is left on each drive downloads go to.
     *
     * Separate from `diagnostics`, which answers the same question among a
     * dozen others and pays for a probe of every emulator on the machine to do
     * it. See the `system:drives` handler.
     */
    drives(): Promise<DriveSpace[]>
    root(): Promise<RootLocation>
    /** Repoint RomMix's folder, copying the configuration across. Needs a restart. */
    setRoot(path: string): Promise<RootLocation>
    restart(): Promise<void>
    startOnBoot(): Promise<StartOnBoot>
    /** Turn Start on boot on or off; a refusal rejects, with the reason in words. */
    setStartOnBoot(on: boolean): Promise<StartOnBoot>
    /**
     * Turn a RomM asset path into a URL the renderer can point at.
     *
     * Covers, screenshots and console icons go in an `<img>`; a game's manual is
     * a PDF and goes in a frame. Both are the same authenticated protocol.
     */
    assetUrl(path: string | null): string | null
    toggleFullscreen(): Promise<boolean>
    quit(): Promise<void>
    /**
     * What the machine can be asked to do with itself: sleep, restart, turn
     * off. Empty where there is nothing to ask — see `powerActions`.
     */
    powerActions(): Promise<PowerAction[]>
    power(action: PowerAction): Promise<void>
    /**
     * Whether Steam's Game Mode is the session, where quitting goes back to
     * Steam. See `inGameMode`.
     */
    gameMode(): Promise<boolean>
    /**
     * Whether the power profile hint is due, which also records the profile
     * read as seen. See `decidePowerHint`.
     */
    powerHint(): Promise<PowerHint>
    /** The refresh rate and power state the performance overlay shows. */
    perfState(): Promise<PerfState>
    /** Write one screen's frame statistics to the log. */
    perfSummary(summary: PerfSummary): Promise<void>
    /** Open an http(s) address in the desktop's browser. Nothing else is allowed. */
    openExternal(url: string): Promise<void>
    /**
     * Every failed call across this bridge, reported centrally.
     *
     * The renderer turns these into notifications, so a call that fails is
     * always visible even when the code that made it only wanted the value.
     */
    onError(listener: (message: string) => void): () => void
  }
  selfTest: {
    /**
     * The pairing screen to show with a made-up code, or null to put it away.
     * Pushed only by the self-test's `pairing.screen`; see `selftestpairing.ts`.
     */
    onPairingPreview(listener: (pairing: PairingStarted | null) => void): () => void
    /**
     * The quit dialog opened or put away by the self-test's `gamemode.detect`,
     * which reads what it offers and presses nothing.
     */
    onQuitPreview(listener: (open: boolean) => void): () => void
    /**
     * The on-screen keyboard opened over a value of its own, or put away, by
     * the self-test's `keyboard.osk`, which types into it with a scripted pad.
     */
    onKeyboardPreview(listener: (preview: KeyboardPreview | null) => void): () => void
  }
}
