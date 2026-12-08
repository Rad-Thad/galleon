import { safeStorage } from 'electron'
import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { hostname } from 'node:os'
import { dirname, join } from 'node:path'
import { DATE_FORMATS, DEFAULT_DATE_FORMAT, LOCALES } from '@shared/i18n'
import { AUTH_MODES, DEFAULT_THEME, ROM_STORAGES, THEMES, UPDATE_POLICIES } from '@shared/types'
import type {
  InstalledRom,
  PendingDownload,
  PlayedThisBoot,
  EmulatorSession,
  ServerConfig,
  Settings,
  UnsentSaves
} from '@shared/types'
import type { JellyfinSession } from './jellyfin/auth.ts'
import { log } from './log.ts'
import { missingCardTest } from './volumes.ts'

/**
 * On-disk state for RomMix.
 *
 * Lives in `config/` inside RomMix's root (see `root.ts`), so all of this sits
 * beside the emulators RomMix installed rather than in a hidden per-app
 * directory. Electron's own userData is left where it is: it holds Chromium's
 * caches and lock files, which are not RomMix's state and would follow the
 * folder around. Three files:
 *
 *   settings.json        user preferences + the configured server (no secrets)
 *   credentials.bin      the RomM tokens, readable by this user only (ADR 0009)
 *   jellyfin.bin         the Jellyfin session, kept the same way
 *   downloaded_roms.json a cache of which ROMs are on disk, not the authority on
 *                        it; `DownloadManager.adopt` reconciles it against the
 *                        files
 *   migrations.json      the one-off steps this folder has already been through
 *   unsent_saves.json    games played away from the server, with saves still here
 *   unsent_play.json     play RomM has not been told of yet
 */

/** One span somebody played a game for, as `unsent_play.json` keeps it. */
export interface UnsentPlay {
  romId: number
  /** ISO 8601, as RomM is sent it. */
  startedAt: string
  endedAt: string
}

interface StoredCredentials {
  accessToken: string | null
  refreshToken: string | null
  /** Long-lived `rmm_...` client token, used instead of the OAuth pair. */
  clientToken: string | null
  /**
   * The id RomM knows this machine by — see `RommClient.deviceId`.
   *
   * From pairing, which hands one back with the token, or from registering,
   * which is how a client token gets one. Beside the credentials because it
   * belongs to the account those credentials are for.
   */
  deviceId: string | null
}

/**
 * What can open a credential file written encrypted, before ADR 0009.
 *
 * Electron's `safeStorage` in the app; a stand-in in the tests, which have no
 * Electron and so no keyring to give either order of sessions a test.
 */
export type Keyring = Pick<typeof safeStorage, 'decryptString'>

/** The credential file and its folder: nobody but this user reads either. */
const CREDENTIALS_MODE = 0o600
const DIR_MODE = 0o700

/**
 * Hold a file or folder to `mode`, putting it back if something loosened it.
 *
 * A copy, an unpack or a hand-run `chmod` between starts can each leave the
 * tokens readable by others, and a mode is only set by whatever writes next —
 * which, for a client token that never refreshes, may be never. A filesystem
 * that refuses the change is reported and lived with: refusing to start would
 * not make the file any safer.
 */
function holdMode(path: string, mode: number): void {
  try {
    if (!existsSync(path)) return
    const was = statSync(path).mode & 0o777
    if (was === mode) return
    chmodSync(path, mode)
    log.warn('store', 'permissions others could read were tightened', {
      path,
      was: was.toString(8),
      now: mode.toString(8)
    })
  } catch (cause) {
    log.warn('store', 'permissions could not be tightened', {
      path,
      reason: (cause as Error).message
    })
  }
}

const EMPTY_CREDENTIALS: StoredCredentials = {
  accessToken: null,
  refreshToken: null,
  clientToken: null,
  deviceId: null
}

function defaultSettings(): Settings {
  return {
    systemEmulators: {},
    emulatorPaths: {},
    systemLaunchers: {},
    emulatorRoots: {},
    systemOverrides: {},
    emulatorPriority: [],
    // One folder for everything, which is the answer that keeps working: a
    // platform pointed at another emulator moves nothing and re-downloads
    // nothing, and a game can be fetched before the thing that runs it is
    // installed at all. It costs one setup step per emulator, which the
    // pre-flight check names.
    //
    // Only a fresh installation reads this. Anything that has ever connected to
    // a server has the whole settings object on disk — `persistSettings` writes
    // it entire — so an existing library stays exactly where it was put.
    romStorage: 'rommix',
    // The root's own folder, which is where every library written before this
    // setting existed already is. A fresh installation may move it to the SD
    // card before anything is downloaded; see `chooseDefaultLibrary`.
    libraryRoot: '',
    setupComplete: false,
    syncSavesDown: true,
    syncSavesUp: true,
    navigationSounds: true,
    confirmUninstall: true,
    confirmSavePush: true,
    dismissedNotices: [],
    powerProfileSeen: '',
    perfOverlay: false,
    uiScale: 0,
    theme: DEFAULT_THEME,
    // The desktop's own language, until somebody says otherwise in Settings.
    language: 'auto',
    dateFormat: DEFAULT_DATE_FORMAT,
    // Nothing on a Linux desktop updates an AppImage on RomMix's behalf, so the
    // default is the one that keeps an installation current on its own.
    updates: 'auto',
    // A release candidate is published to be tried, not to be rolled out, so it
    // is offered only to installations that asked for one.
    updatePrereleases: false,
    deviceId: randomUUID(),
    deviceName: `Galleon @ ${hostname()}`
  }
}

/** Does a value have the shape a settings field is declared with? */
type Check<T> = (value: unknown) => value is T

const isBoolean: Check<boolean> = (value): value is boolean => typeof value === 'boolean'
const isNumber: Check<number> = (value): value is number =>
  typeof value === 'number' && Number.isFinite(value)
const isString: Check<string> = (value): value is string => typeof value === 'string'
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isStringList: Check<string[]> = (value): value is string[] =>
  Array.isArray(value) && value.every(isString)
const isStringRecord: Check<Record<string, string>> = (value): value is Record<string, string> =>
  isRecord(value) && Object.values(value).every(isString)
const oneOf =
  <T extends string>(options: readonly T[]): Check<T> =>
  (value): value is T =>
    isString(value) && (options as readonly string[]).includes(value)

/**
 * A session's emulator as `notePlayed` wrote it. One that does not read back
 * is dropped and the game kept: losing the row would say its saves are up.
 */
const isEmulatorSession = (value: unknown): value is EmulatorSession =>
  isRecord(value) &&
  isNumber(value.leader) &&
  isNumber(value.started) &&
  (value.flatpak === undefined || isString(value.flatpak))

/**
 * What each setting is allowed to hold.
 *
 * The file is RomMix's own, but it is also the one file people edit by hand,
 * and a value of the wrong shape is worse than a missing one: `readJson`
 * settles the top level, and a `"systemEmulators": null` inside it would pass
 * that check and then throw inside `resolveEmulator` on every call. Every field
 * is checked against this on the way in, from the disk and from the interface
 * alike, and one that fails keeps the value it had.
 */
const SETTINGS_SHAPE: { [K in keyof Settings]: Check<Settings[K]> } = {
  systemEmulators: isStringRecord,
  emulatorPaths: isStringRecord,
  systemLaunchers: isStringRecord,
  emulatorRoots: isStringRecord,
  systemOverrides: isStringRecord,
  emulatorPriority: isStringList,
  romStorage: oneOf(ROM_STORAGES),
  libraryRoot: isString,
  setupComplete: isBoolean,
  syncSavesDown: isBoolean,
  syncSavesUp: isBoolean,
  navigationSounds: isBoolean,
  confirmUninstall: isBoolean,
  confirmSavePush: isBoolean,
  dismissedNotices: isStringList,
  powerProfileSeen: isString,
  perfOverlay: isBoolean,
  uiScale: isNumber,
  theme: oneOf(THEMES),
  language: oneOf(['auto', ...LOCALES]),
  dateFormat: oneOf(DATE_FORMATS),
  updates: oneOf(UPDATE_POLICIES),
  updatePrereleases: isBoolean,
  deviceId: isString,
  deviceName: isString
}

/**
 * `onto` with every well-shaped field of `patch` written over it.
 *
 * A key this build does not know is carried through untouched. Nothing
 * updates an AppImage on the user's behalf, so a newer build's setting is a
 * real thing to find in the file, and dropping it here would have the next
 * write erase it — an upgrade that then finds the setting quietly back at its
 * default.
 *
 * What was refused is named, so the caller can say so: a setting the
 * interface tried to write and lost is a bug worth a line, and one the disk
 * held and lost is a hand edit worth telling its author about.
 */
function acceptSettings(patch: unknown, onto: Settings): { settings: Settings; refused: string[] } {
  if (!isRecord(patch)) return { settings: onto, refused: [] }
  const settings: Record<string, unknown> = { ...onto }
  const refused: string[] = []
  for (const [key, value] of Object.entries(patch)) {
    const check = Object.hasOwn(SETTINGS_SHAPE, key) ? SETTINGS_SHAPE[key as keyof Settings] : null
    if (!check || check(value)) settings[key] = value
    else refused.push(key)
  }
  return { settings: settings as unknown as Settings, refused }
}

/** The stored server, or null where what is there is not one. */
function acceptServer(value: unknown): ServerConfig | null {
  if (!isRecord(value) || !isString(value.baseUrl)) return null
  if (!oneOf(AUTH_MODES)(value.authMode)) return null
  return {
    baseUrl: value.baseUrl,
    authMode: value.authMode,
    ...(isString(value.username) ? { username: value.username } : {})
  }
}

/** A stored Jellyfin session, or null where what is there is not one. */
function acceptJellyfinSession(value: unknown): JellyfinSession | null {
  if (!isRecord(value)) return null
  const { server, serverId, userId, userName, token } = value
  if (![server, serverId, userId, userName, token].every(isString)) return null
  if (token === '') return null
  return { server, serverId, userId, userName, token } as JellyfinSession
}

/** The credential file's bytes: a marker saying how to read the rest, then it. */
function plainCredentials(credentials: StoredCredentials): Buffer {
  return Buffer.concat([Buffer.from('RAW1'), Buffer.from(JSON.stringify(credentials))])
}

/** Atomic JSON write, so a crash mid-write cannot truncate the file. */
function writeJsonAtomic(path: string, value: unknown): void {
  const tmp = `${path}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
  renameSync(tmp, path)
}

/**
 * One of RomMix's own JSON files, or the fallback where it is not.
 *
 * Anything that is not an object of the expected shape is the fallback,
 * including a valid document of the wrong kind. These files are RomMix's, so
 * the only ways they come back wrong are ways it did not write them — a
 * truncated write, an edit by hand, a restore of the wrong file — and every one
 * of those is "there is nothing here yet" rather than a reason to stop.
 */
function readJson<T>(path: string, fallback: T): T {
  try {
    if (!existsSync(path)) return fallback
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return fallback
    return { ...fallback, ...parsed } as T
  } catch {
    return fallback
  }
}

/**
 * The records under one key, skipping anything that is not one.
 *
 * The key can hold the wrong thing even in a file that parses as an object, and
 * `{ "roms": null }` is not a shape a spread over a default protects against —
 * it replaces the default with the null. Every file here is a list of things
 * with a `romId`, which is the one field every reader needs; `shape` names
 * what one reader insists on beyond it.
 */
function readRecords<T extends { romId: number }>(
  path: string,
  key: string,
  shape: (entry: Record<string, unknown>) => boolean = () => true
): T[] {
  const value = readJson<Record<string, unknown>>(path, {})[key]
  if (!Array.isArray(value)) return []
  return value.filter(
    (entry): entry is T => isRecord(entry) && isNumber(entry.romId) && shape(entry)
  )
}

/**
 * How many pad names are kept per emulator, the latest first. Enough for every
 * pad one device is played with; a name seen once long ago is dropped first.
 */
export const PAD_NAMES_KEPT = 8

/** RomM's own identity for a span: one per device, game and start. */
function samePlay(a: UnsentPlay, b: UnsentPlay): boolean {
  return a.romId === b.romId && a.startedAt === b.startedAt
}

export class Store {
  /**
   * Called after anything `savesUploadState` reads from here may have changed:
   * the queue, the games played this boot, or the settings. One hook on the
   * writes rather than one at each caller, so no path that settles a game can
   * forget to say so.
   */
  onSavesRecordChange: () => void = () => {}

  private readonly dir: string
  private readonly settingsPath: string
  private readonly credentialsPath: string
  private readonly jellyfinPath: string
  private readonly installedPath: string
  private readonly pendingPath: string
  private readonly migrationsPath: string
  private readonly unsentPath: string
  private readonly playPath: string
  private readonly playedPath: string
  private readonly padNamesPath: string

  private settingsCache: Settings
  private serverCache: ServerConfig | null
  /**
   * Null until something asks, which is what makes this correct rather than
   * merely lazy: see `credentials`.
   */
  private credentialsCache: StoredCredentials | null = null
  private installedCache: Map<number, InstalledRom>
  /**
   * True when there was no settings file to read: an installation that has
   * never started before, so no choice made here can move anything already
   * downloaded.
   */
  readonly fresh: boolean

  constructor(
    dir: string,
    private readonly keyring: Keyring = safeStorage
  ) {
    this.dir = dir
    mkdirSync(this.dir, { recursive: true, mode: DIR_MODE })
    this.settingsPath = join(this.dir, 'settings.json')
    this.credentialsPath = join(this.dir, 'credentials.bin')
    this.jellyfinPath = join(this.dir, 'jellyfin.bin')
    this.installedPath = join(this.dir, 'downloaded_roms.json')
    this.pendingPath = join(this.dir, 'pending_downloads.json')
    this.migrationsPath = join(this.dir, 'migrations.json')
    this.unsentPath = join(this.dir, 'unsent_saves.json')
    this.playPath = join(this.dir, 'unsent_play.json')
    this.playedPath = join(this.dir, 'played_this_boot.json')
    this.padNamesPath = join(this.dir, 'pad_names.json')
    // `mkdirSync`'s mode is filtered by the umask and ignored for a folder that
    // was already there, so both are held to their modes here, on every start.
    holdMode(this.dir, DIR_MODE)
    holdMode(this.credentialsPath, CREDENTIALS_MODE)
    holdMode(this.jellyfinPath, CREDENTIALS_MODE)

    // Asked before the read, because the read writes the defaults back.
    this.fresh = !existsSync(this.settingsPath)
    const raw = readJson<{ settings?: unknown; server?: unknown }>(this.settingsPath, {})
    const taken = acceptSettings(raw.settings, defaultSettings())
    this.settingsCache = taken.settings
    this.serverCache = acceptServer(raw.server)
    /**
     * Fields the file did not carry at all, now holding a generated default.
     *
     * `acceptSettings` walks what it was given, so an *absent* key is never
     * refused and never reported — and `deviceId` defaults to a fresh
     * `randomUUID`. A settings file written before that field existed, or hand
     * edited without it, therefore mints a new identifier on every start, and a
     * machine signed in with a token registers itself on RomM under each one.
     * Written back for exactly the same reason a refusal is.
     */
    const held = isRecord(raw.settings) ? raw.settings : {}
    const filledIn = Object.keys(SETTINGS_SHAPE).filter((key) => !Object.hasOwn(held, key))

    if (taken.refused.length > 0) {
      log.warn('store', 'settings of the wrong shape were left at their defaults', {
        path: this.settingsPath,
        refused: taken.refused
      })
    }
    if (filledIn.length > 0) {
      log.info('store', 'settings this file did not carry were given defaults', {
        path: this.settingsPath,
        filledIn
      })
    }
    if (taken.refused.length > 0 || filledIn.length > 0) this.persistSettings()
    this.installedCache = new Map(
      // The path, because the prune at start-up walks the disk by it before
      // there is a window: an entry without one is a start-up that never
      // reaches one.
      readRecords<InstalledRom>(this.installedPath, 'roms', (entry) => isString(entry.path)).map(
        (r) => [r.romId, r]
      )
    )

    // What RomMix believes at the moment it starts. Which credential kind is
    // held is just as worth knowing — a client token that never expires and a
    // JWT pair behave differently — but it is deliberately not read here; that
    // line comes from `loadCredentials`, whenever the first reader arrives.
    log.info('store', 'state loaded', {
      dir: this.dir,
      server: this.serverCache?.baseUrl ?? null,
      authMode: this.serverCache?.authMode ?? null,
      installed: this.installedCache.size
    })
  }

  // -- settings -------------------------------------------------------------

  get settings(): Settings {
    return this.settingsCache
  }

  updateSettings(patch: Partial<Settings>): Settings {
    const taken = acceptSettings(patch, this.settingsCache)
    if (taken.refused.length > 0) {
      log.warn('store', 'a settings change of the wrong shape was refused', {
        refused: taken.refused
      })
    }
    this.settingsCache = taken.settings
    this.persistSettings()
    this.onSavesRecordChange()
    return this.settingsCache
  }

  get server(): ServerConfig | null {
    return this.serverCache
  }

  /**
   * Point RomMix at a server, leaving behind what belonged to the last one.
   *
   * A device id names a row on one server, and RomM refuses an upload naming a
   * device it never issued — so an address that changes drops it, or every save
   * pushed to the new server would be refused. The other half of the same
   * question, whether it is still the right *account's* device, is answered
   * where a session begins: see `RommClient.storeToken`. The tokens are not
   * touched here, for the same reason — a sign-in follows and replaces them.
   */
  setServer(server: ServerConfig | null): void {
    const moved = server?.baseUrl !== this.serverCache?.baseUrl
    this.serverCache = server
    this.persistSettings()
    if (moved && this.credentials.deviceId) this.setCredentials({ deviceId: null })
  }

  private persistSettings(): void {
    writeJsonAtomic(this.settingsPath, { settings: this.settingsCache, server: this.serverCache })
  }

  // -- credentials ----------------------------------------------------------

  /**
   * Read from disk on first use, not in the constructor.
   *
   * `safeStorage` throws outright before the app is ready, and the store is
   * built while `RomMixApp` is being constructed — which is before
   * `app.whenReady()`, because the single-instance handlers need the object to
   * exist. Decrypting there fails on every start, and the failure is
   * indistinguishable from having no tokens: a pairing prompt on every launch,
   * with tokens that were written perfectly well after ready.
   *
   * Lazy is not a workaround here but the correct lifetime: nothing wants the
   * tokens until a request is made, and by then Electron is up.
   */
  get credentials(): StoredCredentials {
    this.credentialsCache ??= this.loadCredentials()
    // A read that *failed* is deliberately not cached. "Could not be read" and
    // "there are none" are different facts, and caching the first as the second
    // turns one bad read into a permanent signed-out state.
    return this.credentialsCache ?? { ...EMPTY_CREDENTIALS }
  }

  setCredentials(patch: Partial<StoredCredentials>): void {
    this.credentialsCache = { ...this.credentials, ...patch }
    this.persistCredentials()
  }

  clearCredentials(): void {
    this.credentialsCache = { ...EMPTY_CREDENTIALS }
    this.persistCredentials()
  }

  /**
   * Always the plain file, owner-only, never the keyring: see ADR 0009.
   *
   * Desktop Mode may have a keyring and Game Mode has none, and the same user
   * moves between them. A token only the keyring could open is a token Game
   * Mode cannot read, so the keyring could only ever hold a copy of what this
   * file already says.
   */
  private persistCredentials(): void {
    this.writeOwnerOnly(this.credentialsPath, plainCredentials(this.credentials))
  }

  // -- the Jellyfin session -------------------------------------------------

  /**
   * The Jellyfin session, or null when there is none or it cannot be read.
   *
   * A file of its own rather than a field of `credentials.bin`: signing out
   * of RomM clears that file, and Watch has nothing to do with RomM. Kept
   * the same way and for the same reason (ADR 0009): Game Mode has no
   * keyring.
   */
  get jellyfinSession(): JellyfinSession | null {
    try {
      if (!existsSync(this.jellyfinPath)) return null
      const buf = readFileSync(this.jellyfinPath)
      if (buf.subarray(0, 4).toString() !== 'RAW1') return null
      return acceptJellyfinSession(JSON.parse(buf.subarray(4).toString()))
    } catch (cause) {
      // The reason only: the file's contents carry the token.
      log.warn('store', 'the Jellyfin session could not be read', {
        reason: (cause as Error).name
      })
      return null
    }
  }

  setJellyfinSession(session: JellyfinSession): void {
    const { server, serverId, userId, userName, token } = session
    const json = JSON.stringify({ server, serverId, userId, userName, token })
    this.writeOwnerOnly(this.jellyfinPath, Buffer.concat([Buffer.from('RAW1'), Buffer.from(json)]))
  }

  /** Removed rather than emptied: no token is left on the disk. */
  clearJellyfinSession(): void {
    rmSync(this.jellyfinPath, { force: true })
  }

  /**
   * Write a credential file, owner-only however it got there.
   *
   * `chmodSync` as well as `writeFileSync`'s `mode`, which the umask filters
   * and which is ignored for a file already there: the aside of a write that
   * died on an earlier run, under the same process id.
   */
  private writeOwnerOnly(path: string, payload: Buffer): void {
    // Aside and renamed, like every JSON file this class writes. `writeFileSync`
    // truncates before it writes, and this runs on every token refresh — so a
    // handheld losing power in that window is left with a blob that will not
    // decode, `loadCredentials` answers null, and the user is signed out with
    // nothing said and no way back but pairing again.
    const tmp = `${path}.${process.pid}.tmp`
    try {
      writeFileSync(tmp, payload, { mode: CREDENTIALS_MODE })
      chmodSync(tmp, CREDENTIALS_MODE)
      renameSync(tmp, path)
    } catch (cause) {
      try {
        rmSync(tmp, { force: true })
      } catch {
        // The write is the failure worth reporting; the leftover is not.
      }
      throw cause
    }
  }

  /** The stored tokens, or null when the file is there and could not be read. */
  private loadCredentials(): StoredCredentials | null {
    try {
      if (!existsSync(this.credentialsPath)) return { ...EMPTY_CREDENTIALS }
      const buf = readFileSync(this.credentialsPath)
      const magic = buf.subarray(0, 4).toString()
      const body = buf.subarray(4)
      const json =
        magic === 'ENC1'
          ? this.keyring.decryptString(body)
          : magic === 'RAW1'
            ? body.toString()
            : ''
      if (!json) return { ...EMPTY_CREDENTIALS }
      const loaded = { ...EMPTY_CREDENTIALS, ...(JSON.parse(json) as object) }
      // Written encrypted by an earlier build, and opened now only because this
      // session has the keyring. Rewritten plain at once, or the next session
      // without one — the next time Game Mode starts — finds it unreadable.
      if (magic === 'ENC1') {
        try {
          this.writeOwnerOnly(this.credentialsPath, plainCredentials(loaded))
          log.info('store', 'credentials written by the keyring were moved to the file')
        } catch (cause) {
          // The tokens were read, so this session stays signed in; the
          // encrypted file is left as it was and the next start tries again.
          log.warn('store', 'credentials written by the keyring could not be moved', {
            reason: (cause as Error).message
          })
        }
      }
      // The kind, never the token: it is what most sign-in questions turn on.
      log.info('store', 'credentials loaded', {
        encrypted: magic === 'ENC1',
        kind: loaded.clientToken ? 'client token' : loaded.accessToken ? 'access token' : 'none'
      })
      return loaded
    } catch (cause) {
      // Reads as "signed out" to the user, which is the wrong explanation: the
      // tokens are there and could not be decrypted, usually because the
      // keyring the OS offered this time is not the one that encrypted them.
      log.warn('store', 'stored credentials could not be read', {
        path: this.credentialsPath,
        reason: (cause as Error).message
      })
      return null
    }
  }

  // -- installed ROM index --------------------------------------------------

  get installed(): InstalledRom[] {
    return [...this.installedCache.values()]
  }

  getInstalled(romId: number): InstalledRom | undefined {
    return this.installedCache.get(romId)
  }

  addInstalled(entry: InstalledRom): void {
    this.addInstalledMany([entry])
  }

  /**
   * Several at once, written to disk once.
   *
   * The index is rewritten whole on every save, and `DownloadManager.adopt`
   * recognises a library page at a time — so recording them one by one rewrites
   * a growing file once per entry. Reconciling a restored library that way is
   * the difference between one write and thousands, each larger than the last,
   * every one of them synchronous and in front of whatever the interface was
   * waiting for.
   */
  addInstalledMany(entries: readonly InstalledRom[]): void {
    if (entries.length === 0) return
    const before = new Map(
      entries.map((entry) => [entry.romId, this.installedCache.get(entry.romId)])
    )
    for (const entry of entries) this.installedCache.set(entry.romId, entry)
    try {
      this.persistInstalled()
    } catch (cause) {
      // The index in memory keeps agreeing with the one on disk. A caller that
      // has to undo what it wrote down, such as `moveLibrary` putting a game
      // back, would otherwise leave every later read pointing at the new place
      // and the next write recording it.
      for (const [romId, previous] of before) {
        if (previous) this.installedCache.set(romId, previous)
        else this.installedCache.delete(romId)
      }
      throw cause
    }
  }

  removeInstalled(romId: number): void {
    this.installedCache.delete(romId)
    this.persistInstalled()
  }

  /**
   * Drop index entries whose games are not on the disk after all.
   *
   * A missing *directory* is not a missing game: an unmounted SD card takes a
   * whole library's worth of paths with it, and forgetting them would leave the
   * user re-downloading games that are sitting on a card they plug back in a
   * minute later. Only a path that has gone from a folder still there counts.
   *
   * An empty directory counts as well, and is the one case where a path that
   * exists is not a game. A multi-file game is its files; a folder holding none
   * of them is what a cancelled transfer leaves behind, and while the index
   * believes it the game reads as installed on every screen and cannot be
   * downloaded, because RomMix thinks it already has it. Nothing is deleted
   * here — the folder is left where it is, and only the claim about it goes.
   *
   * A game on a card that is not mounted is never looked at: see
   * `isOnMissingCard`. `onMissingCard` is replaceable so tests need no card.
   */
  pruneInstalled(onMissingCard: (path: string) => boolean = missingCardTest()): number {
    let removed = 0
    for (const [romId, entry] of this.installedCache) {
      if (onMissingCard(entry.path) || !this.hasGone(entry)) continue
      this.installedCache.delete(romId)
      removed += 1
    }
    if (removed > 0) this.persistInstalled()
    return removed
  }

  /** Is this entry's game no longer where the index says it is? */
  private hasGone(entry: InstalledRom): boolean {
    if (!existsSync(entry.path)) {
      // The whole folder went with the card it was on, so the game has not.
      return existsSync(dirname(entry.path))
    }
    if (!entry.isDirectory) return false
    try {
      return readdirSync(entry.path).length === 0
    } catch {
      // Unreadable is not empty, and a permissions problem is no reason to
      // forget a game.
      return false
    }
  }

  private persistInstalled(): void {
    writeJsonAtomic(this.installedPath, { roms: [...this.installedCache.values()] })
  }

  // -- downloads that have not finished -------------------------------------

  /**
   * The transfers that were interrupted, read from disk on every call.
   *
   * Not cached, unlike the index above: this list is short, it is read when a
   * screen asks and when a download starts, and what actually matters is the
   * part-downloaded files it points at. A cache would be one more place for the
   * two to disagree.
   */
  get pending(): PendingDownload[] {
    return readRecords<PendingDownload>(this.pendingPath, 'downloads')
  }

  /** Record an interrupted transfer, replacing any earlier one for that ROM. */
  setPending(entry: PendingDownload): void {
    const kept = this.pending.filter((item) => item.romId !== entry.romId)
    writeJsonAtomic(this.pendingPath, { downloads: [...kept, entry] })
  }

  /**
   * Note how a transfer stopped, on the record that outlives this run.
   *
   * Patched onto the record rather than written with it: how a transfer stopped
   * is only known when it stops, and the record is written before the first
   * byte — see `setPending` — precisely so that a RomMix that never gets to
   * write anything again has still left one behind.
   *
   * Both ways round, because it can change. A transfer the network stopped and
   * the user then paused is paused; without writing that down, the pause would
   * be undone by the next start, which is a Pause button that does not.
   */
  markPendingStopped(romId: number, stoppedAs: 'paused' | 'stalled'): void {
    const held = this.pending.find((item) => item.romId === romId)
    if (!held || held.stoppedAs === stoppedAs) return
    this.setPending({ ...held, stoppedAs })
  }

  /**
   * Note what the server called one file of a transfer, on the record that
   * outlives this run; null forgets it. Patched on, like `markPendingStopped`:
   * it is only known once the file's first reply is in.
   */
  setPendingValidator(romId: number, file: string, validator: string | null): void {
    const held = this.pending.find((item) => item.romId === romId)
    if (!held || (held.validators?.[file] ?? null) === validator) return
    const validators = { ...held.validators }
    if (validator === null) delete validators[file]
    else validators[file] = validator
    this.setPending({ ...held, validators })
  }

  /** Forget one — it finished, or the user cancelled it. */
  removePending(romId: number): void {
    const kept = this.pending.filter((item) => item.romId !== romId)
    writeJsonAtomic(this.pendingPath, { downloads: kept })
  }

  // -- saves this device owes the server ------------------------------------

  /**
   * Games played while RomM was unreachable, whose saves never went up.
   *
   * Read from disk on every call, like `pending` and for the same reason: the
   * list is short, it is read when a session ends and when the server comes
   * back, and what actually matters is the files on the disk it points at.
   */
  get unsentSaves(): UnsentSaves[] {
    return readRecords<UnsentSaves>(this.unsentPath, 'games')
  }

  /**
   * Note that a game's session had nowhere to send its saves.
   *
   * The earliest moment wins where there is already a record: two sessions
   * played out of range are one span of files to send, and the later `since`
   * would leave the first session's saves out of it.
   */
  noteUnsentSaves(entry: UnsentSaves): void {
    const held = this.unsentSaves.find((row) => row.romId === entry.romId)
    const kept = this.unsentSaves.filter((row) => row.romId !== entry.romId)
    const since = held ? Math.min(held.since, entry.since) : entry.since
    writeJsonAtomic(this.unsentPath, { games: [...kept, { romId: entry.romId, since }] })
    this.onSavesRecordChange()
  }

  /**
   * Forget the note an upload wrote before it started, once it has sent
   * everything: only while the note is still the one it wrote. Another note
   * made for the same game meanwhile, by a push that failed, moves `since`
   * (see `noteUnsentSaves`) and is kept.
   */
  clearUnsentSavesNoted(entry: UnsentSaves): void {
    const held = this.unsentSaves.find((row) => row.romId === entry.romId)
    if (held?.since === entry.since) this.clearUnsentSaves(entry.romId)
  }

  /** Forget one — its saves went up, or the game was uninstalled. */
  clearUnsentSaves(romId: number): void {
    const kept = this.unsentSaves.filter((row) => row.romId !== romId)
    writeJsonAtomic(this.unsentPath, { games: kept })
    this.onSavesRecordChange()
  }

  // -- games played since the machine started ------------------------------

  /**
   * The games played since `bootId` started, or none when the record on disk
   * is from an earlier boot.
   *
   * On disk rather than in memory because Galleon can be closed and opened
   * again within one boot, and a game played before that still counts.
   */
  playedThisBoot(bootId: string): PlayedThisBoot[] {
    if (readJson<{ bootId?: unknown }>(this.playedPath, {}).bootId !== bootId) return []
    return readRecords<PlayedThisBoot>(
      this.playedPath,
      'games',
      (entry) => isNumber(entry.since) && isBoolean(entry.settled)
    ).map(({ session, ...row }) => (isEmulatorSession(session) ? { ...row, session } : row))
  }

  /**
   * Note how a game's latest session left its saves.
   *
   * While the game is still outstanding the earliest moment wins, as in
   * `noteUnsentSaves`: two sessions with files still to send are one span of
   * files, and a recheck from the later start would leave the first one's out.
   */
  notePlayed(bootId: string, entry: PlayedThisBoot): void {
    const played = this.playedThisBoot(bootId)
    const held = played.find((row) => row.romId === entry.romId)
    const since = held && !held.settled ? Math.min(held.since, entry.since) : entry.since
    const kept = played.filter((row) => row.romId !== entry.romId)
    writeJsonAtomic(this.playedPath, { bootId, games: [...kept, { ...entry, since }] })
    this.onSavesRecordChange()
  }

  /**
   * Mark a game played this boot as having nothing left to send. A game not
   * played this boot is left out rather than added: settling its saves says
   * nothing about whether it was played.
   */
  settlePlayed(bootId: string, romId: number): void {
    const held = this.playedThisBoot(bootId).find((row) => row.romId === romId)
    if (held && !held.settled) this.notePlayed(bootId, { ...held, settled: true })
  }

  // -- play this device owes the server -------------------------------------

  /**
   * Play not yet taken by RomM, oldest first.
   *
   * On disk rather than in memory because a session played out of range is
   * reported at the next catch-up, and that may be after a restart.
   */
  get unsentPlay(): UnsentPlay[] {
    return readRecords<UnsentPlay>(
      this.playPath,
      'sessions',
      (entry) => typeof entry.startedAt === 'string' && typeof entry.endedAt === 'string'
    )
  }

  /** Keep a span until RomM takes it; the same span twice is kept once. */
  notePlay(entry: UnsentPlay): void {
    const held = this.unsentPlay
    if (held.some((row) => samePlay(row, entry))) return
    writeJsonAtomic(this.playPath, { sessions: [...held, entry] })
  }

  /** Forget the spans RomM has answered for. */
  forgetPlay(sent: readonly UnsentPlay[]): void {
    const kept = this.unsentPlay.filter((row) => !sent.some((one) => samePlay(one, row)))
    writeJsonAtomic(this.playPath, { sessions: kept })
  }

  // -- one-off steps this folder has been through ---------------------------

  /**
   * The migrations already applied here, by name. See `runMigrations`.
   *
   * Read from disk rather than cached, for the same reason `pending` is: it is
   * asked for once a run, and the file is the record — a cache would only be
   * something for a second window or a crash mid-run to disagree with.
   */
  get appliedMigrations(): string[] {
    const value = readJson<Record<string, unknown>>(this.migrationsPath, {}).applied
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
  }

  /** Note that a migration has finished, so it is not run again. */
  recordMigration(id: string): void {
    if (this.appliedMigrations.includes(id)) return
    writeJsonAtomic(this.migrationsPath, { applied: [...this.appliedMigrations, id] })
  }

  // -- pads an emulator has opened -------------------------------------------

  /**
   * The pads an emulator's own output named in earlier sessions, the latest
   * first (see `EmulatorDescriptor.padNamesFromOutput`).
   */
  padNames(emulatorId: string): string[] {
    const held = readJson<Record<string, unknown>>(this.padNamesPath, {}).emulators
    const value = isRecord(held) && Object.hasOwn(held, emulatorId) ? held[emulatorId] : undefined
    return Array.isArray(value) ? value.filter(isString).slice(0, PAD_NAMES_KEPT) : []
  }

  /**
   * Remember the pads one session named, ahead of those already kept, each
   * once and at most `PAD_NAMES_KEPT`.
   */
  notePadNames(emulatorId: string, names: readonly string[]): void {
    if (names.length === 0) return
    const held = readJson<Record<string, unknown>>(this.padNamesPath, {}).emulators
    const emulators = isRecord(held) ? held : {}
    const kept = [...new Set([...names, ...this.padNames(emulatorId)])].slice(0, PAD_NAMES_KEPT)
    writeJsonAtomic(this.padNamesPath, { emulators: { ...emulators, [emulatorId]: kept } })
  }
}
