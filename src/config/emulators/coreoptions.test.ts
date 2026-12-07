import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  CORE_OPTION_SECTION,
  configValues,
  playerOptionsFile,
  readCoreOptionsConfig,
  sessionOptionsFile
} from './coreoptions.ts'
import { retroarch } from './retroarch/index.ts'
import type { SaveEnvironment } from './savepaths.ts'
import type { SessionSetting } from './types.ts'

function machine(files: Record<string, string>): SaveEnvironment {
  return {
    exists: (path) => path in files,
    dirs: () => [],
    files: () => [],
    text: (path) => files[path] ?? null,
    head: () => null,
    newest: () => 0
  }
}

const CFG = '/home/p/.config/retroarch/retroarch.cfg'
const option = (key: string, value: string): SessionSetting => ({
  section: CORE_OPTION_SECTION,
  key,
  value
})

test('config values keep keys as written, quoted or not, the last one winning', () => {
  const values = configValues(
    '# a comment\nsnes9x_region = "pal"\nduckstation_CDROM.LoadImagePatches = true\r\n' +
      'fbneo-cpu-speed-adjust = "100%"\nsnes9x_region = "ntsc"\n'
  )
  assert.equal(values.get('snes9x_region'), 'ntsc')
  assert.equal(values.get('duckstation_CDROM.LoadImagePatches'), 'true')
  assert.equal(values.get('fbneo-cpu-speed-adjust'), '100%')
  assert.equal(values.has('#'), false)
})

test("the player's config, read for where core options live", () => {
  const read = (text: string) => readCoreOptionsConfig(text, CFG, '/home/p')
  assert.deepEqual(read(''), {
    configDir: '/home/p/.config/retroarch/config',
    globalFile: '/home/p/.config/retroarch/retroarch-core-options.cfg',
    gameSpecific: true,
    global: false
  })
  assert.deepEqual(
    read(
      'rgui_config_directory = "~/rc"\ncore_options_path = "~/opts.cfg"\n' +
        'game_specific_options = "false"\nglobal_core_options = "true"\n'
    ),
    { configDir: '/home/p/rc', globalFile: '/home/p/opts.cfg', gameSpecific: false, global: true }
  )
  // RetroArch reads "1" as true too.
  assert.equal(read('global_core_options = "1"\n').global, true)
  // Set to `default` or nothing, the folder of the config itself.
  assert.equal(read('rgui_config_directory = "default"\n').configDir, '/home/p/.config/retroarch')
  assert.equal(read('rgui_config_directory = ""\n').configDir, '/home/p/.config/retroarch')
  assert.equal(
    read('core_options_path = ""\n').globalFile,
    '/home/p/.config/retroarch/retroarch-core-options.cfg'
  )
})

test('the options file RetroArch would read: game, folder, core, then global', () => {
  const dir = '/home/p/.config/retroarch/config/Snes9x'
  const game = `${dir}/Mario (USA).opt`
  const folder = `${dir}/snes.opt`
  const core = `${dir}/Snes9x.opt`
  const config = readCoreOptionsConfig('', CFG, '/home/p')
  const rom = '/roms/snes/Mario (USA).sfc'
  const pick = (files: string[], over = {}) =>
    playerOptionsFile(
      machine(Object.fromEntries(files.map((file) => [file, '']))),
      { ...config, ...over },
      'Snes9x',
      rom
    )
  assert.equal(pick([game, folder, core]), game)
  assert.equal(pick([folder, core]), folder)
  assert.equal(pick([core]), core)
  assert.equal(pick([]), config.globalFile)
  // Without game-specific options, neither the game's nor the folder's.
  assert.equal(pick([game, folder, core], { gameSpecific: false }), core)
  // With the global file in use, no per-core file is read.
  assert.equal(pick([core], { global: true }), config.globalFile)
  assert.equal(pick([game], { global: true }), game)
})

test("the session's options replace the player's lines for their keys, and only those", () => {
  const player =
    'snes9x_region = "auto"\r\nsnes9x_overclock_superfx = "100%"\n\nsnes9x_region = "ntsc"\n'
  assert.equal(
    sessionOptionsFile(player, [option('snes9x_region', 'pal'), option('snes9x_audio', 'on')]),
    'snes9x_overclock_superfx = "100%"\nsnes9x_region = "pal"\nsnes9x_audio = "on"\n'
  )
  assert.equal(sessionOptionsFile(null, [option('a', '1')]), 'a = "1"\n')
})

test("RetroArch's launch files: core options in a file of the launch's own, the player's beneath", () => {
  const home = '/home/p'
  const opts = '/home/p/.config/retroarch/config/Snes9x/Snes9x.opt'
  const env = machine({
    [CFG]: 'savefile_directory = "~/saves"\n',
    [opts]: 'snes9x_region = "auto"\nsnes9x_layer_1 = "enabled"\n'
  })
  const files = retroarch.launchFiles?.({
    system: 'snes',
    session: [{ section: '', key: 'video_smooth', value: 'true' }, option('snes9x_region', 'pal')],
    launcherDir: '/galleon/launch',
    player: { home, configDir: null, env, romPath: '/roms/snes/game.sfc' }
  })
  assert.deepEqual(
    files?.map((file) => file.name),
    ['retroarch-append.cfg', 'retroarch-core-options.cfg']
  )
  const [append, options] = files ?? []
  assert.ok(append.content.includes('video_smooth = "true"\n'))
  assert.ok(!append.content.includes('snes9x_region'))
  assert.ok(
    append.content.endsWith(
      'core_options_path = "/galleon/launch/retroarch-core-options.cfg"\n' +
        'global_core_options = "true"\ngame_specific_options = "false"\n'
    )
  )
  assert.equal(options.content, 'snes9x_layer_1 = "enabled"\nsnes9x_region = "pal"\n')
})

test('RetroArch without a config of the player takes the session options alone', () => {
  const [, options] =
    retroarch.launchFiles?.({
      system: 'snes',
      session: [option('snes9x_region', 'pal')],
      launcherDir: '/galleon/launch',
      player: { home: '/home/p', configDir: null, env: machine({}), romPath: '/roms/g.sfc' }
    }) ?? []
  assert.equal(options.content, 'snes9x_region = "pal"\n')
})

test('a session without core options leaves the options file to RetroArch', () => {
  const files =
    retroarch.launchFiles?.({
      system: 'snes',
      session: [{ section: '', key: 'video_smooth', value: 'true' }],
      launcherDir: '/galleon/launch'
    }) ?? []
  assert.equal(files.length, 1)
  assert.ok(!files[0].content.includes('core_options_path'))
})

test("core options are refused without the player's install, or for a core of unknown name", () => {
  const session = [option('snes9x_region', 'pal')]
  assert.throws(
    () => retroarch.launchFiles?.({ system: 'snes', session, launcherDir: '/l' }),
    /no core options for Snes9x/
  )
  const player = { home: '/home/p', configDir: null, env: machine({}), romPath: '/r/g.sfc' }
  assert.throws(
    () =>
      retroarch.launchFiles?.({
        system: 'snes',
        variant: 'not-a-core',
        session,
        launcherDir: '/l',
        player
      }),
    /no core options for snes/
  )
  // Nor may a session point RetroArch at another options file itself.
  for (const key of ['core_options_path', 'global_core_options', 'game_specific_options']) {
    assert.throws(
      () =>
        retroarch.launchFiles?.({
          system: 'snes',
          session: [{ section: '', key, value: 'x' }],
          launcherDir: '/l'
        }),
      /not for RetroArch/
    )
  }
})

test('with hardcore on, the core options it forbids are held back and left out', () => {
  const hardcore = 'cheevos_enable = "true"\ncheevos_hardcore_mode_enable = "true"\n'
  const ctx = (cfg: string, session: SessionSetting[]) => ({
    system: 'snes',
    session,
    launcherDir: '/galleon/launch',
    player: { home: '/home/p', configDir: null, env: machine({ [CFG]: cfg }), romPath: '/r/g.sfc' }
  })
  const session = [
    { section: '', key: 'video_smooth', value: 'true' },
    option('snes9x_region', 'pal'),
    option('snes9x_layer_2', 'disabled'),
    option('snes9x_audio_interpolation', 'none')
  ]
  assert.deepEqual(
    retroarch.sessionHeldBack?.(ctx(hardcore, session)).map((setting) => setting.key),
    ['snes9x_region', 'snes9x_layer_2']
  )
  const [append, options] = retroarch.launchFiles?.(ctx(hardcore, session)) ?? []
  assert.ok(append.content.includes('video_smooth = "true"\n'))
  assert.equal(options.content, 'snes9x_audio_interpolation = "none"\n')
  // A value hardcore allows is kept.
  assert.deepEqual(
    retroarch.sessionHeldBack?.(ctx(hardcore, [option('snes9x_region', 'ntsc')])),
    []
  )
  // With only forbidden options, no options file is pointed at at all.
  const only = retroarch.launchFiles?.(ctx(hardcore, [option('snes9x_region', 'pal')])) ?? []
  assert.equal(only.length, 1)
  assert.ok(!only[0].content.includes('core_options_path'))
  // Hardcore asked for but achievements off, or achievements without hardcore: nothing held.
  for (const cfg of [
    'cheevos_hardcore_mode_enable = "true"\n',
    'cheevos_enable = "true"\ncheevos_hardcore_mode_enable = "false"\n'
  ]) {
    assert.deepEqual(retroarch.sessionHeldBack?.(ctx(cfg, session)), [])
    const [, kept] = retroarch.launchFiles?.(ctx(cfg, session)) ?? []
    assert.ok(kept.content.includes('snes9x_region = "pal"'))
  }
  // Other cores' tables are not this one's.
  assert.deepEqual(
    retroarch.sessionHeldBack?.({ ...ctx(hardcore, [option('pcsx_rearmed_psxclock', '50')]) }),
    []
  )
  assert.deepEqual(
    retroarch
      .sessionHeldBack?.({
        ...ctx(hardcore, [option('pcsx_rearmed_psxclock', '50')]),
        system: 'psx',
        variant: 'pcsx_rearmed'
      })
      .map((setting) => setting.key),
    ['pcsx_rearmed_psxclock']
  )
})
