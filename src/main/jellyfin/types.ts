/**
 * Jellyfin's answers, as far as Galleon reads them.
 *
 * Each interface names the schema it transcribes in its doc comment, and
 * `types.test.ts` holds every field to that schema in each Jellyfin API
 * description under `schema/`, so a field renamed upstream fails a test
 * instead of turning into `undefined` on a screen. Only the fields Galleon
 * reads are declared.
 */

/** `POST /QuickConnect/Initiate`, `GET /QuickConnect/Connect` (`QuickConnectResult`). */
export interface JellyfinQuickConnectResult {
  Authenticated: boolean
  Secret: string
  Code: string
}

/** The user in a sign-in's answer (`UserDto`). */
export interface JellyfinUser {
  Id: string
  Name: string
}

/** `POST /Users/AuthenticateByName`, `POST /Users/AuthenticateWithQuickConnect` (`AuthenticationResult`). */
export interface JellyfinAuthenticationResult {
  User: JellyfinUser
  AccessToken: string
  ServerId: string
}
