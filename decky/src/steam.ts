/**
 * Galleon's shortcut in Steam, added or put right from Game Mode.
 *
 * Steam rewrites its shortcut list when it exits, so a list edited on disk
 * while it runs is lost; adding a shortcut from inside Steam's UI, with
 * `SteamClient.Apps.AddShortcut`, is how Armada Store adds its programs
 * (docs/research/armada_integration.md). The panel is inside Steam's UI.
 */

/** What `main.py`'s `shortcut` returns. */
export interface ShortcutTarget {
  name: string
  exe: string
  startDir: string
  launchOptions: string
  installed: boolean
  /** Appids the shortcut may already have, most likely first. */
  knownAppids: number[]
}

/** The part of `SteamClient.Apps` used here. */
export interface SteamApps {
  AddShortcut(name: string, exe: string, startDir: string, launchOptions: string): Promise<number>
  SetShortcutName(appid: number, name: string): void
  SetShortcutExe(appid: number, exe: string): void
  SetShortcutStartDir(appid: number, startDir: string): void
  SetShortcutLaunchOptions(appid: number, options: string): void
}

export type ShortcutOutcome =
  { outcome: 'added' | 'repaired'; appid: number } | { outcome: 'not-installed' | 'failed' }

function isTarget(value: unknown): value is ShortcutTarget {
  const target = value as ShortcutTarget
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof target.name === 'string' &&
    typeof target.exe === 'string' &&
    typeof target.startDir === 'string' &&
    typeof target.launchOptions === 'string' &&
    typeof target.installed === 'boolean' &&
    Array.isArray(target.knownAppids)
  )
}

/**
 * Point Galleon's shortcut at the installed script: the one Steam already has
 * when one of the known appids is in its library, else a new one, whose appid
 * is then remembered so the next press repairs it rather than adding another.
 *
 * Every field is set again after adding, because not every Steam build applies
 * what `AddShortcut` was given (see `add_shortcut` in test/device/steamcef.py).
 * Never throws: Steam's internals can change under the panel, and a button
 * that fails says so.
 */
export async function addOrRepairShortcut(
  target: unknown,
  apps: SteamApps | null,
  inLibrary: (appid: number) => boolean,
  remember: (appid: number) => Promise<unknown>
): Promise<ShortcutOutcome> {
  if (!isTarget(target) || !apps) return { outcome: 'failed' }
  if (!target.installed) return { outcome: 'not-installed' }
  try {
    const existing = target.knownAppids.find(
      (appid) => Number.isInteger(appid) && appid > 0 && inLibrary(appid)
    )
    let appid = existing
    if (appid === undefined) {
      appid = await apps.AddShortcut(target.name, target.exe, target.startDir, target.launchOptions)
      if (!Number.isInteger(appid) || appid <= 0) return { outcome: 'failed' }
    }
    apps.SetShortcutName(appid, target.name)
    apps.SetShortcutExe(appid, target.exe)
    apps.SetShortcutStartDir(appid, target.startDir)
    apps.SetShortcutLaunchOptions(appid, target.launchOptions)
    // Added either way. A record that cannot be kept only costs the next press
    // its way back to this shortcut.
    if (existing === undefined) await remember(appid).catch(() => undefined)
    return { outcome: existing === undefined ? 'added' : 'repaired', appid }
  } catch {
    return { outcome: 'failed' }
  }
}

const APPS_METHODS = [
  'AddShortcut',
  'SetShortcutName',
  'SetShortcutExe',
  'SetShortcutStartDir',
  'SetShortcutLaunchOptions'
] as const

/** Steam's `SteamClient.Apps` on the page, when it has every method used. */
export function steamApps(host: object): SteamApps | null {
  const client = (host as { SteamClient?: { Apps?: Record<string, unknown> } }).SteamClient
  const apps = client?.Apps
  if (!apps || !APPS_METHODS.every((name) => typeof apps[name] === 'function')) return null
  return apps as unknown as SteamApps
}

/**
 * Whether Steam's library holds an appid, through the page's `appStore`.
 * Without one nothing is known to be there, so the panel adds a shortcut.
 */
export function libraryLookup(host: object): (appid: number) => boolean {
  const store = (host as { appStore?: { GetAppOverviewByAppID?: unknown } }).appStore
  const lookup = store?.GetAppOverviewByAppID
  if (typeof lookup !== 'function') return () => false
  return (appid) => {
    try {
      return lookup.call(store, appid) != null
    } catch {
      return false
    }
  }
}
