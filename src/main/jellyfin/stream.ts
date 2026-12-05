import { authorizationHeader, type JellyfinClientInfo, type JellyfinSession } from './auth.ts'

/** An item's stream as mpv is given it; see `WatchItem` in `mpv/playback.ts`. */
export interface JellyfinStream {
  url: string
  /** HTTP header lines; the token goes here and never in `url`. */
  headers: string[]
}

/**
 * An item's own file, served as it is. Jellyfin also takes the token as a
 * query parameter, but a URL is what ends up in logs and on mpv's screen, so
 * the token goes in the `Authorization` header instead.
 */
export function jellyfinStream(
  session: Pick<JellyfinSession, 'server' | 'token'>,
  info: JellyfinClientInfo,
  itemId: string
): JellyfinStream {
  return {
    url: `${session.server}/Videos/${encodeURIComponent(itemId)}/stream?static=true`,
    headers: [`Authorization: ${authorizationHeader(info, session.token)}`]
  }
}
