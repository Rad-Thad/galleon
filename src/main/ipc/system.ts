import { app, screen, shell } from 'electron'
import { EMULATORS } from '@config/emulators'
import type {
  DiagnosticsReport,
  DriveSpace,
  PerfState,
  PerfSummary,
  PowerAction,
  PowerHint,
  RootLocation,
  Settings,
  StartOnBoot
} from '@shared/types'
import type { RomMixApp } from '../app.ts'
import { drivesOf } from '../disk.ts'
import { inGameMode } from '../gamemode.ts'
import { power, powerActions } from '../power.ts'
import { askPowerHint } from '../powerhint.ts'
import { readArmadaStatus, readPowerState } from '../powerstate.ts'
import { commandVersion, flatpakAvailable, flathubConfigured, isWritable } from '../host.ts'
import { setLanguage, t } from '../i18n.ts'
import { log } from '../log.ts'
import {
  defaultRoot,
  homeFromEnvironment,
  libraryFolder,
  relocateRoot,
  resolveRoot,
  rootPaths
} from '../root.ts'
import { RommError } from '../romm/index.ts'
import { writeReport } from '../report.ts'
import { readStartOnBoot, setStartOnBoot, steamGameId } from '../startonboot.ts'
import { isWebAddress } from '../weblink.ts'
import type { Handle } from './handler.ts'

/** Settings, the pre-flight check, and the app itself. */
export function registerSystemIpc(rommix: RomMixApp, handle: Handle, host = '/'): void {
  const { store, library } = rommix

  handle('system:settings', () => store.settings)

  handle('system:updateSettings', async (patch: Partial<Settings>) => {
    log.info('settings', 'changed', { patch })
    const next = store.updateSettings(patch)

    // Only a hand-written executable path or library folder changes what
    // probing the machine would find. Re-running it for a save-sync toggle would mean a `flatpak
    // info` and a PATH search per emulator every time a switch is flipped.
    // Both change which emulator answers for a platform: one by moving where
    // they are, the other by moving which comes first.
    if ('emulatorPaths' in patch || 'emulatorPriority' in patch || 'emulatorRoots' in patch) {
      await rommix.refreshEmulators()
    }

    // Repointing a platform at another emulator — or remapping one to a
    // different folder — changes which downloads count as present, so the
    // renderer's copy of the list is stale the moment this returns.
    if (
      'emulatorPaths' in patch ||
      'emulatorPriority' in patch ||
      'emulatorRoots' in patch ||
      'systemEmulators' in patch ||
      'systemOverrides' in patch ||
      // Moving the whole library between the emulators' trees and RomMix's own
      // changes where every game is looked for, so every entry's answer to "is
      // this here" is decided afresh.
      'romStorage' in patch
    ) {
      // Reordering counts: the emulator now in charge of a platform keeps its
      // games in its own tree, so a copy downloaded for the previous one is in
      // a folder the new one never reads. `library.installed` already hides
      // those; without this the renderer goes on showing its last answer and
      // the games look downloaded when they are, for this emulator, not there.
      rommix.send('library:installed', library.installed)
    }

    // Two settings the main process itself has to act on. The zoom factor lives
    // on the window rather than in the stylesheet; the update policy owns a
    // timer, and turning checks on would otherwise wait for a restart to start
    // checking. Volunteering for release candidates restarts the same timer, so
    // the question is asked again with the new answer rather than in six hours.
    if ('uiScale' in patch) rommix.applyUiScale()
    if ('updates' in patch || 'updatePrereleases' in patch) rommix.updates.schedule()

    // The language, and the one answer the main process has already written in
    // the old one: `EmulatorState.unavailableReason` is a sentence produced by
    // the probe, so without re-running it every emulator row goes on explaining
    // itself in the language the user has just left. Everything else this
    // process says is produced at the moment it is asked for.
    if ('language' in patch) {
      setLanguage(next.language)
      await rommix.refreshEmulators()
    }
    return next
  })

  /**
   * Every folder a download could land in, each with something to call it.
   *
   * One rule, in one place: one folder with shared storage, and otherwise one per
   * emulator that is actually here and knows where its library is. Both readers
   * need it — the drives panel measures these folders and the pre-flight check
   * tests whether they can be written to — and written twice it is how the two
   * come to disagree about which folders exist.
   *
   * The name is the emulator's, or RomMix's own for the shared folder, because
   * the pre-flight check names the folder it is complaining about.
   */
  const romRoots = async (): Promise<{ name: string; path: string }[]> => {
    if (store.settings.romStorage === 'rommix') {
      return [{ name: 'Galleon', path: libraryFolder(store.settings.libraryRoot) }]
    }
    const emulators = await rommix.ensureEmulators()
    return emulators
      .filter((emulator) => emulator.available && emulator.paths.roms)
      .map((emulator) => ({ name: emulator.name, path: emulator.paths.roms as string }))
  }

  /** Just the paths, for whatever only wants to measure them. */
  const romFolders = async (): Promise<string[]> => (await romRoots()).map((root) => root.path)

  /**
   * How much room is left where games go.
   *
   * Its own channel rather than a field of the pre-flight report: the downloads
   * screen wants this figure every time it is opened, and the report around it
   * runs `flatpak` twice and probes every emulator on the machine.
   */
  handle('system:drives', async (): Promise<DriveSpace[]> => drivesOf(await romFolders()))

  /**
   * The pre-flight check: what the machine has, what it lacks, and what to
   * do about it. Shared by the screen that shows it and the problem report
   * that carries it.
   */
  async function preflight(): Promise<DiagnosticsReport> {
    const emulators = await rommix.refreshEmulators()
    const hasFlatpak = await flatpakAvailable()
    // Only worth asking when there is a flatpak to ask: without the command the
    // answer is no for a reason the line above already gives.
    const hasFlathub = hasFlatpak ? await flathubConfigured() : false
    const notes: string[] = []

    // Said before "no emulator found", which is what it causes: RetroDECK,
    // RetroArch and shadPS4 are all flatpaks, so without the command none of
    // them can be found or installed, and every row below says "not installed"
    // for a reason that is nowhere on the screen.
    if (!hasFlatpak) {
      notes.push(t('diagnostics.noFlatpak'))
    } else if (!hasFlathub) {
      // Said rather than left to fail: on a distribution that ships flatpak
      // without remotes, every emulator below reads "not installed" and the
      // line above reads "yes", which points at nothing. RomMix adds the remote
      // when an install is pressed, so this is a heads-up and not a blocker.
      notes.push(t('diagnostics.noFlathub'))
    }
    if (!emulators.some((emulator) => emulator.available)) {
      // Named from the registry rather than written out, so this cannot go on
      // recommending an emulator RomMix has stopped shipping a descriptor for.
      const suggestion = EMULATORS.find((descriptor) => descriptor.dispatch === 'self')
      notes.push(
        suggestion
          ? t('diagnostics.noEmulatorSuggest', { name: suggestion.name })
          : t('diagnostics.noEmulator')
      )
    } else {
      // Each descriptor already phrases its own problem; a half-usable install
      // is worth naming even when something else is available.
      for (const emulator of emulators) {
        if (emulator.install && emulator.unavailableReason) notes.push(emulator.unavailableReason)
      }
    }

    // Whichever tree downloads actually go to — see `romRoots`. Each is checked
    // separately: one unwritable folder is a real failure even when the others
    // are fine, and naming it is the difference between a fixable message and
    // "download failed".
    const shared = store.settings.romStorage === 'rommix'
    const writable = await Promise.all(
      (await romRoots()).map(async (root) => ({ ...root, ok: await isWritable(root.path) }))
    )
    for (const entry of writable.filter((e) => !e.ok)) {
      notes.push(t('diagnostics.romsNotWritable', { name: entry.name, path: entry.path }))
    }
    const romsWritable = writable.every((entry) => entry.ok)

    // Armada's own report names the profile; the check runs once per press,
    // so it can afford the process the overlay cannot.
    const powerNow = await readPowerState('/', { status: readArmadaStatus })

    // The one setup step shared storage adds, and the one that makes it look
    // broken when it is skipped: the game downloads, RomMix reports it as
    // installed, and the emulator's own list is empty because nobody told it
    // where to look. Named here rather than in each descriptor's `setupNotes`,
    // which are fixed text and cannot know which way this setting is pointed.
    if (shared && emulators.some((emulator) => emulator.available)) {
      notes.push(t('diagnostics.sharedFolder', { path: libraryFolder(store.settings.libraryRoot) }))
    }

    // The whole picture in one place, since this is the report a person is
    // looking at when they decide the log is worth reading.
    log.info('diagnostics', 'pre-flight check', {
      flatpakAvailable: hasFlatpak,
      flathubConfigured: hasFlathub,
      available: emulators.filter((emulator) => emulator.available).map((emulator) => emulator.id),
      // Which ES-DE rule found each one, so a wrong pick on armadaOS points at
      // the file and entry that made it.
      foundBy: Object.fromEntries(
        emulators
          .filter((emulator) => emulator.install)
          .map((emulator) => [emulator.id, emulator.install?.foundBy ?? emulator.install?.kind])
      ),
      romsWritable,
      power: powerNow,
      notes
    })

    return {
      flatpakAvailable: hasFlatpak,
      flathubConfigured: hasFlathub,
      emulators,
      romsWritable,
      drives: await drivesOf(await romFolders()),
      power: powerNow,
      logPath: log.path(),
      notes
    }
  }

  handle('system:diagnostics', preflight)

  /**
   * Report a problem: everything `writeReport` gathers, with what only the
   * running application can say. The pre-flight check carries the emulator
   * probes; Chromium's GPU information carries the Mesa version.
   */
  handle('system:report', async (): Promise<string> => {
    const status = rommix.updates.status
    return writeReport({
      root: rootPaths().root,
      serverUrl: store.server?.baseUrl ?? null,
      versions: {
        app: status.current,
        commit: status.buildCommit,
        channel: status.channel,
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        node: process.versions.node
      },
      sections: {
        preflight,
        power: readPowerState,
        graphics: async () => ({
          gpu: await app.getGPUInfo('basic'),
          gamescope: await commandVersion(['gamescope', '--version'])
        })
      }
    })
  })

  /** Where RomMix keeps its own files, and where it would by default. */
  handle('system:root', (): RootLocation => ({
    current: resolveRoot(),
    fallback: defaultRoot(),
    fromEnvironment: homeFromEnvironment() !== undefined
  }))

  handle('system:setRoot', (next: string): RootLocation => {
    const target = next.trim()
    if (!target.startsWith('/')) {
      throw new RommError(t('error.rootMustBeAbsolute'))
    }
    // `GALLEON_HOME` wins over the pointer file — see `resolveRoot` — so writing
    // one here would copy the configuration across, report success, and then be
    // ignored on the next launch. Settings already disables the button; this is
    // the same rule where it is actually enforceable.
    if (homeFromEnvironment() !== undefined) {
      throw new RommError(t('error.romMixHomeSet'))
    }
    // Copies the configuration across and repoints; the move only takes effect
    // once Electron restarts, since userData is fixed before the app starts.
    log.info('root', 'moving the RomMix folder', { from: resolveRoot(), to: target })
    relocateRoot(target)
    // Said here rather than after the restart: the next run's log is in the new
    // folder, so this line is the only record of where the old one went.
    log.info('root', 'moved; the log continues in the new folder after a restart')
    return { current: target, fallback: defaultRoot(), fromEnvironment: false }
  })

  handle('system:startOnBoot', (): StartOnBoot => ({
    available: steamGameId() !== null,
    on: readStartOnBoot().on
  }))

  handle('system:setStartOnBoot', (on: boolean): StartOnBoot => {
    const answer = setStartOnBoot(on === true)
    if (answer.kind === 'refused') {
      log.warn('system', 'start on boot was refused', { on, reason: answer.reason })
      throw new RommError(
        answer.reason === 'no-steam-game-id'
          ? t('error.startOnBootNotFromSteam')
          : t('error.startOnBootFailed', { reason: answer.reason })
      )
    }
    if (answer.kind === 'failed') {
      log.warn('system', 'start on boot could not be changed', { on, reason: answer.reason })
      throw new RommError(t('error.startOnBootFailed', { reason: answer.reason }))
    }
    log.info('system', on ? 'start on boot turned on' : 'start on boot turned off')
    return { available: steamGameId() !== null, on: answer.on }
  })

  handle('system:restart', async () => {
    log.info('app', "restarting at the interface's request")
    // `app.exit` does not emit `before-quit`, so the shutdown has to be asked
    // for here rather than left to it — otherwise a restart orphans the
    // emulator and leaves RomM reporting a game that is no longer up. See
    // `RomMixApp.shutdown`.
    await rommix.shutdown()
    app.relaunch()
    app.exit(0)
  })

  handle('system:toggleFullscreen', () => rommix.toggleFullscreen())
  handle('system:quit', () => app.quit())

  /**
   * What this machine can be asked to do with itself, or nothing where it
   * cannot be asked. The quit dialog offers exactly what comes back.
   */
  handle('system:powerActions', (): Promise<PowerAction[]> => powerActions())

  /** Whether quitting goes back to Steam's Game Mode. See `inGameMode`. */
  handle('system:gameMode', (): boolean => inGameMode())

  /**
   * Whether the power profile hint is due. Asked when the interface comes
   * back to the front, which is when Steam or the player may have switched
   * the profile; the profile read is kept so the hint follows changes rather
   * than starts.
   */
  handle('system:powerHint', async (): Promise<PowerHint> => {
    const hint = askPowerHint(await readPowerState(host, { status: readArmadaStatus }), store)
    if (hint.show) log.info('power', 'profile hint shown', { profile: hint.profile })
    return hint
  })

  /**
   * What the performance overlay measures frame times against. The refresh
   * rate is asked for each time rather than remembered, because Steam may move
   * the panel between rates while Galleon runs; a display that reports none,
   * as a virtual framebuffer does, is taken as 60 Hz.
   */
  handle('system:perfState', async (): Promise<PerfState> => ({
    displayHz: screen.getPrimaryDisplay().displayFrequency || 60,
    power: await readPowerState()
  }))

  /**
   * One screen's frame statistics, into the log a problem report carries. The
   * power state goes with it, read now, because the same numbers mean
   * something else under another governor.
   */
  handle('system:perfSummary', async (summary: PerfSummary): Promise<void> => {
    log.info('perf', 'summary', {
      screen: String(summary.screen),
      frames: Number(summary.frames),
      p50: Number(summary.p50),
      p90: Number(summary.p90),
      p99: Number(summary.p99),
      jankyPct: Number(summary.jankyPct),
      power: await readPowerState()
    })
  })

  handle('system:power', async (action: PowerAction): Promise<void> => {
    // Checked against the table rather than trusted: this crosses the bridge,
    // and the value goes to a command.
    if (!(await powerActions()).includes(action)) throw new Error(t('error.powerUnavailable'))
    // Restarting or turning the machine off ends this process as surely as
    // quitting does, so the session in progress has to be accounted for first —
    // otherwise the emulator is orphaned, RomM goes on reporting the game as up,
    // and the session's saves are neither pushed nor written down. Sleep is the
    // one that genuinely skips it: a session that comes back from sleep comes
    // back to the game it left. Switching to the desktop ends the session
    // Galleon runs in, so it counts with the two that end the process.
    if (action !== 'suspend') await rommix.shutdown()
    await power(action)
  })

  /**
   * Hand a web address to whatever the desktop opens links with.
   *
   * Restricted to http and https by `isWebAddress`, which says why and is the
   * same rule the window's own link handler applies.
   *
   * A companion to the QR code rather than a replacement for it: on the couch
   * there is often no browser to open, and on gamescope there is nowhere for
   * one to appear.
   */
  handle('system:openExternal', async (url: string): Promise<void> => {
    if (!isWebAddress(url)) {
      throw new RommError(t('error.onlyWebAddresses'))
    }
    log.info('app', 'opening a link in the desktop browser', { url })
    await shell.openExternal(url)
  })
}
