import type { SaveProgress } from '@shared/api'
import type {
  ConflictChoice,
  SaveAsset,
  SaveDeleteScope,
  SavePushPreview,
  SavesUploadState,
  SavesWaiting,
  SaveSyncResult
} from '@shared/types'
import type { RomMixApp } from '../app.ts'
import { saveContext } from '../gamecontext.ts'
import type { Handle } from './handler.ts'
import { throttledProgress } from './handler.ts'

/** One transfer's progress, on its way to the game screen. */
const saveProgress = (rommix: RomMixApp): ((progress: SaveProgress) => void) =>
  throttledProgress<SaveProgress>(rommix, 'saves:progress')

/** Moving saves and states between this device and RomM, in either direction. */
export function registerSaveIpc(rommix: RomMixApp, handle: Handle): void {
  const { saveSync } = rommix

  /**
   * Both ends of this ROM's saves, for the game screen's list.
   *
   * The context is optional here where every other save call requires it: a
   * game that is not downloaded still has saves worth looking at, it simply has
   * none of them on this device — and without a context there is no save tree
   * to scan, so every row comes back as the server's alone.
   */
  handle('saves:list', async (romId: number): Promise<SaveAsset[]> => {
    const local = await saveContext(rommix, romId).catch(() => null)
    return saveSync.listAssets(romId, local ?? undefined)
  })

  /**
   * Games whose saves are still on this disk and not on RomM.
   *
   * Read by the game's own page, which is the only screen that says anything
   * about them — and the only one with the button that answers them. See
   * `RomMixApp.waitingSaves`.
   */
  handle('saves:waiting', (): Promise<SavesWaiting[]> => rommix.waitingSaves())

  /** Whether every save this boot produced is on RomM, for Home. */
  handle('saves:uploadState', (): SavesUploadState => rommix.savesUploadState())

  handle('saves:pull', async (romId: number): Promise<SaveSyncResult> =>
    saveSync.pullNow(await saveContext(rommix, romId), saveProgress(rommix))
  )

  /**
   * Everything on this disk for this game, sent now.
   *
   * Clears the note that this game's saves were left behind, because after this
   * there is nothing left to leave: the push is unbounded in time and takes
   * whatever the emulator wrote, whenever it wrote it. See `sendUnsentSaves`.
   */
  handle('saves:push', async (romId: number): Promise<SaveSyncResult> => {
    const result = await saveSync.pushNow(await saveContext(rommix, romId), saveProgress(rommix))
    await rommix.recheckUnsentSaves(romId)
    await rommix.recheckPlayed(romId)
    return result
  })

  /**
   * What a push would send, for the confirmation dialog.
   *
   * A separate call rather than a flag on `saves:push`: the dialog has to be
   * answered between the two, and a push that returned "here is what I would
   * have done" would leave the renderer holding a decision the main process has
   * already half-made.
   */
  handle('saves:pushPreview', async (romId: number): Promise<SavePushPreview> =>
    saveSync.previewPush(await saveContext(rommix, romId))
  )

  /**
   * Send the files a confirmation dialog just approved.
   *
   * Named by path, and `pushSelected` intersects them with its own scan rather
   * than uploading what it is handed — the list came from this process in the
   * first place, and a path is not something the renderer gets to invent.
   */
  handle('saves:pushSelected', async (romId: number, paths: string[]): Promise<SaveSyncResult> => {
    // Journalled before the first byte goes, as the automatic push after a
    // session is (see `Launcher`): a process that dies mid-upload otherwise
    // leaves approved files unsent with nothing to say so. An earlier note is
    // another session's and is left for the catch-up to settle.
    const earlier = rommix.store.unsentSaves.some((row) => row.romId === romId)
    const journalled = rommix.store.settings.syncSavesUp
    if (journalled) rommix.store.noteUnsentSaves({ romId, since: 0 })
    const result = await saveSync.pushSelected(
      await saveContext(rommix, romId),
      paths,
      saveProgress(rommix)
    )
    // Approving the list is not the same as the list having gone. `uploadAssets`
    // carries on past a file the server refused, so this resolves with a count
    // of what failed, and those files keep a note for `recheckUnsentSaves` to
    // find rather than one transient toast as their only trace.
    if (result.failed > 0) rommix.noteUnsentSaves(romId, 0)
    else if (journalled && !earlier) rommix.store.clearUnsentSavesNoted({ romId, since: 0 })
    await rommix.recheckUnsentSaves(romId)
    await rommix.recheckPlayed(romId)
    return result
  })

  /**
   * The player's answer to a conflict, for one file.
   *
   * Rechecked afterwards for the same reason as an approved push: keeping this
   * device's copy can still fail on the wire, and keeping RomM's is what clears
   * a game whose only waiting file was the one in question.
   */
  handle(
    'saves:resolve',
    async (romId: number, choice: ConflictChoice): Promise<SaveSyncResult> => {
      const result = await saveSync.resolve(
        await saveContext(rommix, romId),
        choice,
        saveProgress(rommix)
      )
      if (choice.keep === 'device' && result.failed > 0) rommix.noteUnsentSaves(romId, 0)
      await rommix.recheckUnsentSaves(romId)
      await rommix.recheckPlayed(romId)
      return result
    }
  )

  /**
   * Delete one save or state from one end of the sync — this device, or RomM.
   *
   * One end, because the other is usually the copy being kept: deleting here is
   * how a bad local save is thrown away and RomM's pulled back over it. `id` is
   * null for a file only this device has, which has no server copy to remove
   * and is named instead.
   */
  handle(
    'saves:delete',
    async (
      romId: number,
      kind: 'save' | 'state',
      id: number | null,
      fileName: string,
      scope: SaveDeleteScope
    ): Promise<void> => {
      const local = await saveContext(rommix, romId).catch(() => null)
      await saveSync.deleteAsset(romId, kind, id, fileName, scope, local ?? undefined)
    }
  )
}
