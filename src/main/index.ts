import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { BrowserWindow, app, powerMonitor, protocol, safeStorage, screen } from 'electron'
import type { FocusState } from '@shared/api'
import {
  gamescopeReader,
  ownSteamApps,
  readFocusFacts,
  shortcutApp,
  x11Window
} from './focusstate.ts'
import { watchSleep } from './sleepwatch.ts'
import { IMAGE_SCHEME, RomMixApp } from './app.ts'
import { startCoreService, type CoreService } from './core-socket/service.ts'
import { startDownload } from './ipc/downloads.ts'
import { launchGame } from './ipc/game.ts'
import { registerIpc } from './ipc/index.ts'
import { log, logSession } from './log.ts'
import { armadaRoot } from './armadaroot.ts'
import { readArmadaStatus, readPowerState } from './powerstate.ts'
import { ensureRoot, profilePath, resolveRoot, rootPaths } from './root.ts'
import { RommClient } from './romm/index.ts'
import { ReadOnlyGuard } from './romm/guard.ts'
import { Store } from './store.ts'
import { AUTH_STORAGE_CHECK, authStorageScenario } from './selftestauth.ts'
import { reportRefusal, runAndReport, takeRequest } from './selftest.ts'
import { playRequested, readChildRequest } from './selftestchild.ts'
import { childSandbox, childSaveConfinement } from './selftestchildsave.ts'
import { uploadStateReporter } from './selftestchildstate.ts'
import { DOWNLOAD_CHECK, downloadScenario } from './selftestdownload.ts'
import { SDCARD_CHECK, sdCardScenario } from './selftestsdcard.ts'
import {
  cycleWindows,
  deviceCycle,
  devicePlan,
  emulatorScenarios,
  placeSaveBeside
} from './selftestemulators.ts'
import { MULTIDISC_CHECK, multidiscScenario } from './selftestmultidisc.ts'
import { padsScenarios } from './selftestpads.ts'
import { inputIdsByName } from './inputdevices.ts'
import {
  deviceWatchPlayer,
  WATCH_LIVE_CHECK,
  WATCH_PLAY_CHECK,
  watchLiveScenario,
  watchPlayScenario
} from './selftestwatch.ts'
import { noticeProbe, ownWindowsOnDisplay } from './selftestnowindow.ts'
import { IDENTITY_CHECK, identityScenario } from './selftestidentity.ts'
import { PROGRESS_CHECK, progressPage, progressScenario } from './selftestprogress.ts'
import { RESUME_CHECK, resumeScenario } from './selftestresume.ts'
import { REPORT_CHECK, pressReport, reportScenario } from './selftestreport.ts'
import { IMPORT_CHECK, importScenario, pressImport, rommixFingerprint } from './selftestimport.ts'
import { readRommixSignin } from './rommiximport.ts'
import {
  HEARTBEAT_CHECK,
  SCHEME_CHECK,
  heartbeatScenario,
  schemeProbeScenario
} from './selftestserver.ts'
import {
  STEAM_LAUNCH_CHECK,
  STEAM_LIST_CHECK,
  steamLaunchScenario,
  steamListScenario
} from './selfteststeam.ts'
import { watchInput } from './selftestinput.ts'
import { takeScreenshots } from './selftestshots.ts'
import { suspendPage, targetHalf } from './selftestsuspend.ts'
import {
  GRID_CHECK,
  askForProfile,
  askForProfileReply,
  runScroll,
  scrollLength,
  scrollScenario
} from './selftestscroll.ts'
import { POWER_READ_CHECK, powerReadScenario, readSysfsPower } from './selftestpower.ts'
import { POWER_HINT_CHECK, hintPage, powerHintScenario } from './selftesthint.ts'
import { PAIRING_SCREEN_CHECK, pairingPage, pairingScreenScenario } from './selftestpairing.ts'
import { PSP_DLC_CHECK, pspDlcScenario } from './selftestpspdlc.ts'
import { GAMEMODE_CHECK, gameModePage, gameModeScenario } from './selftestgamemode.ts'
import { KEYBOARD_CHECK, keyboardPage, keyboardScenario } from './selftestkeyboard.ts'
import { gameModeMarks, inGameMode } from './gamemode.ts'
import { IDLE_CHECK, idlePage, idleScenario, readTicks } from './selftestidle.ts'
import { SHORTCUT_ROUNDTRIP_CHECK, shortcutRoundtripScenario } from './selftestshortcut.ts'
import { FAKE_SERVER_CHECK, fakeServerScenario } from './selftestfakeromm.ts'
import { JOURNAL_CHECK, journalScenario } from './selftestjournal.ts'
import { fileSystemEnvironment } from './saveenv.ts'
import { BIOS_TARGETS_CHECK, biosTargetsScenario } from './selftestbios.ts'
import { MANUAL_CHECK, manualPage, manualScenario } from './selftestmanual.ts'
import { STARTUP_CHECK, startupScenario, startupStart, watchHome } from './selfteststartup.ts'
import { ROLLBACK_CHECK, rollbackScenario } from './selftestrollback.ts'
import { UPDATE_CHECK, readyPage, updateScenario, updateSource } from './selftestupdate.ts'
import { ADD_TO_STEAM_FLAG, addToSteamCommand } from './steam/addtosteamcli.ts'
import { Updater, buildStamp, runningCommit } from './update.ts'
import { StartLog } from './rollback.ts'
import { missingCardTest, missingCardTestUnder, readVolumes } from './volumes.ts'
import { currentUser } from './librarydefault.ts'

/** RomMix main process bootstrap. */

/**
 * Anything that escaped everywhere else.
 *
 * Neither handler stops the process: an unhandled rejection from a background
 * probe is not a reason to close a game the user is playing. What it is a
 * reason for is a line in the log, which is the only place such a failure has
 * ever been visible at all.
 */
process.on('uncaughtException', (cause) => log.error('app', 'uncaught exception', cause))
process.on('unhandledRejection', (cause) => log.error('app', 'unhandled rejection', cause))

// Must run before `app.ready`.
protocol.registerSchemesAsPrivileged([
  {
    scheme: IMAGE_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, bypassCSP: true }
  }
])

/**
 * The switches Chromium has to be given rather than told about later.
 *
 * These two land because Electron rebuilds the feature list once this file has
 * run. The display backend does not: Ozone is chosen in the browser process's
 * pre-sandbox start-up, before any of RomMix is loaded, and from
 * `XDG_SESSION_TYPE` alone — Wayland where it says so, X11 otherwise, with no
 * check that there is a compositor of that kind to connect to. Nothing
 * appended here can move it.
 *
 * That check is what a gamescope session needs, because it says Wayland and
 * then keeps its compositor on a socket name no generic application looks for,
 * leaving Chromium to connect to nothing and exit before it draws. The only
 * thing that answers it is `--ozone-platform` on the real command line, which
 * is why that decision belongs to the shell script the image execs before this
 * binary — see packaging/rommix-launcher.sh.
 */
function applyDisplayFlags(): void {
  app.commandLine.appendSwitch('enable-features', 'WaylandWindowDecorations')
  app.commandLine.appendSwitch('enable-smooth-scrolling')
}

// Before the single-instance lock, which starts enough of the browser process
// that later switches are read too late to matter.
applyDisplayFlags()

// Before the lock, which lives in the profile: a profile shared with stock
// RomMix, or between two Galleon homes, would let only one of them run at a
// time. See `profilePath`.
app.setPath('userData', profilePath())

if (process.argv.includes(ADD_TO_STEAM_FLAG)) {
  // A one-off from a terminal, beside a Galleon that may be open: no lock, no
  // root, no window, only Steam's own files. Ready first, so it speaks the
  // owner's language.
  void app
    .whenReady()
    .then(() => addToSteamCommand({ print: (line) => process.stdout.write(`${line}\n`) }))
    .then((code) => app.exit(code))
} else if (!app.requestSingleInstanceLock()) {
  // Only one instance may own the ROM tree and the download queue.
  // Nothing is written here and nothing is read: everything below touches the
  // *running* instance's files, and a second process writing a banner, a
  // rollover or a sweep into them splits one session across two files with no
  // marker in either.
  app.quit()
} else {
  // The root has to exist before the Store reads from it. Electron's own
  // userData stays outside it, in the profile above: it holds Chromium's
  // caches, cookies, GPU state and singleton locks, none of which belong in a
  // folder meant to hold the handful of files RomMix itself writes. A root
  // named by GALLEON_HOME is the exception, where everything stays inside it.
  ensureRoot()

  logSession({
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node
  })

  // Before the app exists, so not one request goes out ahead of the guard.
  const selfTest = takeRequest()
  if (selfTest?.kind === 'refused') reportRefusal(selfTest, app.getVersion())
  const guard = selfTest?.kind === 'request' ? new ReadOnlyGuard() : null

  // A home holds one or the other: the self-test's own Galleon, or the one it
  // starts beside itself to play and kill. See `selftestchild.ts`.
  const child = selfTest ? null : readChildRequest()

  const rommix = new RomMixApp()
  if (guard) {
    rommix.readOnly(guard)
    // Before the window, so not one frame names the server or the account.
    rommix.hideIdentity()
    rommix.dismissNotices()
  }
  if (child?.kind === 'child') {
    // Before the store is read by anything that could send, so the first
    // request already goes to the fake and nowhere else.
    rommix.serveOnly(child.request.fakeRomm.baseUrl, child.token)
    // Before anything is played or drained: every emulator it starts runs in
    // the self-test's sandbox, and save sync looks for its saves there and
    // nowhere else. See `childSandbox`.
    const owner = child.request.owner ?? null
    rommix.launcher.sandbox = childSandbox({ home: resolveRoot(), owner, parentEnv: process.env })
    rommix.saveSync.confine = childSaveConfinement(resolveRoot(), owner)
    // Nobody is at its window to approve a session's upload, and an upload
    // waiting on approval is never sent, so there is nothing to cut off.
    rommix.store.updateSettings({ confirmSavePush: false })
    // Its screens are photographed into the run's records, which must not
    // name the owner's server, offered from stock RomMix's sign-in.
    rommix.hideIdentity()
    rommix.dismissNotices()
  }
  /** Set by the first quit, so the second one is let through. See below. */
  let quitting = false
  /** The core socket, once it is up. Never in a self-test run. */
  let core: CoreService | null = null

  void app.whenReady().then(async () => {
    if (selfTest?.kind === 'refused' || child?.kind === 'refused') {
      app.exit(1)
      return
    }
    const took = log.since()
    // Not for a self-test or the child it plays: their starts and kills are
    // the test's own, in a home of their own, and `update.rollback` drives a
    // start log of its own. Before anything that could crash the start.
    if (!selfTest && !child) {
      const config = rootPaths().config
      await rommix.updates.watchStart(
        new StartLog(join(config, 'starts.json')),
        join(config, 'declined-build.json'),
        process.env.APPIMAGE
      )
    }
    rommix.registerImageProtocol()
    await rommix.chooseDefaultLibrary()
    const pruned = rommix.store.pruneInstalled()
    if (pruned > 0) log.info('library', 'dropped index entries whose files are gone', { pruned })
    // After the prune, so a game that has just left the index takes what was
    // written about it, and before anything can write more: adoption and the
    // back-fill both add records, and a sweep running alongside one would
    // measure a folder that is still being filled. See `OfflineCache.sweep`.
    await rommix.offline.sweep(rommix.store.installed)
    // Before any game can start: the settings a session set in an emulator's
    // own file and never took out again, because it never reached its end.
    await rommix.recoverSessionSettings()
    await rommix.refreshEmulators()
    // Every power and card read goes through one root, so a fixture run takes
    // the same path as a run on the Nova; outside a self-test it is `/`.
    const fixture = armadaRoot(process.env, selfTest?.kind === 'request')
    const host = fixture ?? '/'
    registerIpc(rommix, host)
    const window = rommix.createWindow()
    if (selfTest?.kind === 'request' && guard) {
      // Before anything else is run, so the time is Home's first arrival.
      const reached = watchHome(window.webContents)
      const stop = new AbortController()
      if (selfTest.request.abortOnInput) void watchInput(window.webContents, () => stop.abort())
      // None of what follows a normal start: an update check, the launcher
      // beside the image and the catch-up all write somewhere, and the
      // harness, not this app, decides what the run may touch.
      // Galleon's sleep (`watchSleep`) for `focus.suspend` alone: a self-test
      // run otherwise keeps it off.
      const sleepForCheck = (onState?: (state: FocusState) => void): (() => void) => {
        const stopSleep = watchSleep(window, {
          ownApps: ownSteamApps(),
          reader: gamescopeReader(),
          onRunning: (listener) => rommix.onRunning(listener),
          onState
        })
        return () => {
          stopSleep()
          // The checks after this one, and the screenshots, need the page
          // awake whatever the watch last said.
          window.webContents.send('focus:state', 'foreground')
        }
      }
      const behindTarget = targetHalf({
        watch: sleepForCheck,
        page: suspendPage(window.webContents),
        focused: async () => {
          const reader = gamescopeReader()
          try {
            return await reader.read()
          } finally {
            reader.close()
          }
        },
        ownApps: ownSteamApps(),
        facts: () => readFocusFacts(x11Window(window.getNativeWindowHandle())),
        targetApp: shortcutApp(selfTest.request.steamTarget ?? '')
      })
      const code = await runAndReport({
        request: selfTest.request,
        scenarios: new Map([
          [
            STARTUP_CHECK,
            startupScenario({
              reached,
              start: startupStart(process.env, performance.timeOrigin),
              power: () => readPowerState(host, { status: readArmadaStatus })
            })
          ],
          [IDENTITY_CHECK, identityScenario({ version: app.getVersion(), commit: buildStamp() })],
          [HEARTBEAT_CHECK, heartbeatScenario(rommix.client)],
          [
            SCHEME_CHECK,
            schemeProbeScenario(rommix.client, () => rommix.store.server?.baseUrl ?? null)
          ],
          [
            AUTH_STORAGE_CHECK,
            authStorageScenario({
              home: resolveRoot(),
              configDir: rootPaths().config,
              token: () => {
                const { clientToken, accessToken } = rommix.store.credentials
                return clientToken ?? accessToken
              },
              keyringAvailable: () => safeStorage.isEncryptionAvailable(),
              restart: () => {
                const store = new Store(rootPaths().config)
                const client = new RommClient(store)
                client.readOnly(guard)
                return { credentials: store.credentials, me: () => client.me() }
              }
            })
          ],
          [
            UPDATE_CHECK,
            updateScenario({
              rehearse: (dir, signal) =>
                rommix.updates.rehearse(dir, signal, updateSource(process.env, true)),
              home: resolveRoot(),
              installed: process.env.APPIMAGE ?? null,
              // The status as it is once an image is staged; nothing is
              // staged for real, so no restart could pick anything up.
              showReady: readyPage(
                window.webContents,
                () => ({
                  ...rommix.updates.status,
                  state: 'ready',
                  latest: rommix.updates.status.latest ?? rommix.updates.status.current,
                  readyPath: null
                }),
                () => rommix.updates.status,
                rommix.updates.status.restartBlocked
              ),
              resultsDir: selfTest.request.resultsDir
            })
          ],
          [
            ROLLBACK_CHECK,
            rollbackScenario({
              home: resolveRoot(),
              installed: process.env.APPIMAGE ?? null,
              commit: runningCommit(),
              // Its own updater, telling no one: the offer it makes is the
              // rehearsal's, never put in front of the screen.
              updater: () => new Updater(rommix.store, () => undefined)
            })
          ],
          [
            GRID_CHECK,
            scrollScenario({
              client: rommix.client,
              synthetic: () => rommix.client.offerSynthetic(),
              scroll: (platformId, signal, scrollMs) =>
                runScroll(window.webContents, platformId, signal, scrollMs),
              scrollMs: scrollLength(process.env),
              power: () => readPowerState(host, { status: readArmadaStatus }),
              sample: () => readPowerState(host),
              askForProfile: (profile, signal) =>
                askForProfileReply(selfTest.request.handshakeDir, profile, signal),
              displayHz: () => screen.getPrimaryDisplay().displayFrequency || 60,
              pageTimes: rommix.pageTimes
            })
          ],
          [
            POWER_READ_CHECK,
            powerReadScenario({
              power: () => readPowerState(host),
              status: readArmadaStatus,
              sysfs: () => readSysfsPower(host),
              askForProfile: (profile, signal) =>
                askForProfile(selfTest.request.handshakeDir, profile, signal)
            })
          ],
          [
            POWER_HINT_CHECK,
            powerHintScenario({
              power: () => readPowerState(host, { status: readArmadaStatus }),
              askForProfile: (profile, signal) =>
                askForProfile(selfTest.request.handshakeDir, profile, signal),
              store: rommix.store,
              ...hintPage(window.webContents),
              resultsDir: selfTest.request.resultsDir
            })
          ],
          [
            PAIRING_SCREEN_CHECK,
            pairingScreenScenario({
              ...pairingPage(window.webContents),
              resultsDir: selfTest.request.resultsDir
            })
          ],
          [
            GAMEMODE_CHECK,
            gameModeScenario({
              gameMode: () => inGameMode(),
              marks: () => gameModeMarks(),
              ...gameModePage(window.webContents),
              resultsDir: selfTest.request.resultsDir
            })
          ],
          [
            KEYBOARD_CHECK,
            keyboardScenario({
              ...keyboardPage(window.webContents),
              resultsDir: selfTest.request.resultsDir
            })
          ],
          [
            MANUAL_CHECK,
            manualScenario({
              client: rommix.client,
              page: manualPage(window.webContents),
              resultsDir: selfTest.request.resultsDir
            })
          ],
          [
            IDLE_CHECK,
            idleScenario({
              processes: () => app.getAppMetrics().map(({ pid, type }) => ({ pid, type })),
              ticks: readTicks,
              page: idlePage(window.webContents),
              power: () => readPowerState(host, { status: readArmadaStatus }),
              askForProfile: (profile, signal) =>
                askForProfile(selfTest.request.handshakeDir, profile, signal)
            })
          ],
          [
            DOWNLOAD_CHECK,
            downloadScenario({
              client: rommix.client,
              downloads: rommix.downloads,
              library: rommix.library,
              store: rommix.store,
              home: resolveRoot()
            })
          ],
          [
            PSP_DLC_CHECK,
            pspDlcScenario({
              client: rommix.client,
              library: rommix.library,
              store: rommix.store,
              home: resolveRoot()
            })
          ],
          [
            SDCARD_CHECK,
            sdCardScenario({
              root: fixture,
              volumes: () => readVolumes({ root: fixture }),
              user: currentUser(),
              missingCards: () => (fixture ? missingCardTestUnder(fixture) : missingCardTest()),
              store: rommix.store,
              library: rommix.library,
              download: (home) =>
                downloadScenario({
                  client: rommix.client,
                  downloads: rommix.downloads,
                  library: rommix.library,
                  store: rommix.store,
                  home
                })
            })
          ],
          [
            PROGRESS_CHECK,
            progressScenario({
              client: rommix.client,
              downloads: rommix.downloads,
              library: rommix.library,
              store: rommix.store,
              page: progressPage(window.webContents)
            })
          ],
          [
            RESUME_CHECK,
            resumeScenario({
              client: rommix.client,
              downloads: rommix.downloads,
              library: rommix.library,
              store: rommix.store,
              wake: rommix.wake,
              logText: () => readFile(log.path(), 'utf8')
            })
          ],
          [
            REPORT_CHECK,
            reportScenario({ home: resolveRoot(), press: () => pressReport(window.webContents) })
          ],
          [
            IMPORT_CHECK,
            importScenario({
              found: () => readRommixSignin(homedir()),
              fingerprint: rommixFingerprint,
              store: rommix.store,
              press: () => pressImport(window.webContents)
            })
          ],
          [STEAM_LIST_CHECK, steamListScenario()],
          [
            STEAM_LAUNCH_CHECK,
            steamLaunchScenario({
              beforeLaunch: behindTarget.beforeLaunch,
              whileStarted: behindTarget.whileStarted
            })
          ],
          [SHORTCUT_ROUNDTRIP_CHECK, shortcutRoundtripScenario({ work: resolveRoot() })],
          [FAKE_SERVER_CHECK, fakeServerScenario({ work: resolveRoot() })],
          [
            JOURNAL_CHECK,
            journalScenario({
              work: resolveRoot(),
              // This same Galleon, started as this one was: the packaged
              // image is its own program and an unpackaged one is Electron
              // given the app's folder, each with the switches this one got
              // (the launcher script's backend choice among them). Switches
              // only, since an operand can be a URL carrying a token.
              command: {
                file: process.execPath,
                args: [
                  ...(app.isPackaged ? [] : [app.getAppPath()]),
                  ...process.argv.slice(1).filter((arg) => arg.startsWith('--'))
                ]
              }
            })
          ],
          [
            BIOS_TARGETS_CHECK,
            biosTargetsScenario({
              emulators: () => rommix.ensureEmulators(),
              plan: devicePlan(resolveRoot()),
              env: fileSystemEnvironment(),
              home: resolveRoot()
            })
          ],
          [
            WATCH_PLAY_CHECK,
            watchPlayScenario({
              player: deviceWatchPlayer(() => rommix.reclaimScreen()),
              windows: () => cycleWindows(),
              work: resolveRoot(),
              version: app.getVersion()
            })
          ],
          [
            WATCH_LIVE_CHECK,
            watchLiveScenario({
              player: deviceWatchPlayer(() => rommix.reclaimScreen()),
              windows: () => cycleWindows(),
              work: resolveRoot(),
              version: app.getVersion()
            })
          ],
          [
            MULTIDISC_CHECK,
            multidiscScenario({
              home: resolveRoot(),
              playlist: selfTest.request.playlist,
              emulators: () => rommix.ensureEmulators(),
              plan: devicePlan(resolveRoot()),
              cycle: deviceCycle(process.env, undefined, () => rommix.reclaimScreen())
            })
          ],
          ...padsScenarios(selfTest.request.checks, {
            home: resolveRoot(),
            payloads: selfTest.request.payloads,
            emulators: () => rommix.ensureEmulators(),
            plan: devicePlan(resolveRoot()),
            cycle: deviceCycle(process.env, undefined, () => rommix.reclaimScreen()),
            sdlControllerConfig: process.env.SDL_GAMECONTROLLERCONFIG,
            padIds: () => inputIdsByName()
          }),
          ...emulatorScenarios(selfTest.request.checks, {
            home: resolveRoot(),
            payloads: selfTest.request.payloads,
            savingPayloads: selfTest.request.savingPayloads,
            emulators: () => rommix.ensureEmulators(),
            plan: devicePlan(resolveRoot()),
            cycle: deviceCycle(process.env, undefined, () => rommix.reclaimScreen()),
            placeSave: placeSaveBeside(resolveRoot()),
            noNewWindow: {
              windows: ownWindowsOnDisplay(),
              browserWindows: () => BrowserWindow.getAllWindows().length,
              cover: (emulator) =>
                rommix.send(
                  'running:state',
                  emulator === null
                    ? { running: false, romId: null, emulator: null, stage: null }
                    : { running: true, romId: null, emulator, stage: null }
                ),
              download: (context, picked) =>
                downloadScenario({
                  client: rommix.client,
                  downloads: rommix.downloads,
                  library: rommix.library,
                  store: rommix.store,
                  home: resolveRoot(),
                  picked
                })(context).then((answered) => (Array.isArray(answered) ? answered[0] : answered)),
              noticeShown: noticeProbe(window.webContents)
            },
            suspend: {
              watch: sleepForCheck,
              cover: (emulator) =>
                rommix.send(
                  'running:state',
                  emulator === null
                    ? { running: false, romId: null, emulator: null, stage: null }
                    : { running: true, romId: null, emulator, stage: null }
                ),
              page: suspendPage(window.webContents)
            },
            // run.sh asks for `focus.suspend` after `steam.launch`, so this
            // half is measured by then; a run without the target has none,
            // and the check cannot pass on the emulators alone.
            suspendTarget: behindTarget.half
          })
        ]),
        guard,
        signal: stop.signal,
        screenshots: (screens, signal) =>
          takeScreenshots({
            contents: window.webContents,
            resultsDir: selfTest.request.resultsDir,
            screens,
            signal
          }),
        version: app.getVersion()
      })
      quitting = true
      await rommix.shutdown()
      app.exit(code)
      return
    }
    if (child?.kind === 'child') {
      // Only what playing and sending saves need. An update, the launcher
      // beside the image and the core socket all reach past this home, and
      // the core socket would answer the bridge for the owner's Galleon.
      // Before anything can change the answer, and with the first one too:
      // the parent reads each answer this start's Home shows.
      const report = uploadStateReporter({ home: resolveRoot(), contents: window.webContents })
      rommix.watchUploadState((state) => void report(state))
      rommix.connection.start()
      rommix.wake.start(powerMonitor)
      void rommix.catchUp()
      log.info('app', 'ready as a self-test child', { ms: took() })
      void playRequested(child.request, {
        home: resolveRoot(),
        download: (romId) => startDownload(rommix, romId),
        whenIdle: () => rommix.downloads.whenIdle(),
        installed: (romId) => rommix.library.installedNow(romId) !== undefined,
        launch: (romId) => launchGame(rommix, romId),
        running: (romId) => rommix.launcher.running === romId,
        stop: () => void rommix.launcher.stop()
      })
      return
    }
    // Not in a self-test run or its child, which returned above: their windows
    // are probed and photographed, and must draw whatever is in front of them.
    watchSleep(window, {
      ownApps: ownSteamApps(),
      reader: gamescopeReader(),
      onRunning: (listener) => rommix.onRunning(listener)
    })
    // After the window, which is what the first result is announced to. The
    // check itself is delayed — see `Updater.schedule`.
    rommix.updates.schedule()
    // Not part of that schedule: the launcher beside the image is brought into
    // step whatever the update policy says. See `Updater.refreshSteamLauncher`.
    void rommix.updates.refreshSteamLauncher()
    // Likewise: both of these push to the renderer, and both are things the
    // interface should not be waiting on. The catch-up needs a server and is
    // run again by the watch the moment there is one. See `RomMixApp.catchUp`.
    rommix.connection.start()
    rommix.wake.start(powerMonitor)
    void rommix.catchUp()
    // Not in a self-test run, which returned above: the device tests ask the
    // owner's own Galleon whether it is idle through this socket and its state
    // file, and a test instance answering for it would be believed.
    void startCoreService({
      env: process.env,
      observe: () => rommix.coreObservation(),
      quitApp: () => app.quit(),
      quitEmulator: () => rommix.launcher.stop(),
      pauseDownloads: () => rommix.downloads.pauseAll(),
      resumeDownloads: () => rommix.downloads.resumePaused()
    })
      .then((service) => {
        if (!service) {
          log.info('core', 'no runtime directory, so no core socket')
          return
        }
        // A quit asked for while the socket was starting may already be past
        // the close, and a socket going early during a shutdown only reads as
        // busy to the bridge.
        if (quitting) {
          void service.close()
          return
        }
        core = service
        // A download starting or finishing changes whether Galleon is idle, and
        // the bridge should not have to wait for the next refresh to see it.
        rommix.downloads.on('update', service.refresh)
      })
      .catch((cause) => log.warn('core', 'no core socket', { reason: (cause as Error).message }))
    log.info('app', 'ready', { ms: took() })
  })

  app.on('second-instance', () => {
    log.info('app', 'second instance started, focusing this one')
    const [window] = BrowserWindow.getAllWindows()
    if (window) {
      if (window.isMinimized()) window.restore()
      window.focus()
    }
  })

  app.on('window-all-closed', () => {
    log.info('app', 'last window closed, quitting')
    app.quit()
  })

  /**
   * The quit waits for the shutdown, which is why it has to be stopped once.
   *
   * `before-quit` is synchronous and `app.quit()` does not wait for anything
   * started in it — but closing the emulator and sending the session's saves
   * up cannot be done synchronously. So the first quit is turned down, the
   * work is done, and the quit is asked for again: `shutdown` has already run
   * by then and returns the same promise, so the second pass falls straight
   * through.
   */
  app.on('before-quit', (event) => {
    if (quitting) return
    quitting = true
    event.preventDefault()
    // The socket and the state file go only once the shutdown is done, so the
    // answer to the `quit-app` that started it is out, and a save still going
    // up during it is reported as busy rather than not at all.
    void rommix
      .shutdown()
      .then(() => core?.close())
      .finally(() => app.quit())
  })
}
