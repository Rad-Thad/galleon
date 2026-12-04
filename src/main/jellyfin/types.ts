/**
 * Jellyfin's answers, as far as Galleon reads them.
 *
 * Each interface names the schema it transcribes in its doc comment, and
 * `types.test.ts` holds every field to that schema in each Jellyfin API
 * description under `schema/`, so a field renamed upstream fails a test
 * instead of turning into `undefined` on a screen. A field the schema lets be
 * null is declared `| null`, so the compiler makes every reader say what a
 * missing one means. Only the fields Galleon reads are declared.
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
  Name: string | null
}

/** `POST /Users/AuthenticateByName`, `POST /Users/AuthenticateWithQuickConnect` (`AuthenticationResult`). */
export interface JellyfinAuthenticationResult {
  User: JellyfinUser | null
  AccessToken: string | null
  ServerId: string | null
}

/** One entry in a list Jellyfin answers: a library, a movie, a show, a season, an episode, a channel or a programme (`BaseItemDto`). */
export interface JellyfinItem {
  Id: string
  Name: string | null
  Type: string
  CollectionType: string | null
  SeriesId: string | null
  SeasonId: string | null
  IndexNumber: number | null
  ParentIndexNumber: number | null
  ProductionYear: number | null
  RunTimeTicks: number | null
  SeriesName: string | null
  UserData: JellyfinUserData | null
  ChannelId: string | null
  ChannelNumber: string | null
  StartDate: string | null
  EndDate: string | null
}

/** Where the user is in an item, and whether they finished it (`UserItemDataDto`). */
export interface JellyfinUserData {
  PlaybackPositionTicks: number
  Played: boolean
}

/** A page of items (`BaseItemDtoQueryResult`). */
export interface JellyfinItemPage {
  Items: JellyfinItem[]
  TotalRecordCount: number
}

/** What `POST /Sessions/Playing` is told when playback starts (`PlaybackStartInfo`). */
export interface JellyfinPlaybackStart {
  ItemId: string
  MediaSourceId: string | null
  PlaySessionId: string | null
  PositionTicks: number | null
  IsPaused: boolean
  CanSeek: boolean
  PlayMethod: string
}

/** What `POST /Sessions/Playing/Progress` is told while it plays (`PlaybackProgressInfo`). */
export interface JellyfinPlaybackProgress {
  ItemId: string
  MediaSourceId: string | null
  PlaySessionId: string | null
  PositionTicks: number | null
  IsPaused: boolean
  CanSeek: boolean
  PlayMethod: string
}

/** What `POST /Sessions/Playing/Stopped` is told when it ends (`PlaybackStopInfo`). */
export interface JellyfinPlaybackStop {
  ItemId: string
  MediaSourceId: string | null
  PlaySessionId: string | null
  PositionTicks: number | null
  Failed: boolean
}
