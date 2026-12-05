import type { Settings, WatchPlayAnswer } from '@shared/types'
import type { JellyfinClientInfo, JellyfinFetch, JellyfinSession } from './jellyfin/auth.ts'
import { jellyfinStream } from './jellyfin/stream.ts'
import type { PlaybackReporter } from './mpv/playback.ts'
import type { WatchPlayer } from './mpv/player.ts'

/**
 * A Watch item asked to play by the renderer: checked, turned into a stream
 * mpv can open, and handed to the player with the session it was asked from.
 */

/** Who Galleon is to Jellyfin: the same install, under the name it gives RomM. */
export function jellyfinClientInfo(
  settings: Pick<Settings, 'deviceId' | 'deviceName'>,
  version: string
): JellyfinClientInfo {
  return {
    client: 'Galleon',
    device: settings.deviceName,
    deviceId: settings.deviceId,
    version
  }
}

/** Node's own fetch, as the Jellyfin client asks for one. */
export const nodeFetch: JellyfinFetch = async (url, init) => {
  const response = await fetch(url, init)
  return { status: response.status, json: () => response.json() }
}

/**
 * Jellyfin's ids are hex; anything else from the renderer is refused rather
 * than put into a path on the server.
 */
const ITEM_ID = /^[A-Za-z0-9-]{1,64}$/

export interface WatchRequestDeps {
  session: () => JellyfinSession | null
  info: () => JellyfinClientInfo
  reporter: (session: JellyfinSession, info: JellyfinClientInfo) => PlaybackReporter
  player: Pick<WatchPlayer, 'play'>
  /** A game or a Steam game has the screen, and mpv would map a window over it. */
  gameRunning: () => boolean
}

export async function requestWatch(
  deps: WatchRequestDeps,
  itemId: unknown,
  resumeSeconds: unknown
): Promise<WatchPlayAnswer> {
  if (typeof itemId !== 'string' || !ITEM_ID.test(itemId)) {
    throw new TypeError('watch:play was asked for something that is not a Jellyfin item id')
  }
  const resume =
    typeof resumeSeconds === 'number' && Number.isFinite(resumeSeconds) && resumeSeconds > 0
      ? resumeSeconds
      : 0
  if (deps.gameRunning()) return { kind: 'busy' }
  const session = deps.session()
  if (session === null) return { kind: 'signed-out' }
  const info = deps.info()
  const stream = jellyfinStream(session, info, itemId)
  return deps.player.play(
    { itemId, url: stream.url, headers: stream.headers, resumeSeconds: resume },
    deps.reporter(session, info)
  )
}
