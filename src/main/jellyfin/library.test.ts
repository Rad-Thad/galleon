import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { JellyfinError, type JellyfinClientInfo, type JellyfinFetch } from './auth.ts'
import { GUIDE_HORIZON_MS, JellyfinLibrary, PAGE_SIZE, TICKS_PER_SECOND } from './library.ts'

const INFO: JellyfinClientInfo = {
  client: 'Galleon',
  device: 'Steam Deck',
  deviceId: 'test-device-1',
  version: '0.20.0'
}

const SESSION = {
  server: 'http://127.0.0.1:8096',
  serverId: 's1',
  userId: 'u1',
  userName: 'player',
  token: 'secret-token'
}

interface Asked {
  path: string
  query: URLSearchParams
  headers: Record<string, string>
}

/** A server answering GETs by path; `answer` sees the query, for paging. */
function fakeServer(answer: (path: string, query: URLSearchParams) => unknown): {
  fetch: JellyfinFetch
  asked: Asked[]
} {
  const asked: Asked[] = []
  const fetch: JellyfinFetch = async (url, init) => {
    const { pathname, searchParams } = new URL(url)
    assert.equal(init.method, 'GET')
    asked.push({ path: pathname, query: searchParams, headers: init.headers })
    const body = answer(pathname, searchParams)
    if (body === undefined) return { status: 404, json: async () => null }
    return { status: 200, json: async () => body }
  }
  return { fetch, asked }
}

function page(items: unknown[], total = items.length): unknown {
  return { Items: items, TotalRecordCount: total, StartIndex: 0 }
}

describe('the Jellyfin library', () => {
  test("lists the user's libraries, telling movies, shows and Live TV apart", async () => {
    const server = fakeServer((path) =>
      path === '/UserViews'
        ? page([
            { Id: 'm', Name: 'Movies', Type: 'CollectionFolder', CollectionType: 'movies' },
            { Id: 't', Name: 'Shows', Type: 'CollectionFolder', CollectionType: 'tvshows' },
            { Id: 'l', Name: 'Live TV', Type: 'UserView', CollectionType: 'livetv' },
            { Id: 'p', Name: null, Type: 'CollectionFolder', CollectionType: 'photos' },
            { Id: 'x', Name: 'Mixed', Type: 'CollectionFolder' },
            { Name: 'no id', Type: 'CollectionFolder', CollectionType: 'movies' }
          ])
        : undefined
    )
    const libraries = await new JellyfinLibrary(SESSION, INFO, server.fetch).libraries()
    assert.deepEqual(libraries, [
      { id: 'm', name: 'Movies', kind: 'movies' },
      { id: 't', name: 'Shows', kind: 'tvshows' },
      { id: 'l', name: 'Live TV', kind: 'livetv' },
      { id: 'p', name: '', kind: 'other' },
      { id: 'x', name: 'Mixed', kind: 'other' }
    ])
    assert.equal(server.asked[0].query.get('userId'), 'u1')
  })

  test("asks as the signed-in user, with the session's token on every request", async () => {
    const server = fakeServer(() => page([]))
    const library = new JellyfinLibrary(SESSION, INFO, server.fetch)
    await library.libraries()
    await library.movies('m')
    await library.seasons('s')
    for (const { headers, query } of server.asked) {
      assert.match(headers.Authorization, /Token="secret-token"/)
      assert.equal(query.get('userId'), 'u1')
      assert.equal(query.get('api_key'), null)
    }
  })

  test("lists a library's movies and shows by name, recursively, with their year and length", async () => {
    const server = fakeServer((path, query) => {
      if (path !== '/Items') return undefined
      return query.get('includeItemTypes') === 'Movie'
        ? page([
            {
              Id: 'mv1',
              Name: 'A Trip to the Moon',
              Type: 'Movie',
              ProductionYear: 1902,
              RunTimeTicks: 780 * TICKS_PER_SECOND
            },
            { Id: 'bx', Name: 'A box set', Type: 'BoxSet' }
          ])
        : page([{ Id: 'sh1', Name: 'A show', Type: 'Series', ProductionYear: null }])
    })
    const library = new JellyfinLibrary(SESSION, INFO, server.fetch)
    assert.deepEqual(await library.movies('m'), [
      {
        id: 'mv1',
        name: 'A Trip to the Moon',
        kind: 'movie',
        year: 1902,
        runtimeSeconds: 780,
        number: null,
        seasonNumber: null,
        seriesId: null,
        seasonId: null,
        seriesName: null,
        resumeSeconds: null,
        played: false
      }
    ])
    assert.deepEqual(
      (await library.shows('t')).map((s) => [s.id, s.kind, s.year]),
      [['sh1', 'series', null]]
    )
    const [movies, shows] = server.asked.map((a) => a.query)
    for (const [query, type, parent] of [
      [movies, 'Movie', 'm'],
      [shows, 'Series', 't']
    ] as const) {
      assert.equal(query.get('parentId'), parent)
      assert.equal(query.get('includeItemTypes'), type)
      assert.equal(query.get('recursive'), 'true')
      assert.equal(query.get('sortBy'), 'SortName')
    }
  })

  test("lists a show's seasons and a season's episodes, numbered", async () => {
    const server = fakeServer((path, query) => {
      if (path === '/Shows/sh%201/Seasons')
        return page([
          { Id: 'se1', Name: 'Season 1', Type: 'Season', IndexNumber: 1, SeriesId: 'sh 1' },
          { Id: 'se0', Name: 'Specials', Type: 'Season', IndexNumber: 0, SeriesId: 'sh 1' }
        ])
      if (path.endsWith('/Episodes') && query.get('seasonId') === 'se1')
        return page([
          {
            Id: 'ep1',
            Name: 'Pilot',
            Type: 'Episode',
            IndexNumber: 1,
            ParentIndexNumber: 1,
            SeriesId: 'sh 1',
            SeasonId: 'se1',
            RunTimeTicks: 1_234.4 * TICKS_PER_SECOND
          }
        ])
      return undefined
    })
    const library = new JellyfinLibrary(SESSION, INFO, server.fetch)
    assert.deepEqual(
      (await library.seasons('sh 1')).map((s) => [s.id, s.number, s.seriesId]),
      [
        ['se1', 1, 'sh 1'],
        ['se0', 0, 'sh 1']
      ]
    )
    assert.deepEqual(await library.episodes('sh 1', 'se1'), [
      {
        id: 'ep1',
        name: 'Pilot',
        kind: 'episode',
        year: null,
        runtimeSeconds: 1234,
        number: 1,
        seasonNumber: 1,
        seriesId: 'sh 1',
        seasonId: 'se1',
        seriesName: null,
        resumeSeconds: null,
        played: false
      }
    ])
    assert.equal(server.asked[0].path, '/Shows/sh%201/Seasons')
  })

  test('reads a large library page by page, up to the total the server counts', async () => {
    const total = PAGE_SIZE * 2 + 3
    const all = Array.from({ length: total }, (_, i) => ({
      Id: `mv${i}`,
      Name: `Movie ${i}`,
      Type: 'Movie'
    }))
    const server = fakeServer((_path, query) => {
      const start = Number(query.get('startIndex'))
      const limit = Number(query.get('limit'))
      return page(all.slice(start, start + limit), total)
    })
    const movies = await new JellyfinLibrary(SESSION, INFO, server.fetch).movies('m')
    assert.equal(movies.length, total)
    assert.equal(movies[total - 1].id, `mv${total - 1}`)
    assert.deepEqual(
      server.asked.map((a) => a.query.get('startIndex')),
      ['0', String(PAGE_SIZE), String(PAGE_SIZE * 2)]
    )
    assert.ok(server.asked.every((a) => a.query.get('limit') === String(PAGE_SIZE)))
  })

  test('ends on an empty page even when the count promised more', async () => {
    let calls = 0
    const server = fakeServer(() => {
      calls += 1
      return calls === 1 ? page([{ Id: 'mv0', Type: 'Movie' }], 50) : page([], 50)
    })
    const movies = await new JellyfinLibrary(SESSION, INFO, server.fetch).movies('m')
    assert.deepEqual(
      movies.map((m) => [m.id, m.name]),
      [['mv0', '']]
    )
    assert.equal(calls, 2)
  })

  test('Continue watching holds started movies and episodes, with where each stopped', async () => {
    const server = fakeServer((path) =>
      path === '/UserItems/Resume'
        ? page([
            {
              Id: 'ep2',
              Name: 'The second one',
              Type: 'Episode',
              SeriesName: 'A show',
              SeriesId: 'sh1',
              IndexNumber: 2,
              ParentIndexNumber: 1,
              UserData: { PlaybackPositionTicks: 61.6 * TICKS_PER_SECOND, Played: false }
            },
            {
              Id: 'mv1',
              Name: 'A Trip to the Moon',
              Type: 'Movie',
              UserData: { PlaybackPositionTicks: 300 * TICKS_PER_SECOND, Played: false }
            },
            { Id: 'au1', Name: 'A song', Type: 'Audio' }
          ])
        : undefined
    )
    const items = await new JellyfinLibrary(SESSION, INFO, server.fetch).continueWatching()
    assert.deepEqual(
      items.map((i) => [i.id, i.kind, i.seriesName, i.resumeSeconds, i.played]),
      [
        ['ep2', 'episode', 'A show', 62, false],
        ['mv1', 'movie', null, 300, false]
      ]
    )
    const query = server.asked[0].query
    assert.equal(query.get('mediaTypes'), 'Video')
    assert.equal(query.get('enableUserData'), 'true')
    assert.equal(query.get('limit'), String(PAGE_SIZE))
  })

  test('Next up holds the next episode of each show, from its start unless begun', async () => {
    const server = fakeServer((path) =>
      path === '/Shows/NextUp'
        ? page([
            {
              Id: 'ep3',
              Name: 'Three',
              Type: 'Episode',
              SeriesName: 'A show',
              UserData: { PlaybackPositionTicks: 0, Played: false }
            },
            { Id: 'ep9', Name: 'Nine', Type: 'Episode', SeriesName: 'Another', UserData: null },
            {
              Id: 'ep4',
              Type: 'Episode',
              UserData: { PlaybackPositionTicks: 0, Played: true }
            },
            { Id: 'sh1', Name: 'A show', Type: 'Series' }
          ])
        : undefined
    )
    const items = await new JellyfinLibrary(SESSION, INFO, server.fetch).nextUp()
    assert.deepEqual(
      items.map((i) => [i.id, i.seriesName, i.resumeSeconds, i.played]),
      [
        ['ep3', 'A show', null, false],
        ['ep9', 'Another', null, false],
        ['ep4', null, null, true]
      ]
    )
    assert.equal(server.asked[0].query.get('userId'), 'u1')
  })

  test('Live TV lists each channel with what is on now and what follows', async () => {
    const now = new Date('2026-12-04T20:30:00Z')
    const at = (hhmm: string): string => `2026-12-04T${hhmm}:00Z`
    const server = fakeServer((path) => {
      if (path === '/LiveTv/Channels')
        return page([
          { Id: 'c1', Name: 'One', Type: 'TvChannel', ChannelNumber: '1' },
          { Id: 'c2', Name: 'Two', Type: 'LiveTvChannel', ChannelNumber: '4.1' },
          { Id: 'c3', Name: 'Off air', Type: 'TvChannel' },
          { Id: 'x', Name: 'Not a channel', Type: 'Folder' }
        ])
      if (path === '/LiveTv/Programs')
        return page([
          // Ended already: a server may answer one that ends right at `now`.
          {
            Id: 'p0',
            Name: 'Done',
            Type: 'Program',
            ChannelId: 'c1',
            StartDate: at('19:30'),
            EndDate: at('20:30')
          },
          {
            Id: 'p2',
            Name: 'Later',
            Type: 'Program',
            ChannelId: 'c1',
            StartDate: at('21:00'),
            EndDate: at('22:00')
          },
          {
            Id: 'p1',
            Name: 'News',
            Type: 'Program',
            ChannelId: 'c1',
            StartDate: at('20:00'),
            EndDate: at('21:00')
          },
          {
            Id: 'p3',
            Name: 'Film',
            Type: 'LiveTvProgram',
            ChannelId: 'c2',
            StartDate: at('21:15'),
            EndDate: at('23:00')
          },
          { Id: 'bad', Name: 'No end', Type: 'Program', ChannelId: 'c2', StartDate: at('20:00') },
          {
            Id: 'orphan',
            Name: 'Nowhere',
            Type: 'Program',
            StartDate: at('20:00'),
            EndDate: at('21:00')
          }
        ])
      return undefined
    })
    const channels = await new JellyfinLibrary(SESSION, INFO, server.fetch).liveTv(now)
    const ms = (hhmm: string): number => Date.parse(at(hhmm))
    assert.deepEqual(channels, [
      {
        id: 'c1',
        name: 'One',
        number: '1',
        now: { id: 'p1', name: 'News', start: ms('20:00'), end: ms('21:00') },
        next: { id: 'p2', name: 'Later', start: ms('21:00'), end: ms('22:00') }
      },
      {
        id: 'c2',
        name: 'Two',
        number: '4.1',
        now: null,
        next: { id: 'p3', name: 'Film', start: ms('21:15'), end: ms('23:00') }
      },
      { id: 'c3', name: 'Off air', number: null, now: null, next: null }
    ])
    const guide = server.asked.find((a) => a.path === '/LiveTv/Programs')?.query
    assert.equal(guide?.get('minEndDate'), now.toISOString())
    assert.equal(
      guide?.get('maxStartDate'),
      new Date(now.getTime() + GUIDE_HORIZON_MS).toISOString()
    )
    assert.equal(guide?.get('sortBy'), 'StartDate')
    assert.equal(guide?.get('channelIds'), null)
    assert.equal(guide?.get('userId'), 'u1')
  })

  test('Live TV takes the next programme when the guide overlaps by a minute', async () => {
    const at = (hhmm: string): string => `2026-12-04T${hhmm}:00Z`
    const guide = [
      { Id: 'a', Type: 'Program', ChannelId: 'c1', StartDate: at('20:00'), EndDate: at('21:01') },
      { Id: 'b', Type: 'Program', ChannelId: 'c1', StartDate: at('21:00'), EndDate: at('22:00') },
      { Id: 'c', Type: 'Program', ChannelId: 'c1', StartDate: at('22:00'), EndDate: at('23:00') }
    ]
    const server = fakeServer((path) =>
      path === '/LiveTv/Channels'
        ? page([{ Id: 'c1', Name: 'One', Type: 'TvChannel' }])
        : page(guide)
    )
    const library = new JellyfinLibrary(SESSION, INFO, server.fetch)
    const before = await library.liveTv(new Date(at('20:30')))
    assert.deepEqual([before[0].now?.id, before[0].next?.id], ['a', 'b'])
    // In the overlap the programme that began last is the one on.
    const during = await library.liveTv(new Date('2026-12-04T21:00:30Z'))
    assert.deepEqual([during[0].now?.id, during[0].next?.id], ['b', 'c'])
  })

  test('an answer that is not a list, or a refusal, is a JellyfinError without the token', async () => {
    const notAList = fakeServer(() => ({ Items: 'nope' }))
    await assert.rejects(new JellyfinLibrary(SESSION, INFO, notAList.fetch).libraries(), (e) => {
      assert.ok(e instanceof JellyfinError)
      return true
    })
    const refused: JellyfinFetch = async () => ({ status: 401, json: async () => null })
    await assert.rejects(new JellyfinLibrary(SESSION, INFO, refused).movies('m'), (e) => {
      assert.ok(e instanceof JellyfinError)
      assert.equal(e.status, 401)
      assert.equal(e.message, 'GET /Items answered 401')
      assert.doesNotMatch(e.message, /secret-token|u1/)
      return true
    })
  })
})
