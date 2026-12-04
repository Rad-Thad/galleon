import {
  JellyfinError,
  jellyfinRequest,
  type JellyfinClientInfo,
  type JellyfinFetch,
  type JellyfinSession
} from './auth.ts'
import type { JellyfinItem, JellyfinItemPage } from './types.ts'

/**
 * What the player's Jellyfin holds to watch: its libraries, and the movies,
 * shows, seasons and episodes in them, as the signed-in user may see them.
 *
 * Jellyfin's items arrive as `BaseItemDto`, a type for everything a server
 * can hold; these are narrowed to the few shapes the Watch side shows, and an
 * entry that is not one of them is left out rather than shown half-read.
 */

/** What a library holds, as far as the Watch side tells them apart. */
export type WatchLibraryKind = 'movies' | 'tvshows' | 'livetv' | 'other'

export interface WatchLibrary {
  id: string
  name: string
  kind: WatchLibraryKind
}

export type WatchItemKind = 'movie' | 'series' | 'season' | 'episode'

export interface WatchItem {
  id: string
  /** Empty when the server named nothing. */
  name: string
  kind: WatchItemKind
  year: number | null
  runtimeSeconds: number | null
  /** A season's or an episode's number. */
  number: number | null
  /** An episode's season number. */
  seasonNumber: number | null
  seriesId: string | null
  seasonId: string | null
}

/** Jellyfin counts time in ticks of 100 ns. */
export const TICKS_PER_SECOND = 10_000_000

/**
 * How many items one request asks for. A large library arrives in pages, so
 * no single answer has to hold all of it.
 */
export const PAGE_SIZE = 200

const ITEM_KINDS: Record<string, WatchItemKind> = {
  Movie: 'movie',
  Series: 'series',
  Season: 'season',
  Episode: 'episode'
}

const LIBRARY_KINDS: Record<string, WatchLibraryKind> = {
  movies: 'movies',
  tvshows: 'tvshows',
  livetv: 'livetv'
}

export class JellyfinLibrary {
  constructor(
    private readonly session: JellyfinSession,
    private readonly info: JellyfinClientInfo,
    private readonly fetch: JellyfinFetch
  ) {}

  /** The libraries on the player's home screen in Jellyfin, in its order. */
  async libraries(): Promise<WatchLibrary[]> {
    const page = itemPage(await this.get('/UserViews', {}))
    return page.Items.flatMap((item) =>
      validId(item)
        ? [
            {
              id: item.Id,
              name: item.Name ?? '',
              kind: LIBRARY_KINDS[item.CollectionType ?? ''] ?? 'other'
            }
          ]
        : []
    )
  }

  /** Every movie in a library, by name. */
  movies(libraryId: string): Promise<WatchItem[]> {
    return this.inLibrary(libraryId, 'Movie')
  }

  /** Every show in a library, by name. */
  shows(libraryId: string): Promise<WatchItem[]> {
    return this.inLibrary(libraryId, 'Series')
  }

  /** A show's seasons, in order. */
  async seasons(seriesId: string): Promise<WatchItem[]> {
    const page = itemPage(await this.get(`/Shows/${encodeURIComponent(seriesId)}/Seasons`, {}))
    return watchItems(page.Items, 'season')
  }

  /** A season's episodes, in order. */
  episodes(seriesId: string, seasonId: string): Promise<WatchItem[]> {
    return this.paged(`/Shows/${encodeURIComponent(seriesId)}/Episodes`, { seasonId }, 'episode')
  }

  private inLibrary(libraryId: string, type: 'Movie' | 'Series'): Promise<WatchItem[]> {
    return this.paged(
      '/Items',
      {
        parentId: libraryId,
        includeItemTypes: type,
        recursive: 'true',
        sortBy: 'SortName',
        sortOrder: 'Ascending'
      },
      ITEM_KINDS[type]
    )
  }

  /**
   * Every page of a list. It stops at the total the server counted, or at an
   * empty page, so a library that shrinks while it is read still ends.
   */
  private async paged(
    route: string,
    query: Record<string, string>,
    kind: WatchItemKind
  ): Promise<WatchItem[]> {
    const items: JellyfinItem[] = []
    for (;;) {
      const page = itemPage(
        await this.get(route, {
          ...query,
          startIndex: String(items.length),
          limit: String(PAGE_SIZE)
        })
      )
      items.push(...page.Items)
      if (page.Items.length === 0 || items.length >= page.TotalRecordCount) break
    }
    return watchItems(items, kind)
  }

  private get(route: string, query: Record<string, string>): Promise<unknown> {
    const search = new URLSearchParams({ userId: this.session.userId, ...query })
    return jellyfinRequest(this.fetch, this.session.server, this.info, {
      method: 'GET',
      route: `${route}?${search.toString()}`,
      token: this.session.token
    })
  }
}

function itemPage(answer: unknown): JellyfinItemPage {
  const page = answer as Partial<JellyfinItemPage> | null
  if (!Array.isArray(page?.Items) || typeof page.TotalRecordCount !== 'number') {
    throw new JellyfinError('the server answered a list without its items')
  }
  return page as JellyfinItemPage
}

function validId(item: unknown): item is JellyfinItem {
  const candidate = item as Partial<JellyfinItem> | null
  return typeof candidate?.Id === 'string' && candidate.Id !== ''
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

/** The items of the one kind a list asked for. */
function watchItems(items: unknown[], kind: WatchItemKind): WatchItem[] {
  return items.flatMap((item) => {
    if (!validId(item) || ITEM_KINDS[item.Type] !== kind) return []
    const ticks = numberOrNull(item.RunTimeTicks)
    return [
      {
        id: item.Id,
        name: typeof item.Name === 'string' ? item.Name : '',
        kind,
        year: numberOrNull(item.ProductionYear),
        runtimeSeconds: ticks === null ? null : Math.round(ticks / TICKS_PER_SECOND),
        number: numberOrNull(item.IndexNumber),
        seasonNumber: numberOrNull(item.ParentIndexNumber),
        seriesId: stringOrNull(item.SeriesId),
        seasonId: stringOrNull(item.SeasonId)
      }
    ]
  })
}
