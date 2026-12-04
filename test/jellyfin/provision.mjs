// Takes a fresh Docker Jellyfin (compose.yml) through its startup wizard and
// gives it what the suite reads: one account, a Movies and a Shows library
// over the media make-media.mjs made, and a Live TV tuner and guide from the
// fixtures. Everything goes through the server's own API, as its web client
// does it, and the script returns only once the libraries are scanned and the
// guide is loaded.
import { ADMIN, BASE_URL, MOVIE, SHOW } from './lib.mjs'

const CLIENT =
  'MediaBrowser Client="galleon-test", Device="ci", DeviceId="galleon-test-provision", Version="1"'
const DEADLINE_MS = 180_000

async function call(method, route, { body, token, ok = [200, 204] } = {}) {
  const headers = { Authorization: token ? `${CLIENT}, Token="${token}"` : CLIENT }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(`${BASE_URL}${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  if (!ok.includes(response.status)) {
    throw new Error(
      `${method} ${route.split('?')[0]} answered ${response.status}: ${await response.text()}`
    )
  }
  const text = await response.text()
  return text === '' ? null : JSON.parse(text)
}

async function until(what, check) {
  const started = Date.now()
  let last = 'not yet'
  for (;;) {
    try {
      const value = await check()
      if (value) return value
    } catch (cause) {
      // Not up yet, or the step it waits on has not begun; try again.
      last = cause instanceof Error ? cause.message : String(cause)
    }
    if (Date.now() - started > DEADLINE_MS) throw new Error(`gave up waiting for ${what}: ${last}`)
    await new Promise((r) => setTimeout(r, 1000))
  }
}

await until('the server to answer', async () => (await call('GET', '/System/Info/Public')).Id)

// The wizard's steps in the order its web client takes them.
await call('POST', '/Startup/Configuration', {
  body: { UICulture: 'en-US', MetadataCountryCode: 'US', PreferredMetadataLanguage: 'en' }
})
await call('GET', '/Startup/User')
await call('POST', '/Startup/User', { body: { Name: ADMIN.username, Password: ADMIN.password } })
await call('POST', '/Startup/RemoteAccess', {
  body: { EnableRemoteAccess: true, EnableAutomaticPortMapping: false }
})
await call('POST', '/Startup/Complete')

const signedIn = await until('the account to sign in', () =>
  call('POST', '/Users/AuthenticateByName', {
    body: { Username: ADMIN.username, Pw: ADMIN.password }
  })
)
const token = signedIn.AccessToken

// The media is synthetic, so no metadata is fetched for it from anywhere: a
// suite that reached a third party would depend on it being up.
const libraryOptions = {
  EnableRealtimeMonitor: false,
  EnableInternetProviders: false,
  SaveLocalMetadata: false,
  MetadataSavers: [],
  TypeOptions: []
}
for (const [name, type, path] of [
  ['Movies', 'movies', '/media/movies'],
  ['Shows', 'tvshows', '/media/shows']
]) {
  const query = new URLSearchParams({
    name,
    collectionType: type,
    paths: path,
    refreshLibrary: 'false'
  })
  await call('POST', `/Library/VirtualFolders?${query}`, {
    token,
    body: { LibraryOptions: { ...libraryOptions, PathInfos: [{ Path: path }] } }
  })
}
await call('POST', '/Library/Refresh', { token })

const tuner = await call('POST', '/LiveTv/TunerHosts', {
  token,
  body: {
    Type: 'm3u',
    Url: '/media/livetv/tuner.m3u',
    FriendlyName: 'Galleon test tuner',
    TunerCount: 1
  }
})
await call('POST', '/LiveTv/ListingProviders?validateListings=false&validateLogin=false', {
  token,
  body: { Type: 'xmltv', Path: '/media/livetv/guide.xml', EnableAllTuners: true, EnabledTuners: [] }
})
const tasks = await call('GET', '/ScheduledTasks', { token })
const guideTask = tasks.find((task) => task.Key === 'RefreshGuide')
if (guideTask === undefined) throw new Error('the server has no RefreshGuide task')
await call('POST', `/ScheduledTasks/Running/${guideTask.Id}`, { token })

const userId = signedIn.User.Id
await until(`the movie and ${SHOW.episodes} episodes to be scanned`, async () => {
  const query = new URLSearchParams({ recursive: 'true', includeItemTypes: 'Movie,Episode' })
  const page = await call('GET', `/Items?userId=${userId}&${query}`, { token })
  const names = page.Items.map((item) => item.Name)
  return (
    names.includes(MOVIE.name) &&
    page.Items.filter((i) => i.Type === 'Episode').length === SHOW.episodes
  )
})
await until('the guide to be loaded', async () => {
  const page = await call('GET', `/LiveTv/Programs?userId=${userId}`, { token })
  return page.TotalRecordCount > 0
})
console.log(`Jellyfin provisioned at ${BASE_URL} (tuner ${tuner.Id})`)
