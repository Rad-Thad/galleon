/**
 * What the Quick Access panel says, worked out from what the backend replied.
 *
 * Kept apart from the React half so every reply the backend can give, and
 * every way a call can fail, is tested under `node --test` without a Steam
 * client to draw in.
 */

import type { I18n } from '../../src/shared/i18n/index.ts'
import type { CoreDownload, CoreResponse, CoreStatus } from '../../src/shared/types/coresocket.ts'

/**
 * What `main.py` returns for every method. See `ask` there: a reply always
 * comes back, and only `answered` carries Galleon's own words.
 */
export type BackendReply<T> =
  | { reach: 'answered'; answer: CoreResponse<T> }
  | { reach: 'not-running' }
  | { reach: 'unreachable'; reason: string }

/** One line of the panel: a label, and what it says about that. */
export interface PanelRow {
  label: string
  description?: string
}

export interface PanelView {
  rows: PanelRow[]
  /** Whether "Quit game" can do anything: only while a game is being played. */
  canQuit: boolean
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * The reply's answer, if it is a successful one.
 *
 * Checked rather than cast: the reply crossed Decky's bridge from a Python
 * process and from Galleon before that, and a panel built against one version
 * may be talking to another.
 */
function answered(reply: unknown): unknown {
  if (!isObject(reply) || reply.reach !== 'answered') return undefined
  const answer = reply.answer
  if (!isObject(answer) || answer.ok !== true) return undefined
  return answer.result
}

function isStatus(value: unknown): value is CoreStatus {
  return (
    isObject(value) &&
    typeof value.connected === 'boolean' &&
    (value.playing === null || isObject(value.playing)) &&
    Array.isArray(value.downloads) &&
    typeof value.savesUploaded === 'string'
  )
}

function downloadsRow(downloads: CoreDownload[], i18n: I18n): PanelRow | null {
  const rows = downloads.filter(
    (row) => isObject(row) && Number.isFinite(row.receivedBytes) && Number.isFinite(row.totalBytes)
  )
  if (rows.length === 0) return null
  const total = rows.reduce((sum, row) => sum + Math.max(0, row.totalBytes), 0)
  const received = rows.reduce(
    (sum, row) => sum + Math.min(Math.max(0, row.receivedBytes), Math.max(0, row.totalBytes)),
    0
  )
  const percent = total > 0 ? Math.floor((received / total) * 100) : 0
  return { label: i18n.t('decky.downloads', { count: rows.length, percent }) }
}

function savesRow(status: CoreStatus, i18n: I18n): PanelRow {
  switch (status.savesUploaded) {
    case 'all-uploaded':
      return { label: i18n.t('home.savesUploaded') }
    case 'waiting':
      return { label: i18n.t('home.savesWaiting') }
    default:
      return { label: i18n.t('decky.savesOff') }
  }
}

/**
 * The panel for one `status` reply, or for whatever a failed call threw.
 *
 * Anything that is not a well-formed answer reads as "did not answer", except
 * the backend's own `not-running`, which is the one case where the player can
 * do something simple about it: start Galleon.
 */
export function panelView(reply: unknown, i18n: I18n): PanelView {
  if (isObject(reply) && reply.reach === 'not-running') {
    return { rows: [{ label: i18n.t('decky.notRunning') }], canQuit: false }
  }
  const status = answered(reply)
  if (!isStatus(status)) {
    return { rows: [{ label: i18n.t('decky.unreachable') }], canQuit: false }
  }
  const rows: PanelRow[] = [
    status.playing === null
      ? { label: i18n.t('decky.nothingPlaying') }
      : { label: i18n.t('decky.playing'), description: status.playing.name || undefined }
  ]
  const downloads = downloadsRow(status.downloads, i18n)
  if (downloads) rows.push(downloads)
  rows.push(savesRow(status, i18n))
  if (!status.connected) rows.push({ label: i18n.t('decky.offline') })
  return { rows, canQuit: status.playing !== null }
}

/**
 * What to say after "Quit game" (a `CoreQuitEmulatorResult`, if answered).
 *
 * Quitting is Galleon's job and takes as long as the emulator needs to save;
 * the panel only confirms it was asked, and the next `status` shows the game
 * gone.
 */
export function quitMessage(reply: unknown, i18n: I18n): string {
  const result = answered(reply)
  if (isObject(result) && typeof result.stopping === 'boolean') {
    return result.stopping ? i18n.t('decky.quitting') : i18n.t('decky.nothingToQuit')
  }
  if (isObject(reply) && reply.reach === 'not-running') return i18n.t('decky.notRunning')
  return i18n.t('decky.unreachable')
}

/** What to say once an install has finished, from `main.py`'s `install`. */
export function installMessage(reply: unknown, i18n: I18n): string {
  if (isObject(reply) && reply.ok === true) return i18n.t('decky.installed')
  const detail = isObject(reply) && typeof reply.detail === 'string' ? reply.detail : ''
  const reason = isObject(reply) && typeof reply.reason === 'string' ? reply.reason : ''
  return i18n.t('decky.installFailed', { reason: detail || reason || '?' })
}

/** What to say after "Add Galleon to Steam". */
export function shortcutMessage(outcome: string, i18n: I18n): string {
  switch (outcome) {
    case 'added':
      return i18n.t('decky.steamAdded')
    case 'repaired':
      return i18n.t('decky.steamRepaired')
    case 'not-installed':
      return i18n.t('decky.notInstalled')
    default:
      return i18n.t('decky.steamFailed')
  }
}
