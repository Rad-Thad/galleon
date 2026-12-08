import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SaveEnvironment } from '../savepaths.ts'
import { flycast } from './index.ts'
import { flycastSessionMapping } from './mapping.ts'
import { FLYCAST_SESSION_MAPPINGS, flycastSessionMappingFiles } from './padfiles.ts'
import {
  flycastSessionDefaultMapping,
  parseSdlControllerConfig,
  SDL_DATABASE_MAPPINGS
} from './sdl.ts'

const STEAM_PAD =
  '03000000de280000ff11000001000000,Steam Virtual Gamepad,a:b0,b:b1,back:b6,dpdown:h0.4,dpleft:h0.8,dpright:h0.2,dpup:h0.1,guide:b8,leftshoulder:b4,leftstick:b9,lefttrigger:a2,leftx:a0,lefty:a1,rightshoulder:b5,rightstick:b10,righttrigger:a5,rightx:a3,righty:a4,start:b7,x:b2,y:b3,platform:Linux,'

const CONFIG = '/home/p/.config/flycast'
const MAPPINGS = `${CONFIG}/mappings`

/** A player's mapping file for `name`, with the menu on Select (6) and an exit on Guide (8). */
function playerFile(name: string): string {
  return [
    '[digital]',
    'bind0 = 0:btn_a',
    'bind1 = 6:btn_menu',
    'bind2 = 8:btn_escape',
    '',
    '[emulator]',
    `mapping_name = ${name}`,
    'version = 3',
    ''
  ].join('\n')
}

function machine(files: Record<string, string>): SaveEnvironment {
  return {
    exists: (path) => path in files,
    dirs: () => [],
    files: (path) =>
      Object.keys(files)
        .filter((file) => file.startsWith(`${path}/`) && !file.slice(path.length + 1).includes('/'))
        .map((file) => file.slice(path.length + 1)),
    text: (path) => files[path] ?? null,
    head: () => null,
    newest: () => 0
  }
}

test("a pad with the player's own file gets that layout, menu and exit off Select and Guide", () => {
  const own = playerFile('Steam Virtual Gamepad')
  const files = flycastSessionMappingFiles({
    player: {
      configDir: CONFIG,
      env: machine({ [`${MAPPINGS}/SDL_Steam Virtual Gamepad.cfg`]: own })
    },
    padNames: [],
    sdlControllerConfig: STEAM_PAD
  })
  const [mapping] = parseSdlControllerConfig(STEAM_PAD)
  assert.deepEqual(files, [
    {
      name: 'SDL_Steam Virtual Gamepad.cfg',
      folder: FLYCAST_SESSION_MAPPINGS,
      content: flycastSessionMapping(own, { l3: 9, r3: 10 })
    }
  ])
  assert.ok(mapping)
  assert.ok(files[0].content.includes('9,10:btn_menu:0'))
  assert.ok(!files[0].content.includes('6:btn_menu'))
  assert.ok(!files[0].content.includes('btn_escape'))
})

test("without Steam's mapping the player's file still loses its menu and exit, and gets no new menu", () => {
  const own = playerFile('Some Pad')
  const [file] = flycastSessionMappingFiles({
    player: { configDir: CONFIG, env: machine({ [`${MAPPINGS}/SDL_Some Pad.cfg`]: own }) },
    padNames: []
  })
  assert.equal(file.content, flycastSessionMapping(own))
  assert.ok(!file.content.includes('btn_menu'))
})

test("a pad Flycast opened before, with no file of the player's, gets the default from Steam's mapping", () => {
  const files = flycastSessionMappingFiles({
    padNames: ['Steam Virtual Gamepad'],
    sdlControllerConfig: STEAM_PAD
  })
  const [mapping] = parseSdlControllerConfig(STEAM_PAD)
  assert.ok(mapping)
  assert.deepEqual(files, [
    {
      name: 'SDL_Steam Virtual Gamepad.cfg',
      folder: FLYCAST_SESSION_MAPPINGS,
      content: flycastSessionDefaultMapping(mapping)
    }
  ])
})

test("a player's file too old to rewrite gives way to Steam's mapping, else to Flycast's default", () => {
  const old = '[emulator]\nmapping_name = Steam Virtual Gamepad\nversion = 2\n'
  const env = machine({ [`${MAPPINGS}/SDL_Steam Virtual Gamepad.cfg`]: old })
  const [mapping] = parseSdlControllerConfig(STEAM_PAD)
  assert.ok(mapping)
  assert.deepEqual(
    flycastSessionMappingFiles({
      player: { configDir: CONFIG, env },
      padNames: [],
      sdlControllerConfig: STEAM_PAD
    }).map((file) => file.content),
    [flycastSessionDefaultMapping(mapping)]
  )
  const other = machine({
    [`${MAPPINGS}/SDL_Some Pad.cfg`]: '[emulator]\nmapping_name = Some Pad\nversion = 2\n'
  })
  assert.deepEqual(
    flycastSessionMappingFiles({ player: { configDir: CONFIG, env: other }, padNames: [] }),
    []
  )
})

/** Steam Input's virtual pad as the Deck's input devices name it (DEVICE-FACTS.md). */
const DECK_PAD = 'Microsoft X-Box 360 pad 0'
const STEAM_PAD_IDS = { vendor: 0x28de, product: 0x11ff }

test("without Steam's mapping, Steam's virtual pad gets the default from SDL's own database entry", () => {
  const [entry] = SDL_DATABASE_MAPPINGS
  assert.equal(entry.name, 'Steam Virtual Gamepad')
  const expected = [
    {
      name: 'SDL_Steam Virtual Gamepad.cfg',
      folder: FLYCAST_SESSION_MAPPINGS,
      content: flycastSessionDefaultMapping(entry)
    }
  ]
  assert.deepEqual(flycastSessionMappingFiles({ padNames: ['Steam Virtual Gamepad'] }), expected)
  // The entry is SDL's Linux one: the sticks are buttons 9 and 10, as Steam's own mapping says.
  assert.ok(expected[0].content.includes('9,10:btn_menu:0'))
})

test("a pad named as its device is named takes SDL's entry for its vendor and product", () => {
  const [entry] = SDL_DATABASE_MAPPINGS
  const ids = new Map([[DECK_PAD, STEAM_PAD_IDS]])
  assert.deepEqual(flycastSessionMappingFiles({ padNames: [DECK_PAD], padIds: ids }), [
    {
      name: `SDL_${DECK_PAD}.cfg`,
      folder: FLYCAST_SESSION_MAPPINGS,
      content: flycastSessionDefaultMapping(entry)
    }
  ])
  // Without the device's ids, or with another pad's, the name alone says nothing.
  assert.deepEqual(flycastSessionMappingFiles({ padNames: [DECK_PAD] }), [])
  assert.deepEqual(
    flycastSessionMappingFiles({
      padNames: [DECK_PAD],
      padIds: new Map([[DECK_PAD, { vendor: 0x045e, product: 0x028e }]])
    }),
    []
  )
})

test("Steam's own mapping for a pad comes before SDL's database entry", () => {
  const remapped = STEAM_PAD.replace('leftstick:b9', 'leftstick:b11')
  const [mapping] = parseSdlControllerConfig(remapped)
  assert.ok(mapping)
  const [file] = flycastSessionMappingFiles({
    padNames: [DECK_PAD],
    padIds: new Map([[DECK_PAD, STEAM_PAD_IDS]]),
    sdlControllerConfig: remapped
  })
  assert.equal(file.content, flycastSessionDefaultMapping(mapping))
  assert.ok(file.content.includes('11,10:btn_menu:0'))
})

test('a pad known by nothing but its name gets no file', () => {
  assert.deepEqual(flycastSessionMappingFiles({ padNames: ['Unknown Pad'] }), [])
  assert.deepEqual(
    flycastSessionMappingFiles({ padNames: ['Unknown Pad'], sdlControllerConfig: STEAM_PAD }),
    []
  )
})

test("only the player's plain file for a pad is read: not a per-game one, nor one saved for another name", () => {
  const files = flycastSessionMappingFiles({
    player: {
      configDir: CONFIG,
      env: machine({
        [`${MAPPINGS}/SDL_Pad_T1234M.cfg`]: playerFile('Pad'),
        [`${MAPPINGS}/SDL_Renamed.cfg`]: playerFile('Pad'),
        [`${MAPPINGS}/SDL_Blank.cfg`]: '[digital]\nbind0 = 0:btn_a\n',
        [`${MAPPINGS}/notes.txt`]: playerFile('notes')
      })
    },
    padNames: []
  })
  assert.deepEqual(files, [])
})

test("a pad Flycast named takes the player's file of its name, whatever pad that file says it was saved for", () => {
  // EmuDeck's file for Steam's virtual pad says it was saved for another
  // name; Flycast loads a pad's file by its file name alone.
  const own = playerFile('Steam Virtual Gamepad')
  const sources = {
    player: {
      configDir: CONFIG,
      env: machine({ [`${MAPPINGS}/SDL_Microsoft X-Box 360 pad 0.cfg`]: own })
    },
    sdlControllerConfig: STEAM_PAD
  }
  assert.deepEqual(flycastSessionMappingFiles({ ...sources, padNames: [] }), [])
  assert.deepEqual(
    flycastSessionMappingFiles({ ...sources, padNames: ['Microsoft X-Box 360 pad 0'] }),
    [
      {
        name: 'SDL_Microsoft X-Box 360 pad 0.cfg',
        folder: FLYCAST_SESSION_MAPPINGS,
        // Steam's mapping is for another name, so the sticks are not known
        // and the menu is off the pad for the session (ADR 0019, point 1).
        content: flycastSessionMapping(own, undefined)
      }
    ]
  )
})

test('a pad name with characters Flycast replaces is written under the name Flycast looks for', () => {
  const name = 'Pad: A/B'
  const files = flycastSessionMappingFiles({
    player: {
      configDir: CONFIG,
      env: machine({ [`${MAPPINGS}/SDL_Pad- A-B.cfg`]: playerFile(name) })
    },
    padNames: [name, 'Pad? A/B']
  })
  // The second name is a different pad Flycast would read the same file for.
  assert.deepEqual(
    files.map((file) => file.name),
    ['SDL_Pad- A-B.cfg']
  )
})

test("Flycast's launch reads the session's mapping folder, and its launch files are built in it", () => {
  const argv = flycast.launch({
    exec: ['flycast'],
    installRef: 'flycast',
    system: 'dreamcast',
    romPath: '/roms/dreamcast/game.chd',
    launcherDir: '/home/p/.config/galleon/launch/flycast'
  })
  assert.deepEqual(argv, [
    'flycast',
    '-config',
    'config:Dreamcast.MappingsPath=/home/p/.config/galleon/launch/flycast/mappings',
    '/roms/dreamcast/game.chd'
  ])
  const files = flycast.launchFiles?.({
    system: 'dreamcast',
    launcherDir: '/l',
    player: {
      home: '/home/p',
      configDir: '/home/p/.config',
      env: machine({ [`${MAPPINGS}/SDL_Pad.cfg`]: playerFile('Pad') }),
      romPath: '/roms/dreamcast/game.chd'
    }
  })
  assert.deepEqual(
    files?.map((file) => [file.folder, file.name]),
    [[FLYCAST_SESSION_MAPPINGS, 'SDL_Pad.cfg']]
  )
  assert.deepEqual(flycast.launchFiles?.({ system: 'dreamcast', launcherDir: '/l' }), [])
})

test("the pads Flycast's output named are read from its log line, and get a file next launch", () => {
  assert.deepEqual(
    flycast.padNamesFromOutput?.(
      "00:00:01.234 sdl/sdl_gamepad.cpp:300 N[INPUT]: SDL: Opened joystick 0 on port 0: 'Steam Virtual Gamepad' unique_id=sdl_steam_virtual_gamepad_03000000de280000ff11000001000000"
    ),
    ['Steam Virtual Gamepad']
  )
  assert.deepEqual(flycast.padNamesFromOutput?.('N[INPUT]: Joystick 0 removed'), [])
  const files = flycast.launchFiles?.({
    system: 'dreamcast',
    launcherDir: '/l',
    sdlControllerConfig: STEAM_PAD,
    padNames: ['Steam Virtual Gamepad']
  })
  assert.deepEqual(
    files?.map((file) => [file.folder, file.name]),
    [[FLYCAST_SESSION_MAPPINGS, 'SDL_Steam Virtual Gamepad.cfg']]
  )
})

test('a launch folder Flycast would read as more than one folder is left off its command line', () => {
  for (const launcherDir of ['/home/a;b/launch', '"/home/a/launch', "/home/o'b/launch", '/a,b']) {
    const argv = flycast.launch({
      exec: ['flycast'],
      installRef: 'flycast',
      system: 'dreamcast',
      romPath: '/roms/game.chd',
      launcherDir
    })
    assert.deepEqual(argv, ['flycast', '/roms/game.chd'], launcherDir)
  }
})

test("Flycast's line for a pad given its own default is told from its other lines", () => {
  const defaulted = flycast.padDefaultedFromOutput
  assert.equal(
    defaulted?.(
      '00:00:01.300 sdl/sdl_gamepad.cpp:652 N[INPUT]: Resetting SDL gamepad to default: 0 0'
    ),
    true
  )
  assert.equal(
    defaulted?.(
      "00:00:01.234 sdl/sdl_gamepad.cpp:221 N[INPUT]: SDL: Opened joystick 0 on port 0: 'Steam Virtual Gamepad' unique_id=x"
    ),
    false
  )
  assert.equal(defaulted?.(''), false)
})
