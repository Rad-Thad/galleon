// What the Docker Jellyfin harness and its suites share: where the server
// answers and who signs in. See README.md.

/** Loopback only, on a port of its own; compose.yml publishes the same. */
export const BASE_URL = 'http://127.0.0.1:18096'

/** The one account provisioned on the disposable server. Test-only. */
export const ADMIN = { username: 'galleon', password: 'test-only-not-a-real-password' }

/** The generated media, the rendered guide and the M3U, mounted at /media. */
export const MEDIA_DIR = 'test/jellyfin/media'

/** The fixtures the tuner and guide are made from. */
export const FIXTURES_DIR = 'src/main/jellyfin/fixtures'

export const MOVIE = { folder: 'Test Pattern', name: 'Test Pattern' }
export const SHOW = { folder: 'Galleon Test Show', name: 'Galleon Test Show', episodes: 2 }

/**
 * Long enough that Jellyfin keeps a resume point for it: the server keeps
 * none for an item shorter than its `MinResumeDurationSeconds`, and the
 * owner's server is left at its defaults, so this one is too.
 */
export const CLIP_SECONDS = 400

/**
 * The guide's programmes, in minutes from the moment the guide is rendered:
 * one on now on each channel and two after it, so "now" and "next" are both
 * there whenever within the first programme the suite runs.
 */
export const GUIDE = [
  { channel: 'galleon.one', title: 'Morning Pattern', from: -10, to: 50 },
  { channel: 'galleon.one', title: 'Noon Pattern', from: 50, to: 110 },
  { channel: 'galleon.one', title: 'Evening Pattern', from: 110, to: 170 },
  { channel: 'galleon.two', title: 'Tone Hour', from: -10, to: 49 },
  { channel: 'galleon.two', title: 'Second Tone Hour', from: 49, to: 110 }
]

/** XMLTV's time format, in UTC: `20261204203000 +0000`. */
export function xmltvTime(date) {
  const iso = date.toISOString()
  return `${iso.slice(0, 19).replace(/[-T:]/g, '')} +0000`
}

/** The guide fixture with its `{{start:<i>}}` and `{{stop:<i>}}` filled from `GUIDE` at `now`. */
export function renderGuide(template, now) {
  return template.replace(/\{\{(start|stop):(\d+)\}\}/g, (_, which, index) => {
    const entry = GUIDE[Number(index)]
    if (entry === undefined)
      throw new Error(`the guide names programme ${index}, which GUIDE lacks`)
    const minutes = which === 'start' ? entry.from : entry.to
    return xmltvTime(new Date(now.getTime() + minutes * 60_000))
  })
}
