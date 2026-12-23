import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dolphin } from './dolphin/index.ts'
import { flycast } from './flycast/index.ts'
import { EMULATORS } from './index.ts'
import { retroarch } from './retroarch/index.ts'
import { checkedSessionSettings, sessionSettingsProblem } from './session.ts'
import type { LaunchContext, SessionSetting } from './types.ts'

const base: LaunchContext = {
  exec: ['/usr/bin/emu'],
  installRef: '/usr/bin/emu',
  system: 'snes',
  romPath: '/roms/game.bin',
  launcherDir: '/galleon/launch'
}

test('settings that can be given as they stand have no problem', () => {
  assert.equal(sessionSettingsProblem([]), null)
  assert.equal(
    sessionSettingsProblem([
      { section: '', key: 'video_shader_enable', value: 'true' },
      { section: 'config', key: 'rend.Resolution', value: '960' },
      { section: 'GFX.Settings', key: 'InternalResolution', value: '2' },
      { section: 'GFX.Settings', key: 'MSAA', value: '' }
    ]),
    null
  )
})

test('settings that would read back wrong or start a setting of their own are refused', () => {
  const one = (setting: SessionSetting) => sessionSettingsProblem([setting])
  assert.equal(one({ section: '', key: '', value: 'x' }), 'bad-key:')
  assert.equal(one({ section: '', key: ' video', value: 'x' }), 'bad-key: video')
  assert.equal(one({ section: '', key: 'a=b', value: 'x' }), 'bad-key:a=b')
  assert.equal(one({ section: '', key: 'a:b', value: 'x' }), 'bad-key:a:b')
  assert.equal(one({ section: 'Video ', key: 'a', value: 'x' }), 'bad-section:Video ')
  assert.equal(one({ section: 'a:b', key: 'c', value: 'x' }), 'bad-section:a:b')
  assert.equal(one({ section: 'a=b', key: 'c', value: 'x' }), 'bad-section:a=b')
  assert.equal(one({ section: '', key: 'a', value: ' x' }), 'untrimmed-value:a')
  assert.equal(one({ section: '', key: 'a', value: 'x\nb = "y"' }), 'bad-character:a')
  assert.equal(one({ section: '', key: 'a', value: 'x"' }), 'bad-character:a')
  assert.equal(one({ section: 'S\r', key: 'a', value: 'x' }), 'bad-section:S\r')
  assert.equal(one({ section: '', key: 'a b', value: 'x' }), 'bad-key:a b')
})

test('a settings file takes a quote in a section, and refuses a bracket there', () => {
  const inFile = (section: string, key = 'k', value = '') =>
    sessionSettingsProblem([{ section, key, value }], 'file')
  const section = 'Input Profile "steamdeck"'
  assert.equal(inFile(section), null)
  assert.equal(inFile('a]b'), 'bad-section:a]b')
  assert.equal(inFile('a[b'), 'bad-section:a[b')
  assert.equal(inFile('S', 'k"'), 'bad-character:k"')
  assert.equal(inFile('S', 'k', 'x"'), 'bad-character:k')
  assert.equal(inFile('a\nb'), 'bad-character:k')
  // On a command line a quote stays refused everywhere.
  assert.equal(sessionSettingsProblem([{ section, key: 'k', value: '' }]), 'bad-character:k')
})

test('a settings file takes a key with single spaces inside it, and nothing else spaced', () => {
  const inFile = (key: string) =>
    sessionSettingsProblem([{ section: 'ControlMapping', key, value: '' }], 'file')
  assert.equal(inFile('Exit App'), null)
  assert.equal(inFile('Exit Fast App'), null)
  assert.equal(inFile(' Exit'), 'bad-key: Exit')
  assert.equal(inFile('Exit '), 'bad-key:Exit ')
  assert.equal(inFile('Exit  App'), 'bad-key:Exit  App')
  assert.equal(inFile('Exit\tApp'), 'bad-key:Exit\tApp')
  assert.equal(inFile('Exit=App'), 'bad-key:Exit=App')
  assert.equal(inFile(''), 'bad-key:')
  assert.throws(
    () => checkedSessionSettings([{ section: 'S', key: 'Exit App', value: '' }]),
    /bad-key:Exit App/
  )
  assert.deepEqual(checkedSessionSettings([{ section: 'S', key: 'Exit App', value: '' }], 'file'), [
    { section: 'S', key: 'Exit App', value: '' }
  ])
  assert.equal(
    sessionSettingsProblem([
      { section: 'GFX.Settings', key: 'MSAA', value: '1' },
      { section: 'GFX.settings', key: 'msaa', value: '2' }
    ]),
    'duplicate-key:msaa'
  )
  assert.equal(
    sessionSettingsProblem([
      { section: 'S', key: 'a', value: '1' },
      { section: 'T', key: 'a', value: '1' },
      { section: 'S', key: 'a', value: '2' }
    ]),
    'duplicate-key:a'
  )
})

test('checked settings pass through, or throw naming the problem', () => {
  assert.deepEqual(checkedSessionSettings(undefined), [])
  const list = [{ section: '', key: 'a', value: '1' }]
  assert.equal(checkedSessionSettings(list), list)
  assert.throws(
    () =>
      checkedSessionSettings([
        { section: '', key: 'a', value: '1' },
        { section: '', key: 'a', value: '2' }
      ]),
    /duplicate-key:a/
  )
})

test("RetroArch appends a session's settings after what every launch needs", () => {
  const session = [
    { section: '', key: 'video_shader_enable', value: 'true' },
    { section: '', key: 'aspect_ratio_index', value: '0' }
  ]
  const [file] =
    retroarch.launchFiles?.({ system: 'snes', session, launcherDir: '/galleon/launch' }) ?? []
  assert.equal(
    file.content,
    'quit_on_close_content = "2"\nconfig_save_on_exit = "false"\n' +
      'log_dir = "/galleon/launch"\nlog_to_file = "true"\nlog_to_file_timestamp = "false"\n' +
      'log_verbosity = "true"\n' +
      'video_shader_enable = "true"\naspect_ratio_index = "0"\n'
  )
  // The settings live in the appended file, never on the command line.
  assert.deepEqual(
    retroarch.launch({ ...base, session }),
    retroarch.launch({ ...base, session: [] })
  )
})

test('RetroArch refuses a section, and keys every launch sets', () => {
  const files = (session: SessionSetting[]) => () =>
    retroarch.launchFiles?.({ system: 'snes', session, launcherDir: '/galleon/launch' })
  assert.throws(files([{ section: 'Video', key: 'a', value: '1' }]), /not for RetroArch: a/)
  for (const key of ['quit_on_close_content', 'config_save_on_exit', 'log_dir', 'log_to_file']) {
    assert.throws(files([{ section: '', key, value: '0' }]), /not for RetroArch/)
  }
  assert.throws(files([{ section: '', key: 'a', value: 'x"y' }]), /bad-character:a/)
})

test("Dolphin takes a session's settings as -C values before the game", () => {
  const argv = dolphin.launch({
    ...base,
    system: 'gc',
    session: [
      { section: 'GFX.Settings', key: 'InternalResolution', value: '2' },
      { section: 'Dolphin.Core', key: 'CPUThread', value: 'True' }
    ]
  })
  assert.deepEqual(argv, [
    '/usr/bin/emu',
    '-b',
    '-C',
    'Dolphin.Display.Fullscreen=True',
    '-C',
    'GFX.Settings.InternalResolution=2',
    '-C',
    'Dolphin.Core.CPUThread=True',
    '-e',
    '/roms/game.bin'
  ])
})

test('Dolphin refuses a section without its system, and the fullscreen every launch sets', () => {
  const launch = (session: SessionSetting[]) => () => dolphin.launch({ ...base, session })
  assert.throws(launch([{ section: 'Core', key: 'a', value: '1' }]), /not for Dolphin: Core.a/)
  assert.throws(launch([{ section: '', key: 'a', value: '1' }]), /not for Dolphin/)
  assert.throws(launch([{ section: 'A.B.C', key: 'a', value: '1' }]), /not for Dolphin/)
  assert.throws(
    launch([{ section: 'Dolphin.Display', key: 'Fullscreen', value: 'False' }]),
    /not for Dolphin: Dolphin.Display.Fullscreen/
  )
  assert.throws(
    launch([{ section: 'Dolphin.display', key: 'fullscreen', value: 'False' }]),
    /not for Dolphin/
  )
  // Dolphin would read only `a`.
  assert.throws(launch([{ section: 'GFX.Settings', key: 'k', value: 'a=b' }]), /not for Dolphin/)
})

test("Flycast takes a session's settings as -config values before the game", () => {
  const argv = flycast.launch({
    ...base,
    system: 'dreamcast',
    session: [
      { section: 'config', key: 'rend.Resolution', value: '960' },
      { section: 'audio', key: 'backend', value: 'auto' }
    ]
  })
  assert.deepEqual(argv, [
    '/usr/bin/emu',
    '-config',
    'config:rend.Resolution=960',
    '-config',
    'audio:backend=auto',
    '-config',
    'config:Dreamcast.MappingsPath=/galleon/launch/mappings',
    '/roms/game.bin'
  ])
})

test("Flycast refuses the window section, which it writes back into the player's file", () => {
  const launch = (session: SessionSetting[]) => () => flycast.launch({ ...base, session })
  assert.throws(launch([{ section: 'window', key: 'fullscreen', value: 'yes' }]), /not for Flycast/)
  assert.throws(launch([{ section: '', key: 'a', value: '1' }]), /not for Flycast/)
  assert.throws(launch([{ section: 'Window', key: 'fullscreen', value: 'yes' }]), /not for Flycast/)
  // A comma would start a `window` setting of its own; a quote drops what came before.
  assert.throws(
    launch([{ section: 'config', key: 'rend.Resolution', value: '960,window:fullscreen=yes' }]),
    /not for Flycast/
  )
  assert.throws(launch([{ section: 'config', key: 'a', value: "it's" }]), /not for Flycast/)
})

/** A setting no emulator would mistake for one of its own. */
const PROBE: SessionSetting[] = [{ section: 'Probe.Section', key: 'probe', value: 'on' }]

/** What a launch of `system` produces, as text, with `session` given. */
function rendered(
  descriptor: (typeof EMULATORS)[number],
  system: string,
  session: SessionSetting[]
): string {
  const ctx = { ...base, system, session }
  const files =
    descriptor.launchFiles?.({ system, session: ctx.session, launcherDir: '/galleon/launch' }) ?? []
  return JSON.stringify([descriptor.launch(ctx), files])
}

test('every session setting a descriptor declares is valid, and passed on', () => {
  for (const descriptor of EMULATORS) {
    for (const system of descriptor.systems) {
      const variants = descriptor.variants?.(system).map((v) => v.id) ?? []
      for (const variant of [undefined, ...variants]) {
        const settings = descriptor.sessionSettings?.({ system, variant })
        if (settings === undefined) continue
        const inFile = Boolean(descriptor.sessionIni?.({ system, variant }))
        assert.equal(
          sessionSettingsProblem(settings, inFile ? 'file' : 'line'),
          null,
          `${descriptor.id} ${system}`
        )
        // A launch with a session ini is given its settings there, by the launcher.
        if (settings.length === 0 || inFile) continue
        const ctx = { ...base, system, variant }
        const without = JSON.stringify([
          descriptor.launch({ ...ctx, session: [] }),
          descriptor.launchFiles?.({ system, variant, session: [], launcherDir: '/galleon/launch' })
        ])
        const withThem = JSON.stringify([
          descriptor.launch({ ...ctx, session: settings }),
          descriptor.launchFiles?.({
            system,
            variant,
            session: settings,
            launcherDir: '/galleon/launch'
          })
        ])
        assert.notEqual(withThem, without, `${descriptor.id} ${system} drops its settings`)
      }
    }
  }
})

test('only the emulators that can pass settings on, or journal them, take them for a session', () => {
  const passing: string[] = []
  const inIni: string[] = []
  for (const descriptor of EMULATORS) {
    const system = descriptor.systems[0]
    // RetroArch's config has no sections, under EmuDeck's launcher too.
    const probe = ['retroarch', 'emudeck'].includes(descriptor.id)
      ? [{ section: '', key: 'probe', value: 'on' }]
      : PROBE
    if (descriptor.sessionIni?.({ system })) {
      // Theirs go into their own file, journalled, and never the command line.
      assert.equal(rendered(descriptor, system, PROBE), rendered(descriptor, system, []))
      inIni.push(descriptor.id)
    } else if (rendered(descriptor, system, probe) !== rendered(descriptor, system, []))
      passing.push(descriptor.id)
    else assert.equal(descriptor.sessionSettings, undefined, descriptor.id)
  }
  assert.deepEqual(passing.sort(), ['dolphin', 'emudeck', 'flycast', 'retroarch'])
  assert.deepEqual(inIni.sort(), ['armsx2', 'duckstation', 'eden', 'ppsspp', 'retrodeck'])
})

test('a session ini lies under its base, never climbing out of it', () => {
  for (const descriptor of EMULATORS) {
    for (const system of descriptor.systems) {
      const variants = descriptor.variants?.(system).map((v) => v.id) ?? []
      for (const variant of [undefined, ...variants]) {
        const ini = descriptor.sessionIni?.({ system, variant })
        if (!ini) continue
        const where = `${descriptor.id} ${system} ${variant ?? ''}`
        // Below the home folder only inside a flatpak's own folder.
        assert.ok(
          ini.base === 'config' ||
            ini.base === 'data' ||
            ini.base === 'localShare' ||
            (ini.base === 'home' && ini.path.startsWith('.var/app/')),
          where
        )
        assert.ok(ini.path !== '' && !ini.path.startsWith('/'), where)
        assert.ok(!ini.path.split('/').includes('..'), where)
      }
    }
  }
})
