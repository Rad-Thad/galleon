/**
 * What is on this device's disk, and what a reconciliation pass made of it.
 *
 * The index behind the Downloads screen: it is written when a game is
 * installed and read without the server, which is what lets the screen work
 * with RomM out of reach.
 */

import type { EmulatorId } from '../../config/emulators/types.ts'

/**
 * The `InstalledRom.emulatorId` recorded for a game in RomMix's shared tree.
 *
 * Not an emulator, on purpose: with shared storage there may not be one — the
 * whole point is that a Switch game can be downloaded before Eden is installed.
 * A sentinel rather than an empty string so the index has something to compare
 * against when the setting changes, and the game screen has something to
 * print.
 */
export const SHARED_LIBRARY = 'rommix:shared'

/** A ROM that exists on local disk. */
export interface InstalledRom {
  romId: number
  /** Absolute path to the file (or the game directory for multi-file ROMs). */
  path: string
  /**
   * The file to hand an emulator. Equal to `path` for a single file; for a
   * multi-file game it is the disc descriptor or playlist inside the
   * directory, because emulators cannot be given a directory.
   */
  launchPath: string
  /**
   * The game's name as RomM knows it. Recorded at install time because the
   * Downloads screen has only this index to work from — it never fetches the
   * library — and a filename is a poor substitute for a title.
   */
  name: string
  /** RomM cover path, for the same reason. Null when the game has no artwork. */
  coverPath: string | null
  /**
   * Every file the game is made of, relative to `path` where that is a
   * directory, and one entry for an ordinary single ROM.
   *
   * Recorded by whatever put the game there — see `unpack` and `adopt` — rather
   * than read back off the folder afterwards. A listing taken later is a
   * listing of whatever is in there now, which for a game RomMix installed is
   * the same thing only for as long as nothing else writes beside it.
   */
  files: string[]
  /** ES-DE system id — the folder name, and RomMix's internal platform key. */
  system: string
  /** RomM's display name for the platform, e.g. "Sega Mega Drive". */
  platformName: string
  sizeBytes: number
  installedAt: string
  /** Set when the ROM was installed as an extracted directory. */
  isDirectory: boolean
  /**
   * The emulator whose library this copy was written into.
   *
   * Each emulator keeps its games in its own tree, so a ROM downloaded for
   * RetroDECK is simply not present for Eden. Recording which emulator was
   * current at install time is what lets RomMix stop claiming a game is
   * downloaded after the platform has been pointed at a different emulator —
   * the file is still on disk, but not where the emulator now in charge looks.
   *
   */
  emulatorId: EmulatorId
  /**
   * The game is on a card that is not mounted now (see `isOnMissingCard`).
   *
   * Worked out each time the list is read and never written to the index: the
   * card can come back at any moment, and the game with it. Until then it is
   * neither playable nor something to download again.
   */
  cardMissing?: true
  /**
   * The extras Galleon placed for this game in its emulator's own folder for
   * them (see `GameExtras`), and the folder: what is removed with the game.
   *
   * Only what Galleon itself wrote, so removing the game never takes a file
   * of the player's that happens to share a name.
   */
  extras?: { root: string; placed: string[] }
}

/** What a "sync downloaded games" pass changed. */
export interface LibrarySyncResult {
  /** ROMs on the server that were checked against the disk. */
  checked: number
  /** Entries dropped because the file they pointed at is gone. */
  removed: number
  /** ROMs found sitting on disk that the index did not know about. */
  adopted: number
}

/** A game the library move would carry, as the confirmation lists it. */
export interface LibraryMoveGame {
  romId: number
  name: string
  system: string
  from: string
  to: string
  /**
   * Everything carried, by where it is and where it goes. A folder for a game
   * in a folder of its own; for a loose one, each of its files in the system
   * folder, since a disc image's companions sit beside it under their own names.
   */
  parts: Array<{ from: string; to: string }>
  /** Measured off the disk now, not the size recorded at install. */
  sizeBytes: number
}

/**
 * What changing the library folder would move, worked out before anything is.
 * See `planLibraryMove`.
 */
export interface LibraryMovePlan {
  from: string
  to: string
  /** Why the move cannot be made at all; null when it can. */
  refused: 'same-folder' | 'inside-library' | null
  games: LibraryMoveGame[]
  totalBytes: number
  /** Games in the index whose files are not on the disk now: nothing to carry. */
  missing: number[]
  /** Games something else already occupies the place of in the new folder. */
  taken: number[]
  /** Both folders on one drive: the games are renamed, not copied. */
  sameDrive: boolean
  /** Room left where the new folder is, or null where it cannot be measured. */
  freeBytes: number | null
  fits: boolean
}

/** What a library move did, game by game. See `moveLibrary`. */
export interface LibraryMoveResult {
  moved: number[]
  /** Left where they are: something already occupies their place. */
  skipped: number[]
  /** The game the move stopped at, and why, when it did not finish. */
  failed: { romId: number; reason: string } | null
  /** Originals of moved games that could not be removed, still taking room. */
  leftovers: string[]
}

/** A move asked for from Settings, and the library folder it left in effect. */
export interface LibraryFolderChange extends LibraryMoveResult {
  /**
   * The value of `Settings.libraryRoot` now: the new folder once every game
   * has moved, the old one when the move stopped part-way.
   */
  libraryRoot: string
}

/** Stock RomMix's games, as Settings offers to adopt or move them. */
export interface StockLibraryOffer {
  /** Games in stock RomMix's folder that Galleon's index does not have yet. */
  adoptable: number
  /** What moving them into the library would carry, with each one's size. */
  plan: LibraryMovePlan
}

/** A folder the library can be moved to, as Settings offers it. */
export interface LibraryFolderChoice {
  /** The value for `Settings.libraryRoot`: '' for the root's own folder. */
  libraryRoot: string
  /** The folder itself, '' resolved. */
  path: string
  /** The card's label, or null for internal storage. */
  label: string | null
  /** Room left there, or null where it cannot be measured. */
  freeBytes: number | null
  /** The library is there now. */
  current: boolean
}
