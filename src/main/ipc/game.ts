import type { EmulatorDescriptor, LaunchFilesContext } from '@config/emulators'
import { localize } from '@shared/i18n'
import type { LaunchChoice, LaunchResult, RommRom } from '@shared/types'
import type { RomMixApp } from '../app.ts'
import { i18n, t } from '../i18n.ts'
import { log } from '../log.ts'
import { fileSystemEnvironment } from '../saveenv.ts'
import { realHome } from '../xdg.ts'
import { RommError } from '../romm/index.ts'
import { shouldRefreshAchievements } from '../retroachievements.ts'
import { launchContext, launcherKey, launchOptions, romFor } from '../gamecontext.ts'
import type { Handle } from './handler.ts'

/**
 * What a launch of `system` gives the emulator for its session, with the
 * variant the launch runs (`LaunchOptions.effective`, not the recorded choice,
 * which is null until the player has been asked). Copied so the answer
 * crosses IPC as plain data.
 */
export function appliedSettings(
  descriptor: Pick<EmulatorDescriptor, 'sessionSettings' | 'sessionHeldBack'> | null | undefined,
  system: string,
  variant: string | undefined,
  player?: LaunchFilesContext['player']
): LaunchChoice['applied'] {
  const settings = descriptor?.sessionSettings?.({ system, variant }) ?? []
  // What the player's own install would have the launch leave out is not
  // applied, so the page does not list it.
  const held =
    descriptor?.sessionHeldBack?.({
      system,
      variant,
      session: settings,
      launcherDir: '',
      player
    }) ?? []
  return settings
    .filter((setting) => !held.includes(setting))
    .map(({ section, key, value }) => ({ section, key, value }))
}

/** Starting a game, and stopping the emulator that is running one. */
export function registerGameIpc(rommix: RomMixApp, handle: Handle): void {
  const { launcher } = rommix

  /**
   * What this game can be run with.
   *
   * Asked before launching so the renderer can put the question up front rather
   * than after a failure. An emulator with one way to run the system answers
   * with a single option and nothing is asked.
   */
  handle('game:variants', async (romId: number): Promise<LaunchChoice> => {
    const { installed, emulator } = await launchContext(rommix, romId)
    const { descriptor, options, chosen, effective } = launchOptions(
      rommix,
      emulator,
      installed.system
    )

    return {
      system: installed.system,
      emulatorId: emulator.id,
      emulatorName: emulator.name,
      // Resolved here, so the renderer is handed sentences rather than keys.
      setupNotes: (descriptor?.setupNotes ?? []).map((note) => localize(note, i18n())),
      options: options.map((option) => ({ ...option })),
      chosen,
      applied: appliedSettings(descriptor, installed.system, effective, {
        home: realHome(),
        configDir: emulator.configDir,
        env: fileSystemEnvironment(),
        // The file a launch would be given; the game's folder when none can
        // be named yet, since the page is asked before the launch checks it.
        romPath: await rommix.library.launchTarget(installed).catch(() => installed.path)
      })
    }
  })

  handle('game:launch', (romId: number, variant?: string) => launchGame(rommix, romId, variant))

  // A Steam game is Steam's to close: either press only says the player is
  // back. See `SteamSession`.
  handle('running:stop', () => {
    if (rommix.steam.end()) return
    log.info('game', 'stop requested from the interface')
    launcher.stop()
  })

  handle('running:force', () => {
    if (rommix.steam.end()) return
    log.warn('game', 'force close requested from the interface')
    launcher.stop(true)
  })
}

/**
 * Start a game that is already on disk, and wait for its session to end.
 *
 * The interface's Play, and the self-test child's request to play
 * (`playRequested`), which has no interface to press it in.
 */
export async function launchGame(
  rommix: RomMixApp,
  romId: number,
  variant?: string
): Promise<LaunchResult> {
  const { store, library, launcher } = rommix
  // Said before anything is fetched; `Launcher.screenTaken` is what holds,
  // since a playback can start during the awaits below.
  if (rommix.watch.playing) throw new RommError(t('launch.alreadyRunning'))
  const { installed, emulator } = await launchContext(rommix, romId)
  const { effective, noLauncher } = launchOptions(rommix, emulator, installed.system)

  // An emulator that claims the system but has no launcher here for it. Said
  // plainly and before the spawn: the alternative is a script that is not
  // there being exec'd, which surfaces as a game that does nothing.
  if (noLauncher) {
    throw new RommError(
      t('launch.launcherMissing', { emulator: emulator.name, system: installed.system })
    )
  }

  // Remembered so the question is asked once per system rather than before
  // every game.
  const key = launcherKey(emulator.id, installed.system)
  // What was asked for, then what a launch resolves to by itself — which is
  // the recorded choice, or the first *usable* option. Passing nothing would
  // let the descriptor fall back to the head of its table, the one row this
  // machine may not have. `saveContext` reads the same field.
  const chosen = variant ?? effective
  if (variant && variant !== store.settings.systemLaunchers[key]) {
    store.updateSettings({
      systemLaunchers: { ...store.settings.systemLaunchers, [key]: variant }
    })
  }

  const rom = await romFor(rommix, romId)

  log.info('game', 'launch requested', {
    romId,
    name: rom.name ?? rom.fs_name,
    system: installed.system,
    emulator: emulator.id,
    variant: chosen ?? null
  })

  rommix.send('running:state', { running: true, romId, stage: null })
  try {
    const result = await launcher.launch({
      rom,
      // Never `installed.path`: for a multi-file game that is the directory,
      // and an emulator can only be given a file.
      romPath: await library.launchTarget(installed),
      system: installed.system,
      emulator,
      variant: chosen,
      // Re-sent as the same "running" state it already is, so the screen has
      // one thing to read rather than two that could disagree about whether a
      // game is up.
      onStage: (stage) => rommix.send('running:state', { running: true, romId, stage })
    })

    await refreshAchievements(rommix, rom)
    return result
  } finally {
    rommix.send('running:state', { running: false, romId: null, stage: null })
    rommix.reclaimScreen()
  }
}

/**
 * Have RomM look at RetroAchievements again, now that a session has ended.
 *
 * Here rather than in `Launcher`, which accounts for the session itself and
 * knows nothing about who is signed in — and the answer has to reach the
 * screen, which is this side of the bridge.
 *
 * The new status is pushed rather than left for the watch to find: `settle`
 * announces a change of *shape* — connected, offline, configured — and what
 * changed here is inside a status that still says exactly what it said before.
 *
 * Best effort throughout, like the play session it follows. Nothing here is
 * worth failing a launch that has already happened over, and a server that
 * refused is a tab that is as right as it was a minute ago.
 */
async function refreshAchievements(rommix: RomMixApp, rom: RommRom): Promise<void> {
  const user = rommix.connection.current?.user ?? null
  if (!user || !shouldRefreshAchievements(rom, user)) return

  try {
    await rommix.client.refreshAchievements(user.id)
    rommix.send('server:status', await rommix.connection.refresh())
  } catch (cause) {
    log.warn('game', 'could not refresh RetroAchievements', {
      romId: rom.id,
      reason: (cause as Error).message
    })
  }
}
