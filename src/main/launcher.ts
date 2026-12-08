import type { ChildProcess } from 'node:child_process'
import { checkedSessionSettings, emulatorById } from '@config/emulators'
import type {
  LaunchFilesContext,
  LaunchProblem,
  ResolvedInstall,
  SessionSetting
} from '@config/emulators'
import type { MessageKey } from '@shared/i18n'
import type { EmulatorState, LaunchResult, RommRom, SavePushPreview } from '@shared/types'
import { spawnEmulator } from './childenv.ts'
import { installCore, missingCore } from './cores.ts'
import { complaint, readExit, stageFor, type ExitReport } from './emulatorexit.ts'
import { processStart } from './emulatorsession.ts'
import { extrasRoot, placeGameExtras } from './gameextras.ts'
import { launcherDir, writeLaunchFiles } from './launchfiles.ts'
import { outputLines } from './outputlines.ts'
import { applySettingsEdits, settingsBackups } from './settingsedits.ts'
import { applyOverlay, overlayJournal, restoreOverlay, sessionIniPath } from './inioverlay.ts'
import { clearLaunchLog, readLaunchProblems } from './launchlog.ts'
import {
  execPrefix,
  killFlatpakApp,
  killProcessTree,
  signalProcessGroup,
  stopFlatpakApp
} from './host.ts'
import { fileSystemEnvironment } from './saveenv.ts'
import { realHome } from './xdg.ts'
import { log } from './log.ts'
import { PlayReporter } from './playtime.ts'
import type { RommClient } from './romm/index.ts'
import type { SaveSync } from './saves.ts'
import { SYNC_TOLERANCE_MS } from './savefiles.ts'
import { bootId } from './savesuploaded.ts'
import type { Store } from './store.ts'
import { inputIdsByName } from './inputdevices.ts'
import { t } from './i18n.ts'

/**
 * Launches a downloaded ROM and waits for it to exit.
 *
 * How to start a given emulator is the descriptor's business: this only
 * resolves the install into an argv prefix and hands it over. Everything
 * around the spawn — pulling saves down first, diffing the save directory
 * afterwards, reporting the session — is the same whichever emulator ran.
 */

interface LaunchOptions {
  rom: RommRom
  romPath: string
  system: string
  emulator: EmulatorState
  /** Which of the emulator's launch variants to use, when it offers several. */
  variant?: string
  /**
   * Told what the launch is doing while the emulator is not up yet.
   *
   * A callback rather than an event sent from here, because the launcher has no
   * window to send to; the caller that raised `running:state` is the one that can
   * put this on screen.
   */
  onStage?: (stage: string | null) => void
}

/**
 * A launch started inside a sandbox rather than from the install as it is.
 * See `Launcher.sandbox`.
 */
export type SandboxedStart =
  | {
      kind: 'run'
      argv: string[]
      /** The whole environment, already derived from Galleon's own. */
      env: Record<string, string>
      cwd: string
      /** Called once the emulator has exited, before its saves are sent. */
      exited: () => void
      /**
       * How Stop and Force reach it, given the group the spawn leads: the
       * sandbox knows which of its processes to ask. Never through flatpak's
       * own list of instances, which would also hold the owner's.
       */
      signal: (group: number, signal: NodeJS.Signals) => void
      /**
       * The sandbox's own folder for the game's extras (see `extrasRoot`),
       * or null when the emulator takes none or the folder would be outside
       * the sandbox. Never the install's, which is the owner's.
       */
      extrasRoot: string | null
    }
  | { kind: 'skip'; reason: string }

/**
 * `onStage`, told only when what it would say changes.
 *
 * A save coming down reports every chunk it receives, and each would otherwise
 * be one more message to the window carrying the same words.
 */
function stageReporter(onStage: LaunchOptions['onStage']): (stage: string | null) => void {
  let last: string | null | undefined
  return (stage) => {
    if (stage === last) return
    last = stage
    onStage?.(stage)
  }
}

/**
 * Ask a running emulator to quit.
 *
 * A flatpak has to be stopped through flatpak: the process spawned here is only
 * a client of it, and a signal to that one reaches nothing.
 *
 * Anything else is asked through its process group, because the process spawned
 * here is usually not the emulator either. See `signalProcessGroup`.
 *
 * Shared by the two things that can have the screen: a game's session, and an
 * emulator started on its own from the Emulators page.
 */
function askToQuit(child: ChildProcess, install: ResolvedInstall | null): void {
  log.info('emulator', 'asking the emulator to quit', {
    pid: child.pid ?? null,
    install: install?.kind ?? null,
    ref: install?.ref ?? null
  })
  // No pid means the spawn never got off the ground, and there is no group.
  const ask = (): void => void (child.pid && signalProcessGroup(child.pid, 'SIGTERM'))
  if (install?.kind !== 'flatpak') return ask()

  void stopFlatpakApp(install.ref).then((stopped) => {
    // No instance was listed — the app is still starting, or it is not running
    // under flatpak's own bookkeeping. Its processes are in the group RomMix
    // spawned all the same, and a close button with one more thing to try beats
    // one that has quietly given up.
    if (!stopped) ask()
  })
}

/**
 * Close it now, whatever state it is in.
 *
 * `askToQuit` sends a request the emulator is free to handle — and free to sit
 * on, which some do: Eden raises its own confirmation dialog, and one opened
 * off-screen or hung never answers it. This is what is left for a direct
 * emulator that will not take the hint.
 *
 * The group, not the process that was spawned: an AppImage's runtime and a
 * launcher script both stand between RomMix and the emulator, and killing one
 * of those leaves the emulator exactly where it was, so the press appears to do
 * nothing. See `signalProcessGroup`.
 *
 * Anything the emulator had not written is lost, which is why nothing calls
 * this until the user has been told so and pressed again.
 *
 * Every way in is tried, rather than the first one that applies. Asking a
 * flatpak to quit falls back to signalling what RomMix spawned where flatpak
 * lists no instance, and the last resort must not have fewer ways to reach the
 * emulator than the polite press before it — least of all on a flatpak that
 * flatpak itself has lost track of, which is the case with nothing else left.
 *
 * The tree after the group for the same reason: the one thing a group does not
 * hold is a process that has called `setsid`, and a walk down from what was
 * spawned still finds that one as long as it is a descendant. The two miss
 * opposite things, and this is the press that cannot afford either.
 */
async function forceQuit(child: ChildProcess, install: ResolvedInstall | null): Promise<void> {
  log.warn('emulator', 'forcing the emulator to close', {
    pid: child.pid ?? null,
    install: install?.kind ?? null,
    ref: install?.ref ?? null
  })
  if (install?.kind === 'flatpak' && (await killFlatpakApp(install.ref))) return
  // No pid means the spawn itself never got off the ground, and there is
  // nothing running to signal.
  if (!child.pid) return
  signalProcessGroup(child.pid, 'SIGKILL')
  await killProcessTree(child.pid)
}

/**
 * How long an emulator started on its own gets to prove it is running.
 *
 * Shorter than `STARTUP_MS`, because nothing is riding on the answer: this is
 * the Run button in Settings, and the user is watching it. A launch has save
 * files to account for and can afford to be careful; this only has to decide
 * whether to say "started" or to repeat what the emulator complained about.
 */
const OPEN_SETTLE_MS = 2500

/**
 * How long a quit waits for the session in progress to be accounted for.
 *
 * Long enough for the emulator to go down and for the push that follows it to
 * reach a server on a home network; short enough that a quit still feels like
 * one when the emulator ignores being closed. See `Launcher.shutdown`.
 */
const SHUTDOWN_GRACE_MS = 8000

/**
 * How long a quit waits again once it has stopped asking and forced the issue.
 *
 * Short, because what it is waiting on is a process that has had a signal it
 * cannot decline and the accounting that follows it — not an emulator making up
 * its mind. Long enough for the push already under way to finish, rather than
 * nothing at all. See `Launcher.shutdown`.
 */
const FORCE_SETTLE_MS = 2000

/**
 * How much of an emulator's output is kept for the failure report.
 *
 * The tail rather than all of it: emulators are chatty — RetroArch logs its
 * whole run — and what a report needs is the last thing it said before it went.
 */
const OUTPUT_TAIL_BYTES = 8000

/**
 * Watch both of a process's streams, and hand back what they have said.
 *
 * Both, because which one carries the reason is not something the emulator
 * agrees with us about: RetroArch logs its whole run — including the `[ERROR]`
 * line naming the fatal problem — to stdout, and reading stderr alone means
 * watching it die and reporting nothing.
 */
function watchOutput(child: ChildProcess, onLine?: (line: string) => void): () => string {
  let output = ''
  const collect = (chunk: Buffer): void => {
    output = (output + chunk.toString()).slice(-OUTPUT_TAIL_BYTES)
  }
  child.stdout?.on('data', collect)
  child.stderr?.on('data', collect)
  // Each stream on its own, so a line one writes is never broken by the other's.
  if (onLine) {
    for (const stream of [child.stdout, child.stderr]) {
      const lines = outputLines(onLine)
      stream?.on('data', lines.write)
      stream?.on('end', lines.end)
    }
  }
  return () => output
}

/**
 * Gathers the pads a descriptor reads from its emulator's output lines, each
 * once in the order first named, or null for an emulator whose output is not
 * read for pads.
 */
function padReader(
  read: ((line: string) => readonly string[]) | undefined
): { onLine: (line: string) => void; names: string[] } | null {
  if (!read) return null
  const names: string[] = []
  return {
    names,
    onLine: (line) => {
      for (const name of read(line)) if (!names.includes(name)) names.push(name)
    }
  }
}

/** What the player is told about each problem a launch's log names. */
const LAUNCH_PROBLEM_NOTICE: Record<LaunchProblem, MessageKey> = {
  'shader-missing': 'launch.shaderMissing',
  'shader-failed': 'launch.shaderFailed'
}

export class Launcher {
  /**
   * An emulator started on its own and still up, so the overlay in front of it
   * has something to close. Null while nothing was opened that way.
   *
   * Separate from `current`: that is a session, with saves to account for and a
   * game to report. This is a program someone opened to change a setting in.
   */
  private opened: { name: string; kill: () => void; forceKill: () => void } | null = null

  /**
   * The session in progress, so a second launch can be refused.
   *
   * Claimed for the whole of `launch`, not just the spawn: a session starts by
   * pulling saves down over the network, and leaving the slot free until the
   * process exists would let a second launch run that pull concurrently and
   * open the same save files. `kill` starts as a request to abandon the session
   * before the emulator is spawned, and becomes a signal to it afterwards.
   */
  private current: {
    romId: number
    /** What the player calls it, for a panel that says what is being played. */
    name: string
    kill: () => void
    /** Close it outright. Null until there is a process to send it to. */
    forceKill: (() => void) | null
    stopped: boolean
    /** Whether its emulator has been spawned. */
    running: boolean
    /** Resolves when `launch` has finished accounting for this session. */
    settled: Promise<void>
    finish: () => void
  } | null = null

  /**
   * The game being played right now, or null.
   *
   * For anything that must not touch a save file while an emulator has it
   * open — the catch-up drain is the one that does. Read rather than the
   * session itself, so nothing outside this class can act on the handles in
   * it.
   */
  get playing(): number | null {
    return this.current?.romId ?? null
  }

  /** The name of the game `playing` names, or null. */
  get playingName(): string | null {
    return this.current?.name ?? null
  }

  /**
   * The game whose emulator has been spawned, or null: `playing` from the
   * spawn until the session is accounted for, when Stop reaches a process
   * rather than the work before it. An emulator that has exited by then
   * leaves Stop nothing to signal.
   */
  get running(): number | null {
    return this.current?.running ? this.current.romId : null
  }

  constructor(
    private readonly store: Store,
    private readonly client: RommClient,
    private readonly saveSync: SaveSync,
    /** Play time, kept until RomM takes it; the catch-up sends what is left. */
    readonly play: PlayReporter = new PlayReporter(store, client)
  ) {}

  /**
   * Whether something else of Galleon's has the screen; see `RomMixApp.watch`.
   * Asked in the same step that claims the session, so nothing can start in
   * between and have an emulator map its window over it.
   */
  screenTaken: () => boolean = () => false

  /** The boot the games played here are counted against. See `Store.playedThisBoot`. */
  readonly boot = bootId()

  /**
   * Set only in the self-test child: how to start a game inside the
   * self-test's emulator sandbox, laid out by the time it answers. A launch it
   * skips plays nothing. A sandboxed launch installs no core and writes no
   * launch files or settings of its own, since the sandbox's recipe holds
   * everything the emulator reads and a missing core is one of its `needs`.
   */
  sandbox: ((options: LaunchOptions) => SandboxedStart) | null = null

  /** Build the argv for an emulator, or null when it cannot run this system. */
  buildCommand(options: LaunchOptions): string[] | null {
    const { emulator, system, romPath, variant } = options
    const descriptor = emulatorById(emulator.id)
    if (!descriptor || !emulator.install) return null
    return descriptor.launch({
      exec: execPrefix(emulator.install, descriptor.env),
      installRef: emulator.install.ref,
      system,
      romPath,
      variant,
      launcherDir: launcherDir(emulator.id),
      session: descriptor.sessionSettings?.({ system, variant })
    })
  }

  /**
   * Sync saves down, run the game, wait for exit, then sync saves back up.
   *
   * The whole thing resolves only once the emulator has quit, which is what
   * lets us diff the save directory by modification time.
   */
  async launch(options: LaunchOptions): Promise<LaunchResult> {
    const { rom, emulator, system, romPath, variant } = options
    // Everything save sync needs to ask the descriptor where this game's data
    // lives — including which variant is running, since that is what decides
    // the answer for a frontend that offers several.
    const target = { rom, emulator, system, romPath, variant }

    const failure = (error: string, command = ''): LaunchResult => {
      log.warn('launch', 'launch failed', { romId: rom.id, emulator: emulator.id, error, command })
      return {
        ok: false,
        emulator: emulator.id,
        command,
        error,
        uploadedSaves: 0,
        uploadedStates: 0,
        pendingPush: null,
        playSeconds: 0
      }
    }

    if (this.current || this.screenTaken()) return failure(t('launch.alreadyRunning'))

    const sandboxed = this.sandbox?.(options) ?? null
    // Only the self-test child sets a sandbox, and its launch result is read
    // from its log, never put on screen, so the reason stays a code.
    if (sandboxed?.kind === 'skip') return failure(sandboxed.reason)
    const argv = sandboxed ? sandboxed.argv : this.buildCommand(options)
    if (!argv) {
      return failure(t('launch.cannotRunSystem', { emulator: emulator.name, system }))
    }
    const command = argv.join(' ')
    // The exact argv, because "it did nothing" is almost always a question
    // about what was actually run, and this is the answer to it.
    log.info('launch', 'starting', {
      romId: rom.id,
      name: rom.name ?? rom.fs_name,
      system,
      emulator: emulator.id,
      install: emulator.install?.kind ?? null,
      installRef: emulator.install?.ref ?? null,
      variant: variant ?? null,
      romPath,
      command
    })

    // Claimed before the first await, so a second launch is refused for the
    // whole session rather than only once the emulator is up. Until there is a
    // process, stopping can only be recorded as an intention.
    let finish = (): void => {}
    const settled = new Promise<void>((resolve) => {
      finish = resolve
    })
    /**
     * What Stop reaches before there is a process to signal.
     *
     * The work ahead of the spawn is not instant — a missing libretro core is
     * fetched here, which on a slow link or against a server that accepts the
     * connection and then says nothing is indefinite. Recording the intention is
     * not enough on its own: nothing reads it until the download returns, so the
     * overlay's Stop and Force would both sit there doing nothing, no other game
     * could be launched, and RomMix could not be quit cleanly either.
     */
    const beforeSpawn = new AbortController()
    const session = {
      romId: rom.id,
      name: rom.name ?? rom.fs_name,
      kill: (): void => {
        session.stopped = true
        beforeSpawn.abort()
      },
      // Replaced with the real thing once there is a process. Until then forcing
      // is giving up the work ahead of the spawn, which is the same as asking:
      // a force press that quietly does nothing is the worst answer available.
      forceKill: (): void => {
        session.stopped = true
        beforeSpawn.abort()
      },
      stopped: false,
      running: false,
      settled,
      finish
    }
    this.current = session

    /** Whether RomM has been told this game is up, and so has to be untold. */
    let markedPlaying = false
    /** Whether the emulator's own file may hold this session's settings. */
    let overlaid = false
    /** The session's settings the player's install forbids, left out of it. */
    let heldBack: readonly SessionSetting[] = []

    try {
      /**
       * Install the core the emulator is about to be told to load.
       *
       * Before the save pull rather than after, because a launch that cannot
       * happen should not have moved the save files first — and this is the one
       * step that fails outright: an emulator handed a core that is not there
       * dies before it opens a window, which is not a state worth reaching on
       * purpose.
       */
      try {
        const core = sandboxed ? null : await missingCore(emulator, system, variant)
        if (core) {
          options.onStage?.(t('launch.installingCore', { core: core.name }))
          await installCore(
            core,
            (progress) => options.onStage?.(stageFor(progress)),
            beforeSpawn.signal
          )
        }
      } catch (cause) {
        // Giving the download up is the user's own press rather than a failure of
        // the emulator, and an abort arrives here wearing the runtime's wording.
        if (session.stopped) return failure(t('launch.stoppedBeforeStart'), command)
        return failure((cause as Error).message, command)
      }

      if (session.stopped) return failure(t('launch.stoppedBeforeStart'), command)

      // The files `launch` named and the emulator's settings it needs, written
      // before anything else is touched, so a launch that cannot have them
      // fails before the saves have moved.
      try {
        // Before the call, since a write that fails part-way has a journal.
        overlaid = !sandboxed
        if (!sandboxed)
          heldBack = await this.writeLaunchSettings(emulator, system, variant, romPath)
      } catch (cause) {
        return failure((cause as Error).message, command)
      }

      // The game's extras, such as its DLC, where the emulator reads them. A
      // game plays without them, so a failure here is logged and play goes on.
      const extras = sandboxed ? sandboxed.extrasRoot : this.extrasRootOf(emulator)
      if (extras) await this.placeExtras(emulator, rom.id, romPath, extras)

      // Pull remote saves before the emulator opens them. A failure here is
      // reported but does not block play — the local save is still valid.
      //
      // Stop does not interrupt it. Each file comes down beside the save and is
      // renamed over it only once whole (`SaveSync.restoreFile`), so letting the
      // pull finish is what "finishes any write in progress" means: the check
      // after it then turns the launch down before anything is spawned.
      const stage = stageReporter(options.onStage)
      stage(t('launch.checkingSave'))
      let pullError: string | null = null
      try {
        const pulled = await this.saveSync.pull(target, {
          moving: () => stage(t('launch.downloadingSave')),
          moved: () => {}
        })
        log.info('launch', 'saves pulled before start', { romId: rom.id, ...pulled })
      } catch (cause) {
        pullError = (cause as Error).message
        log.error('launch', 'save pull failed, starting anyway', cause, { romId: rom.id })
      }

      // Stopped while the saves were coming down: there is no process to
      // signal, so the request has to be honoured here instead.
      if (session.stopped) return failure(t('launch.stoppedBeforeStart'), command)
      stage(t('launch.launching'))

      const startedAt = new Date()
      /**
       * Anything the emulator writes after this instant is part of this
       * session.
       *
       * The slack is `SYNC_TOLERANCE_MS`, imported rather than restated so the
       * two cannot drift apart: it is the same filesystem granularity both are
       * about. A handheld's SD card is FAT32 or exFAT, which records mtimes to
       * the nearest two seconds and rounds *down* — so a save written a
       * fraction of a second after the launch is stamped before it, and with
       * less slack than that falls outside both the push and the dialog that
       * would have offered it.
       */
      const since = startedAt.getTime() - SYNC_TOLERANCE_MS

      // What RomM answers with when asked what is being played, for as long as
      // it is. Raised here rather than when the launch was asked for, so that a
      // session nobody got to start — a core that would not install, a stop
      // pressed while the saves came down — never shows up there at all.
      markedPlaying = await this.tellRomm('now playing', () =>
        this.client.setNowPlaying(rom.id, true)
      )

      // Asked again after it, because it is an await against a server: until
      // `run` repoints `session.kill` at a real process, a stop pressed in here
      // sets a flag against a kill that does nothing, and the game starts after
      // it was cancelled.
      if (session.stopped) return failure(t('launch.stoppedBeforeStart'), command)

      // Counted as played from here, the last moment before the emulator runs,
      // so a launch stopped before it started counts for nothing. Outstanding
      // until the push at the end says otherwise: a process that dies first
      // leaves it so. An earlier session of the same game left outstanding
      // stays so too, because this session's push does not look at its files.
      const earlierOutstanding = this.store
        .playedThisBoot(this.boot)
        .some((row) => row.romId === rom.id && !row.settled)
      this.store.notePlayed(this.boot, { romId: rom.id, since, settled: false })

      // Which process this session is, written down the moment it exists: an
      // emulator outlives a Galleon that dies under it, and the next start
      // must not send or settle this game's saves while it still runs. See
      // `RomMixApp.queueUnfinishedSessions`.
      const noteSession = (pid: number): void => {
        // There is a process now, so the launch has nothing left to say: the
        // screen belongs to the emulator, and Stop now reaches it.
        stage(null)
        session.running = true
        const started = processStart(pid)
        if (started === null) return
        const flatpak = emulator.install?.kind === 'flatpak' ? emulator.install.ref : undefined
        this.store.notePlayed(this.boot, {
          romId: rom.id,
          since,
          settled: false,
          session: { leader: pid, started, ...(flatpak ? { flatpak } : {}) }
        })
      }

      const pads = padReader(emulatorById(emulator.id)?.padNamesFromOutput)
      const exit = await this.run(
        argv,
        session,
        emulator.install,
        emulatorById(emulator.id)?.env,
        noteSession,
        sandboxed,
        pads?.onLine
      )
      sandboxed?.exited()
      // The pads this session opened, for the next launch's per-pad files.
      if (pads && pads.names.length > 0) {
        try {
          this.store.notePadNames(emulator.id, pads.names)
        } catch (cause) {
          log.warn('launch', 'could not keep the pads the emulator named', {
            emulator: emulator.id,
            reason: (cause as Error).message
          })
        }
      }
      // The emulator has written its settings back by now, so what the
      // session set can be taken out of them.
      if (overlaid) {
        overlaid = false
        await this.restoreSessionSettings(emulator)
      }
      // A shader that would not load leaves the game running without it, and
      // nothing on screen says so once the emulator has gone.
      const launchLog = emulatorById(emulator.id)?.launchLog
      const logProblems =
        !sandboxed && launchLog ? await readLaunchProblems(launcherDir(emulator.id), launchLog) : []
      if (logProblems.length > 0) {
        log.warn('launch', "the emulator's log names problems", { romId: rom.id, logProblems })
      }
      // The emulator is gone, so the session's own push below is what remains,
      // and a restart that finds it cut off has nothing to wait for.
      this.store.notePlayed(this.boot, { romId: rom.id, since, settled: false })
      const playSeconds = Math.round((Date.now() - startedAt.getTime()) / 1000)

      // Nothing returns early on a bad exit, however it is classified. The push
      // below only sends what was written after `since`, so an emulator that
      // truly never started has nothing to send and loses nothing by being
      // asked — whereas a session misjudged as a failed start would have its
      // saves abandoned unsent. Getting the classification wrong should cost a
      // wrong message, not a lost save.
      let uploadedSaves = 0
      let uploadedStates = 0
      let pushError: string | null = null
      /**
       * What the session wrote, when the user has asked to see it first.
       *
       * The upload is not started here in that case. It cannot be: the answer
       * comes from a window this process is not allowed to block on, and a
       * dialog raised from the main process that nobody is there to answer
       * would hold the session open indefinitely. So the list travels back with
       * the launch result — the renderer is already awaiting it, which puts the
       * question on screen at the moment the emulator closes — and the
       * confirmed files are sent by `saves:pushSelected`.
       *
       * Nothing is lost by declining: the files stay where the emulator wrote
       * them, and Push saves sends everything on disk whenever it is pressed.
       */
      let pendingPush: SavePushPreview | null = null

      if (this.store.settings.syncSavesUp && this.store.settings.confirmSavePush) {
        try {
          pendingPush = await this.saveSync.previewPush(target, since)
          log.info('launch', 'session saves awaiting confirmation', {
            romId: rom.id,
            files: pendingPush.files.length
          })
        } catch (cause) {
          // Reported as a sync warning, the same as a failed upload: the files
          // are still on disk, but nobody has been told they are unsent.
          pushError = (cause as Error).message
          this.rememberUnsent(rom.id, since)
          log.error('launch', 'could not list what the session wrote', cause, { romId: rom.id })
        }
      } else {
        /**
         * Journalled before the first byte goes, and settled only once all of
         * it has.
         *
         * A process that dies mid-upload (a crash, a flat battery, a reboot
         * into Android) would otherwise leave this session's files unsent with
         * nothing to say so: the record below is only written by a push that
         * lived long enough to fail. Left on disk, it is drained by the next
         * start's catch-up like any session played away from the server, and
         * that drain works out what is safe to send against the server as it
         * is then. The catch-up cannot reach it before this push is done,
         * because it passes over the game being played (see `playing`).
         *
         * A record already there is an earlier session's, whose files this
         * push does not look at, so it is left for the drain to settle.
         */
        const earlier = this.store.unsentSaves.some((row) => row.romId === rom.id)
        const journalled = this.store.settings.syncSavesUp
        if (journalled) this.store.noteUnsentSaves({ romId: rom.id, since })
        try {
          const pushed = await this.saveSync.push(target, since)
          uploadedSaves = pushed.saves
          uploadedStates = pushed.states
          log.info('launch', 'session saves pushed', {
            romId: rom.id,
            saves: uploadedSaves,
            states: uploadedStates,
            failed: pushed.failed
          })
          /**
           * Files the server would not take, which is not an exception.
           *
           * `uploadAssets` carries on past one that fails, so an unreachable
           * server produces a push that *resolves* having sent nothing — and
           * without this the one case the whole thing exists for, a session
           * played out of range, would be recorded nowhere at all.
           */
          if (pushed.failed > 0) {
            pushError = t('error.savesNotSent', { count: pushed.failed })
            this.rememberUnsent(rom.id, since)
          } else if (journalled && !earlier) {
            this.store.clearUnsentSavesNoted({ romId: rom.id, since })
          }
        } catch (cause) {
          pushError = (cause as Error).message
          this.rememberUnsent(rom.id, since)
          log.error('launch', 'save push failed; the files are still on disk', cause, {
            romId: rom.id
          })
        }
      }

      /**
       * Whether this session leaves anything on this disk alone, for the 'All
       * saves uploaded' state (see `savesUploadState`).
       *
       * Settled only when the look the push took found nothing it could not
       * send: everything went, or there was nothing new. Files waiting for the
       * player's approval are outstanding, and so is everything when sending
       * up is off, because then nothing was sent at all.
       */
      const outstanding = pendingPush !== null && pendingPush.files.length > 0
      const nothingLeft =
        this.store.settings.syncSavesUp && pushError === null && !outstanding && !earlierOutstanding
      this.store.notePlayed(this.boot, { romId: rom.id, since, settled: nothingLeft })

      // Not for a launch that never became a session: a zero-second entry in
      // the play history is noise about something that did not happen.
      if (!exit.startupError) {
        await this.tellRomm('play session', () =>
          this.play.record(rom.id, startedAt, new Date(startedAt.getTime() + playSeconds * 1000))
        )
      }

      log.info('launch', exit.startupError ? 'launch did not become a session' : 'session ended', {
        romId: rom.id,
        emulator: emulator.id,
        playSeconds,
        uploadedSaves,
        uploadedStates,
        startupError: exit.startupError,
        warning: exit.warning,
        pullError,
        pushError
      })

      // The emulator's own complaint and the sync's are separate subjects, so
      // they are said separately rather than run together under one heading
      // that would only fit one of them.
      const syncWarnings = [pullError, pushError].filter(Boolean)
      const notes = [
        exit.warning,
        heldBack.length > 0 ? t('launch.hardcoreHeldBack') : null,
        ...logProblems.map((problem) => t(LAUNCH_PROBLEM_NOTICE[problem])),
        syncWarnings.length ? t('launch.syncWarning', { details: syncWarnings.join('; ') }) : null
      ].filter(Boolean)

      return {
        ok: exit.startupError == null,
        emulator: emulator.id,
        command,
        // The startup failure is the headline when there is one; the warnings
        // follow it rather than replacing it.
        error: [exit.startupError, ...notes].filter(Boolean).join(' ') || null,
        uploadedSaves,
        uploadedStates,
        pendingPush: pendingPush && pendingPush.files.length > 0 ? pendingPush : null,
        playSeconds
      }
    } finally {
      // A launch that never reached its emulator takes its settings out too.
      if (overlaid) await this.restoreSessionSettings(emulator)
      // Lowered after the session was reported and never before: RomM raises
      // this flag itself when it takes a play session, so an earlier clear
      // would be undone by the very call that says the session is over.
      if (markedPlaying) {
        await this.tellRomm('now playing', () => this.client.setNowPlaying(rom.id, false))
      }
      // Released only once the saves are back on the server, not when the
      // emulator exits: until then the session still owns the save files.
      this.current = null
      session.finish()
    }
  }

  /**
   * Put back the player's own values of what the session set in the
   * emulator's file. A restore that fails leaves the journal, which the next
   * launch of the emulator or the next start puts back; play is over either
   * way, so it is logged rather than reported.
   */
  private async restoreSessionSettings(emulator: EmulatorState): Promise<void> {
    try {
      await restoreOverlay(overlayJournal(emulator.id), settingsBackups(emulator.id))
    } catch (cause) {
      log.error('launch', "could not put back the emulator's own settings", cause, {
        emulator: emulator.id
      })
    }
  }

  /** The install's own folder for its games' extras, if it takes any. */
  private extrasRootOf(emulator: EmulatorState): string | null {
    const rule = emulatorById(emulator.id)?.extras
    return rule ? extrasRoot(rule, emulator) : null
  }

  /** See `placeGameExtras`. */
  private async placeExtras(
    emulator: EmulatorState,
    romId: number,
    romPath: string,
    root: string
  ): Promise<void> {
    const rule = emulatorById(emulator.id)?.extras
    if (!rule) return
    try {
      await placeGameExtras({ index: this.store, romId, rule, root, launchPath: romPath })
    } catch (cause) {
      log.error('launch', 'could not place the game extras, starting without them', cause, {
        romId,
        root
      })
    }
  }

  /**
   * The files the descriptor's `launch` reads, this session's settings among
   * them, and the settings edits it needs.
   */
  private async writeLaunchSettings(
    emulator: EmulatorState,
    system: string,
    variant: string | undefined,
    romPath: string
  ): Promise<readonly SessionSetting[]> {
    const descriptor = emulatorById(emulator.id)
    const session = descriptor?.sessionSettings?.({ system, variant })
    const context: LaunchFilesContext = {
      system,
      variant,
      session,
      launcherDir: launcherDir(emulator.id),
      player: {
        home: realHome(),
        configDir: emulator.configDir,
        env: fileSystemEnvironment(),
        romPath
      },
      sdlControllerConfig: process.env.SDL_GAMECONTROLLERCONFIG,
      padNames: descriptor?.padNamesFromOutput ? this.store.padNames(emulator.id) : [],
      // Read only for an emulator that keeps a file per pad.
      ...(descriptor?.padNamesFromOutput ? { padIds: inputIdsByName() } : {})
    }
    const held = descriptor?.sessionHeldBack?.(context) ?? []
    if (held.length > 0) {
      log.info('launch', "settings the player's install forbids are left out of this session", {
        emulator: emulator.id,
        system,
        keys: held.map((setting) => setting.key)
      })
    }
    await writeLaunchFiles(launcherDir(emulator.id), descriptor?.launchFiles?.(context) ?? [])
    // A log an earlier launch left is not this session's to read.
    if (descriptor?.launchLog) await clearLaunchLog(launcherDir(emulator.id), descriptor.launchLog)
    // Also with nothing to set, or no file for this launch, so what an
    // earlier session left is put back before this one starts.
    if (descriptor?.sessionIni) {
      const spec = descriptor.sessionIni({ system, variant })
      const ini = spec ? sessionIniPath(spec, emulator, realHome()) : null
      await applyOverlay(
        overlayJournal(emulator.id),
        ini
          ? [
              {
                path: ini,
                keys: checkedSessionSettings(session, 'file').filter(
                  (setting) => !held.includes(setting)
                )
              }
            ]
          : [],
        settingsBackups(emulator.id)
      )
    }
    await applySettingsEdits(
      emulator.configDir,
      descriptor?.settingsEdits?.({ system, variant }) ?? [],
      settingsBackups(emulator.id)
    )
    return held
  }

  /**
   * Note that this session's saves are still on this disk and not on RomM.
   *
   * Written on any failed push, not only one that names an unreachable server:
   * the reason is guesswork from here, and the drain that reads this is the
   * thing that can actually check. It takes the preview again when there is a
   * server, sends what is safe, and clears the record the moment there is
   * nothing left waiting — so a note written for the wrong reason costs one
   * listing and then goes.
   *
   * Nothing is written when the automatic push is switched off, because there
   * is then no push to fail: `SaveSync.push` returns before it asks anything.
   */
  private rememberUnsent(romId: number, since: number): void {
    this.store.noteUnsentSaves({ romId, since })
    log.info('saves', 'this session’s saves are waiting for a server', { romId, since })
  }

  /**
   * Tell RomM something about the session, where nothing depends on it hearing.
   *
   * What is playing and how long it was played for are both worth recording and
   * neither is worth a failed launch: a handheld away from the network can
   * still start a game that is on its own disk, and a session that ended cannot
   * be un-ended because the server did not pick up. Reported as false so the
   * flag RomM was never given is not lowered afterwards either.
   */
  private async tellRomm(what: string, tell: () => Promise<void>): Promise<boolean> {
    try {
      await tell()
      return true
    } catch (cause) {
      log.warn('launch', 'RomM could not be told about the session', {
        what,
        reason: (cause as Error).message
      })
      return false
    }
  }

  /**
   * Spawn and await the process, and say how it ended. The session's `kill` is
   * repointed at the process, so `stop` signals it from here on; clearing the
   * session is `launch`'s job.
   */
  private run(
    argv: string[],
    session: { kill: () => void; forceKill: (() => void) | null },
    install: ResolvedInstall | null,
    env: Readonly<Record<string, string>> = {},
    spawned: (pid: number) => void = () => {},
    sandboxed: Extract<SandboxedStart, { kind: 'run' }> | null = null,
    onLine?: (line: string) => void
  ): Promise<ExitReport> {
    return new Promise((resolvePromise) => {
      // The session the emulator is closed through: `spawnEmulator` makes the
      // spawned process lead a new group, and everything it goes on to start
      // joins that group. Without it the emulator sits in RomMix's group, where
      // the only thing that could be signalled without signalling RomMix too is
      // the one process that turns out not to be the emulator. See `askToQuit`.
      //
      // Not `unref`ed, unlike the one in `runEmulator`: this is a session, and
      // RomMix waits on it.
      // A sandboxed start's environment is whole already: the descriptor's
      // variables are in it, and so is what it unset.
      const child = sandboxed
        ? spawnEmulator(argv, {}, sandboxed.env, sandboxed.cwd)
        : spawnEmulator(argv, env)
      if (child.pid) spawned(child.pid)

      const tail = watchOutput(child, onLine)

      log.info('emulator', 'process spawned', { pid: child.pid ?? null, command: argv.join(' ') })

      const startedAt = Date.now()
      let signalled = false
      if (sandboxed && child.pid) {
        const group = child.pid
        session.kill = () => {
          signalled = true
          sandboxed.signal(group, 'SIGTERM')
        }
        session.forceKill = () => {
          signalled = true
          sandboxed.signal(group, 'SIGKILL')
        }
      } else {
        session.kill = () => {
          signalled = true
          askToQuit(child, install)
        }
        session.forceKill = () => {
          // Marked as signalled here too, not only in `kill`. A flatpak's force
          // path signals the sandbox rather than this child, so the child exits
          // with an ordinary non-zero code and no signal of its own — which
          // `readExit` would otherwise read as a crash, report as "quit
          // immediately", and skip the play session for.
          signalled = true
          void forceQuit(child, install)
        }
      }

      child.on('error', (err) => {
        log.error('emulator', 'the process could not be started', err, { command: argv.join(' ') })
        resolvePromise({
          startupError: t('launch.couldNotStartEmulator', { reason: err.message }),
          warning: null
        })
      })

      child.on('close', (code, signal) => {
        // Nothing to signal any more. The pid is the kernel's to reuse from here,
        // and the save push that follows keeps the overlay up for seconds on a
        // slow link — long enough for a Stop press to arrive and be aimed at a
        // process group that is no longer this game's.
        session.kill = () => {}
        session.forceKill = () => {}

        const ranMs = Date.now() - startedAt
        // The exit itself, before any of it is interpreted: the code and the
        // signal are what an emulator's own bug tracker asks for, and the
        // reading below deliberately discards most of that distinction.
        const exit = { pid: child.pid ?? null, code, signal, ms: ranMs, signalled }
        const output = tail()
        const { kind, report, detail } = readExit({ code, signal, signalled, ranMs, output })

        if (kind === 'asked') log.info('emulator', 'exited after being asked to stop', exit)
        else if (kind === 'clean') log.info('emulator', 'exited cleanly', exit)
        else if (kind === 'complained') {
          log.warn('emulator', 'exited non-zero after a real session', { ...exit, flagged: detail })
        } else {
          // The one case where the emulator's own output is worth keeping in
          // full: nothing was shown on screen, so this is the only account of
          // why. Trimmed to the tail, which is where a program that is about to
          // die says so.
          log.error('emulator', 'quit immediately — treated as a crash', undefined, {
            ...exit,
            detail,
            output: output.slice(-2000)
          })
        }
        return resolvePromise(report)
      })
    })
  }

  /**
   * Ask whatever has the screen to quit.
   *
   * A game's session first: it is the one with something at stake, and an
   * emulator opened on its own cannot be running at the same time as a launch
   * — `launch` refuses a second one, and the Run button is on a screen that a
   * running game covers.
   *
   * The one way in for every graceful stop: the overlay's close button, Start
   * held down and the core socket's `quit-emulator` all land here, so none of
   * them can skip what the others give the emulator time to do. Says whether
   * there was anything to ask.
   */
  stop(force = false): boolean {
    if (this.current) {
      log.info('launch', force ? 'forcing the running game closed' : 'stopping the running game', {
        romId: this.current.romId
      })
      // A session that has not spawned anything yet has nothing to signal, and
      // a force press that quietly does nothing is the worst answer available:
      // abandoning the session is what closing means while a core is still
      // downloading. See the session set up in `launch`.
      if (force && this.current.forceKill) this.current.forceKill()
      else this.current.kill()
      return true
    }
    if (this.opened) {
      log.info('launch', force ? 'forcing the emulator closed' : 'closing the emulator', {
        name: this.opened.name
      })
      if (force) this.opened.forceKill()
      else this.opened.kill()
      return true
    }
    log.debug('launch', 'stop asked for with nothing running')
    return false
  }

  /**
   * Close whatever is up, and wait for the session to be accounted for.
   *
   * What RomMix quitting has to do before the process goes. The launch child
   * is `detached`, so nothing about closing RomMix reaches it and it outlives
   * the application that started it — with `launch`'s `finally` never running,
   * which means RomM is never told the game stopped (and nothing on the server
   * ever lowers that flag by itself) and the session's saves are neither
   * pushed nor written down as unsent, so the catch-up has no record to act
   * on.
   *
   * Asked before it is forced, which is the whole point of the wait. A libretro
   * core writes its `.srm` out as it closes, so killing the emulator outright
   * loses the session that is about to be pushed — and then sends the
   * pre-session file up as this device's newest copy, which is exactly why
   * `stopFlatpakApp` will not reach for `flatpak kill`.
   *
   * Bounded at both stages, because an emulator that ignores being asked must
   * not be able to hold a quit open: past the deadline it is forced, and past the
   * second one the process goes anyway. The force kill is what `RunningOverlay`
   * offers a person, used here without asking — the alternative is a window that
   * will not close.
   *
   * An emulator opened on its own is left alone. It is deliberately `unref`ed and
   * has no session to account for, so quitting RomMix does not take it with it —
   * which is what the Run button beside it promises.
   */
  async shutdown(timeoutMs = SHUTDOWN_GRACE_MS): Promise<void> {
    const session = this.current
    if (!session) return

    /** Whether the session accounted for itself inside `ms`. */
    const settledWithin = (ms: number): Promise<boolean> =>
      Promise.race([
        session.settled.then(
          () => true,
          () => true
        ),
        new Promise<boolean>((resolve) => {
          // Nothing else keeps the loop alive for this: the quit is already under
          // way, and a timer that outlives the wait is a wait a process with
          // nothing left to do would sit through.
          const timer = setTimeout(() => resolve(false), ms)
          timer.unref()
        })
      ])

    this.stop(false)
    if (await settledWithin(timeoutMs)) return

    log.warn('launch', 'the session did not close when asked; forcing it', {
      romId: session.romId
    })
    this.stop(true)
    if (await settledWithin(FORCE_SETTLE_MS)) return
    log.warn('launch', 'the session did not settle after being forced; quitting anyway', {
      romId: session.romId
    })
  }

  /**
   * Start an emulator with no game, from the button beside it in Settings.
   *
   * Detached, unlike a launch: this is for the setup work that only the
   * emulator itself can do — running RetroDECK once so it creates its folders,
   * adding a ROM directory in Eden, installing cores in RetroArch — and RomMix
   * has no business syncing saves or claiming a game is running while that
   * happens. `unref` means quitting RomMix does not take the emulator with it.
   *
   * It is not, however, unwatched. An `error` listener fires only when the
   * process could not be created at all, so an emulator that starts and
   * immediately dies would say nothing while Settings reports it started over
   * a window that never appeared. Anything that fails inside `OPEN_SETTLE_MS`
   * is therefore reported, using the emulator's own words; the process is
   * released as soon as it has survived that long.
   */
  async runEmulator(emulator: EmulatorState, onExit?: () => void): Promise<string> {
    const descriptor = emulatorById(emulator.id)
    if (!descriptor || !emulator.install) {
      throw new Error(t('error.emulatorNotInstalled', { name: emulator.name }))
    }

    const prefix = execPrefix(emulator.install, descriptor.env)
    const argv = descriptor.open
      ? descriptor.open({ exec: prefix, installRef: emulator.install.ref, home: realHome() })
      : prefix
    const command = argv.join(' ')
    log.info('emulator', 'starting on its own, with no game', { emulator: emulator.id, command })

    const child = spawnEmulator(argv, descriptor.env)

    const tail = watchOutput(child)

    return new Promise<string>((resolvePromise, rejectPromise) => {
      // Cleared by whichever of the three outcomes happens first, so a settled
      // promise cannot be settled again by a later one.
      let settled = false
      const settle = (finish: () => void): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        finish()
      }

      const timer = setTimeout(
        () =>
          settle(() => {
            // Still up, so it is the emulator's window now, and `unref` stops
            // it holding RomMix open.
            //
            // The output goes on being read, though, and deliberately: an
            // emulator's stdout is a pipe with a 64KB kernel buffer, and a
            // reader that walks away leaves the emulator blocking on a write
            // partway through a session. `collect` keeps only the tail, so
            // draining it for hours costs nothing.
            child.unref()

            // Kept, now that it has the screen: it is not a session — there is
            // no game and nothing to sync — but it is the thing in front of
            // RomMix, and the overlay that says so needs a way to close it.
            // `unref` above still stands, so quitting RomMix leaves it running.
            const opened = {
              name: emulator.name,
              kill: () => askToQuit(child, emulator.install),
              forceKill: () => void forceQuit(child, emulator.install)
            }
            this.opened = opened
            child.on('close', () => {
              // Only if it is still the one in front: opening a second
              // emulator replaces this entry, and the first one exiting must
              // not clear the second's.
              if (this.opened === opened) this.opened = null
              onExit?.()
            })
            resolvePromise(command)
          }),
        OPEN_SETTLE_MS
      )

      child.on('error', (err) =>
        settle(() => {
          log.error('emulator', 'could not be started on its own', err, {
            emulator: emulator.id,
            command
          })
          rejectPromise(
            new Error(t('launch.couldNotStartNamed', { name: emulator.name, reason: err.message }))
          )
        })
      )

      child.on('close', (code, signal) =>
        settle(() => {
          // The same reading as a launch that quit immediately: whatever it
          // flagged, or failing that the last thing it said. An emulator that
          // exits this fast showed the user nothing, whatever its exit code —
          // RetroDECK reports its own success rather than the game's.
          const detail = complaint(tail())
          log.error('emulator', 'quit immediately when started on its own', undefined, {
            emulator: emulator.id,
            command,
            code,
            signal,
            detail,
            output: tail().slice(-2000)
          })
          rejectPromise(
            new Error(
              detail
                ? t('launch.emulatorQuitDetail', { name: emulator.name, detail })
                : t('launch.emulatorQuitCode', { name: emulator.name, code: code ?? 0 })
            )
          )
        })
      )
    })
  }
}
