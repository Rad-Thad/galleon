import { app } from 'electron'
import type { WatchPlayAnswer } from '@shared/types'
import type { RomMixApp } from '../app.ts'
import { JellyfinPlayback } from '../jellyfin/playback.ts'
import { jellyfinClientInfo, nodeFetch, requestWatch } from '../watch.ts'
import type { Handle } from './handler.ts'

/**
 * Playing a Watch item in mpv, and stopping it. Where it stopped comes back
 * on `watch:ended`, once the screen is Galleon's again; see `RomMixApp.watch`.
 */
export function registerWatchIpc(rommix: RomMixApp, handle: Handle): void {
  handle('watch:play', (itemId: unknown, resumeSeconds: unknown): Promise<WatchPlayAnswer> =>
    requestWatch(
      {
        session: () => rommix.store.jellyfinSession,
        info: () => jellyfinClientInfo(rommix.store.settings, app.getVersion()),
        reporter: (session, info) => new JellyfinPlayback(session, info, nodeFetch),
        player: rommix.watch,
        gameRunning: () => rommix.steam.playing !== null || rommix.launcher.playing !== null
      },
      itemId,
      resumeSeconds
    )
  )

  handle('watch:stop', () => rommix.watch.stop())
}
