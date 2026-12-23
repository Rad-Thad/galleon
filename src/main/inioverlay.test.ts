import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { editSetting, readSetting } from '@config/emulators'
import { EDEN_CLEARED_SEQUENCE, edenHotkeyKey } from '@config/emulators/controls.ts'
import { eden } from '@config/emulators/eden/index.ts'
import { retrodeck } from '@config/emulators/retrodeck/index.ts'
import { EMUDECK_DOLPHIN_HOTKEYS, emudeck } from '@config/emulators/emudeck/index.ts'
import {
  applyOverlay,
  overlayJournal,
  overlayJournals,
  recoverOverlays,
  restoreOverlay,
  sessionIniPath
} from './inioverlay.ts'

/**
 * An overlay over an emulator's own ini file: set for a session, put back
 * after it or on the next start, and never over what the player changed.
 */

let root: string
let ini: string
let journal: string
let backups: string

const PLAYER =
  '[Graphics]\r\nInternalResolution = 2\r\nVSync = True\r\n\r\n[Audio]\r\nVolume = 80\r\n'

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'galleon-inioverlay-'))
  mkdirSync(join(root, 'emu'), { recursive: true })
  ini = join(root, 'emu', 'emu.ini')
  writeFileSync(ini, PLAYER)
  journal = overlayJournal('emu', join(root, 'saves'))
  backups = join(root, 'saves', 'settings', 'emu')
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const OVERLAY = [
  {
    path: '',
    keys: [
      { section: 'Graphics', key: 'InternalResolution', value: '3' },
      { section: 'Graphics', key: 'ShaderChain', value: 'crt.slang' }
    ]
  }
]

function overlay(): typeof OVERLAY {
  return OVERLAY.map((file) => ({ ...file, path: ini }))
}

const read = (): string => readFileSync(ini, 'utf8')

test('a session’s keys are set, then the player’s file comes back byte for byte', async () => {
  await applyOverlay(journal, overlay(), backups)
  assert.equal(
    read(),
    '[Graphics]\r\nInternalResolution = 3\r\nVSync = True\r\nShaderChain = crt.slang\r\n\r\n[Audio]\r\nVolume = 80\r\n'
  )
  assert.ok(existsSync(journal))
  // The file it replaced was kept first.
  assert.ok(readdirSync(backups, { recursive: true }).length > 0)

  assert.deepEqual(await restoreOverlay(journal, backups), { restored: 2, kept: 0 })
  assert.equal(read(), PLAYER)
  assert.equal(existsSync(journal), false)
})

test('a private profile stays private while the emulator runs and after recovery', async () => {
  chmodSync(ini, 0o600)
  await applyOverlay(journal, overlay(), backups)
  assert.match(read(), /InternalResolution = 3/)
  assert.equal(lstatSync(ini).mode & 0o777, 0o600)
  await recoverOverlays(overlayJournals(join(root, 'saves')), () => backups)
  assert.equal(read(), PLAYER)
  assert.equal(lstatSync(ini).mode & 0o777, 0o600)
})

test('a linked profile is neither replaced nor journalled', async () => {
  const target = join(root, 'managed.ini')
  writeFileSync(target, PLAYER)
  for (const link of [symlinkSync, linkSync]) {
    rmSync(ini)
    link(target, ini)
    const original = lstatSync(ini)
    await applyOverlay(journal, overlay(), backups)
    assert.equal(existsSync(journal), false)
    assert.equal(lstatSync(ini).ino, original.ino)
    assert.equal(readFileSync(target, 'utf8'), PLAYER)
  }
})

test('a link installed during play survives restoration, even if its value matches', async () => {
  await applyOverlay(journal, overlay(), backups)
  const target = join(root, 'other.ini')
  const other = read()
  writeFileSync(target, other)
  rmSync(ini)
  symlinkSync(target, ini)
  await restoreOverlay(journal, backups)
  assert.ok(lstatSync(ini).isSymbolicLink())
  assert.equal(readFileSync(target, 'utf8'), other)
})

test('a key the player changed during the session is theirs and stays', async () => {
  await applyOverlay(journal, overlay(), backups)
  // As the emulator's own menu would write it on exit.
  writeFileSync(ini, read().replace('InternalResolution = 3', 'InternalResolution = 5'))
  assert.deepEqual(await restoreOverlay(journal, backups), { restored: 1, kept: 1 })
  assert.equal(read(), PLAYER.replace('InternalResolution = 2', 'InternalResolution = 5'))
})

test('a session that never ended is put back by the next start', async () => {
  await applyOverlay(journal, overlay(), backups)
  // The crash: no restore. The next start finds the journal.
  const asked: string[] = []
  const backupsFor = (id: string): string => {
    asked.push(id)
    return backups
  }
  assert.equal(await recoverOverlays(overlayJournals(join(root, 'saves')), backupsFor), 1)
  // Each emulator's file is kept with that emulator's other settings copies.
  assert.deepEqual(asked, ['emu'])
  assert.equal(read(), PLAYER)
  assert.equal(existsSync(journal), false)
  // Nothing left to do on the start after.
  assert.equal(await recoverOverlays(overlayJournals(join(root, 'saves')), () => backups), 0)
})

test('a journal a session left is restored before the next overlay is set', async () => {
  await applyOverlay(journal, overlay(), backups)
  await applyOverlay(
    journal,
    [{ path: ini, keys: [{ section: 'Audio', key: 'Volume', value: '50' }] }],
    backups
  )
  // Only the new session's key differs from the player's file.
  assert.equal(read(), PLAYER.replace('Volume = 80', 'Volume = 50'))
  await restoreOverlay(journal, backups)
  assert.equal(read(), PLAYER)
})

test('a crash between the journal and the file leaves the player’s file as it was', async () => {
  mkdirSync(join(root, 'saves', 'settings-overlay'), { recursive: true })
  writeFileSync(
    journal,
    JSON.stringify({
      version: 1,
      files: [
        {
          path: ini,
          keys: [{ section: 'Graphics', key: 'InternalResolution', original: '2', set: '3' }]
        }
      ]
    })
  )
  assert.deepEqual(await restoreOverlay(journal, backups), { restored: 0, kept: 1 })
  assert.equal(read(), PLAYER)
  assert.equal(existsSync(journal), false)
})

test('a crash while the journal was written leaves nothing to undo', async () => {
  mkdirSync(join(root, 'saves', 'settings-overlay'), { recursive: true })
  writeFileSync(`${journal}.partial`, '{"version":1,"fil')
  assert.deepEqual(await restoreOverlay(journal, backups), { restored: 0, kept: 0 })
  assert.equal(existsSync(`${journal}.partial`), false)
  assert.equal(read(), PLAYER)
})

test('a damaged journal is dropped without touching the file', async () => {
  mkdirSync(join(root, 'saves', 'settings-overlay'), { recursive: true })
  writeFileSync(journal, 'not json')
  assert.deepEqual(await restoreOverlay(journal, backups), { restored: 0, kept: 0 })
  writeFileSync(journal, JSON.stringify({ version: 2, files: [] }))
  assert.deepEqual(await restoreOverlay(journal, backups), { restored: 0, kept: 0 })
  assert.equal(existsSync(journal), false)
  assert.equal(read(), PLAYER)
})

test('a settings file that is not there stays missing, and nothing is journalled', async () => {
  rmSync(ini)
  await applyOverlay(journal, overlay(), backups)
  assert.equal(existsSync(ini), false)
  assert.equal(existsSync(journal), false)
})

test('keys already holding their values are not journalled, and stay after the session', async () => {
  await applyOverlay(
    journal,
    [{ path: ini, keys: [{ section: 'Graphics', key: 'VSync', value: 'True' }] }],
    backups
  )
  assert.equal(existsSync(journal), false)
  assert.equal(read(), PLAYER)
})

test('a file removed during the session is not made again', async () => {
  await applyOverlay(journal, overlay(), backups)
  rmSync(ini)
  assert.deepEqual(await restoreOverlay(journal, backups), { restored: 0, kept: 0 })
  assert.equal(existsSync(ini), false)
  assert.equal(existsSync(journal), false)
})

test('a journal that cannot be restored is left for the next start', async () => {
  await applyOverlay(journal, overlay(), backups)
  // The file became a folder: it cannot be read as text.
  rmSync(ini)
  mkdirSync(ini)
  assert.equal(await recoverOverlays(overlayJournals(join(root, 'saves')), () => backups), 0)
  assert.ok(existsSync(journal))
})

/**
 * What Eden, at the tag `CONTROLS_READ_AT` names, writes for a hotkey as it
 * closes: its value, and whether that equals the default its place in the
 * list pairs it with, which for three of the four the session clears is
 * another hotkey's empty one
 * (`HotkeyRegistry::SaveHotkeys`, `QtConfig::SaveShortcutValues`).
 */
function edenCloses(text: string): string {
  const paired: Record<string, string> = {
    'Continue/Pause Emulation': '',
    'Exit Eden': '',
    'Restart Emulation': '',
    'Stop Emulation': 'L+Plus+Minus'
  }
  let out = text
  for (const [name, fallback] of Object.entries(paired)) {
    const key = edenHotkeyKey(name)
    const value = readSetting(out, 'UI', key) ?? fallback
    const edit = (k: string, v: string): void => {
      out =
        editSetting(out, {
          file: '',
          section: 'UI',
          key: k,
          value: v,
          whenAbsent: 'add',
          folder: undefined
        }) ?? out
    }
    edit(`${key}\\default`, String(value === fallback))
    edit(key, value)
  }
  return out.replaceAll(' = ', '=')
}

test("Eden's cleared hotkeys go in for the session and the player's come back after Eden closes", async () => {
  const exit = edenHotkeyKey('Exit Eden')
  const pause = edenHotkeyKey('Continue/Pause Emulation')
  // The player moved Exit Eden; Pause is still Eden's default, so absent.
  const player = `[UI]\n${exit}\\default=false\n${exit}=Home+Y\ntheme=default\n`
  writeFileSync(ini, player)
  const keys = eden.sessionSettings?.({ system: 'switch' }) ?? []
  await applyOverlay(journal, [{ path: ini, keys }], backups)
  for (const key of [exit, pause]) {
    assert.equal(readSetting(read(), 'UI', `${key}\\default`), 'false', key)
    assert.equal(readSetting(read(), 'UI', key), EDEN_CLEARED_SEQUENCE, key)
  }
  writeFileSync(ini, edenCloses(read()))
  // Exit Eden's `\default` already held `false`, so it was never journalled.
  assert.deepEqual(await restoreOverlay(journal, backups), {
    restored: keys.length - 1,
    kept: 0
  })
  assert.equal(readSetting(read(), 'UI', exit), 'Home+Y')
  assert.equal(readSetting(read(), 'UI', `${exit}\\default`), 'false')
  assert.equal(readSetting(read(), 'UI', pause), null)
  assert.equal(readSetting(read(), 'UI', `${pause}\\default`), null)
  assert.equal(readSetting(read(), 'UI', 'theme'), 'default')
})

test('an empty sequence would come back from Eden as its default, hiding the player’s binding', () => {
  const exit = edenHotkeyKey('Exit Eden')
  const closed = edenCloses(`[UI]\n${exit}\\default=false\n${exit}=\n`)
  assert.equal(readSetting(closed, 'UI', `${exit}\\default`), 'true')
})

test("RetroDECK's quit combo is off for the session, and back after RetroArch rewrites its file", async () => {
  const cfg = join(root, 'emu', 'retroarch.cfg')
  const player = 'config_save_on_exit = "true"\ninput_quit_gamepad_combo = "4"\n'
  writeFileSync(cfg, player)
  const keys = retrodeck.sessionSettings?.({ system: 'snes' }) ?? []
  await applyOverlay(journal, [{ path: cfg, keys }], backups)
  assert.equal(readFileSync(cfg, 'utf8'), player.replace('"4"', '"0"'))
  // RetroArch saves its whole config as it closes, in its own spelling.
  writeFileSync(cfg, `${readFileSync(cfg, 'utf8')}video_driver = "vulkan"\n`)
  assert.deepEqual(await restoreOverlay(journal, backups), { restored: 1, kept: 0 })
  assert.equal(readFileSync(cfg, 'utf8'), `${player}video_driver = "vulkan"\n`)
})

test("EmuDeck's Dolphin exit and stop are off for the session, and back after EmuDeck sets the pad", async () => {
  const hotkeys = join(root, 'emu', 'Hotkeys.ini')
  const player =
    '[Hotkeys]\nDevice = SDL/0/Steam Deck Controller\nGeneral/Stop = @(Back+`Button W`)\n' +
    'General/Exit = @(Back+Start)\n'
  writeFileSync(hotkeys, player)
  const keys = emudeck.sessionSettings?.({ system: 'gc' }) ?? []
  await applyOverlay(journal, [{ path: hotkeys, keys }], backups)
  const during = readFileSync(hotkeys, 'utf8')
  assert.equal(readSetting(during, 'Hotkeys', 'General/Exit'), '')
  assert.equal(readSetting(during, 'Hotkeys', 'General/Stop'), '')
  // EmuDeck's launch names the pad it found on the `Device` line, and only there.
  const repadded = during.replace('Steam Deck Controller', 'Xbox Controller')
  writeFileSync(hotkeys, repadded)
  assert.deepEqual(await restoreOverlay(journal, backups), { restored: 2, kept: 0 })
  assert.equal(
    readFileSync(hotkeys, 'utf8'),
    player.replace('Steam Deck Controller', 'Xbox Controller')
  )
})

test('a session ini below the home folder is found there, and one with no folder is none', () => {
  const emulator = { configDir: '/x/config', dataDir: null }
  assert.equal(
    sessionIniPath(EMUDECK_DOLPHIN_HOTKEYS, emulator, '/h'),
    '/h/.var/app/org.DolphinEmu.dolphin-emu/config/dolphin-emu/Hotkeys.ini'
  )
  assert.equal(sessionIniPath({ base: 'config', path: 'a.ini' }, emulator, '/h'), '/x/config/a.ini')
  assert.equal(sessionIniPath({ base: 'data', path: 'a.ini' }, emulator, '/h'), null)
  assert.equal(sessionIniPath({ base: 'library', path: 'a.ini' }, emulator, '/h'), null)
})

test('a key set empty that the emulator leaves out when it rewrites its file comes back', async () => {
  const hotkeys = join(root, 'emu', 'Hotkeys.ini')
  const player = '[Hotkeys]\nGeneral/Stop = @(Back+`Button W`)\nGeneral/Exit = @(Back+Start)\n'
  writeFileSync(hotkeys, player)
  const keys = emudeck.sessionSettings?.({ system: 'gc' }) ?? []
  await applyOverlay(journal, [{ path: hotkeys, keys }], backups)
  // Dolphin saves a hotkey that is not bound by leaving it out.
  writeFileSync(hotkeys, '[Hotkeys]\n')
  assert.deepEqual(await restoreOverlay(journal, backups), { restored: 2, kept: 0 })
  const after = readFileSync(hotkeys, 'utf8')
  assert.equal(readSetting(after, 'Hotkeys', 'General/Exit'), '@(Back+Start)')
  assert.equal(readSetting(after, 'Hotkeys', 'General/Stop'), '@(Back+`Button W`)')
})

test('a key set empty that the player bound during the session is theirs', async () => {
  const hotkeys = join(root, 'emu', 'settings.ini')
  writeFileSync(hotkeys, '[Hotkeys]\nPowerOff = SDL-0/Back & SDL-0/Start\n')
  const keys = emudeck.sessionSettings?.({ system: 'psx' }) ?? []
  await applyOverlay(journal, [{ path: hotkeys, keys }], backups)
  assert.equal(readSetting(readFileSync(hotkeys, 'utf8'), 'Hotkeys', 'PowerOff'), '')
  writeFileSync(hotkeys, '[Hotkeys]\nPowerOff = Keyboard/F12\n')
  assert.deepEqual(await restoreOverlay(journal, backups), { restored: 0, kept: 1 })
  assert.equal(readSetting(readFileSync(hotkeys, 'utf8'), 'Hotkeys', 'PowerOff'), 'Keyboard/F12')
})

test("EmuDeck's PPSSPP exit is off for the session, and back byte for byte after it", async () => {
  const controls = join(root, 'emu', 'controls.ini')
  // EmuDeck's file starts with a byte-order mark, and its keys hold spaces.
  const player =
    '﻿[ControlMapping]\nStart = 10-197\nSelect = 10-196\n' +
    'Pause = 10-196:10-107,1-111\nExit App = 10-196:10-197\nSpeedToggle = 10-196:10-4010\n'
  writeFileSync(controls, player)
  const keys = emudeck.sessionSettings?.({ system: 'psp' }) ?? []
  await applyOverlay(journal, [{ path: controls, keys }], backups)
  const during = readFileSync(controls, 'utf8')
  assert.equal(during, player.replace('Exit App = 10-196:10-197', 'Exit App = '))
  assert.equal(readSetting(during, 'ControlMapping', 'Exit App'), '')
  assert.equal(readSetting(during, 'ControlMapping', 'Pause'), '10-196:10-107,1-111')
  assert.deepEqual(await restoreOverlay(journal, backups), { restored: 1, kept: 0 })
  assert.equal(readFileSync(controls, 'utf8'), player)
})

test("EmuDeck's RMG shutdown is off in its pad's profile only, and back after RMG saves", async () => {
  const cfg = join(root, 'emu', 'mupen64plus.cfg')
  const shutdown = (name: string, data: string, type: string) =>
    `Hotkey_Shutdown_InputType = "${type}"\nHotkey_Shutdown_Name = "${name}"\n` +
    `Hotkey_Shutdown_Data = "${data}"\nHotkey_Shutdown_ExtraData = "${type}"\n`
  const steamdeck = `Rosalie's Mupen GUI - Input Plugin User Profile "steamdeck"`
  const player =
    `[Rosalie's Mupen GUI - Input Plugin Profile 0]\n${shutdown('', '', '')}UseProfile = "steamdeck"\n\n` +
    `[${steamdeck}]\nSensitivity = 100\n${shutdown('back;start', '4;6', '0;0')}\n` +
    `[Rosalie's Mupen GUI - Input Plugin User Profile "steamdeck2"]\n${shutdown('back;start', '4;6', '0;0')}`
  writeFileSync(cfg, player)
  const keys = emudeck.sessionSettings?.({ system: 'n64', variant: 'rmg' }) ?? []
  await applyOverlay(journal, [{ path: cfg, keys }], backups)
  const during = readFileSync(cfg, 'utf8')
  // Set empty in their quotes, and nowhere but the profile the first pad uses.
  assert.equal(during, player.replace(shutdown('back;start', '4;6', '0;0'), shutdown('', '', '')))
  assert.equal(readSetting(during, steamdeck, 'Hotkey_Shutdown_Name'), '')
  // mupen64plus saves its file as RMG closes, each value it read written back.
  writeFileSync(cfg, during)
  assert.deepEqual(await restoreOverlay(journal, backups), { restored: 4, kept: 0 })
  assert.equal(readFileSync(cfg, 'utf8'), player)
})

test("EmuDeck's ScummVM menu is off Start for the session, and the key gone again after", async () => {
  const scummvm = join(root, 'emu', 'scummvm.ini')
  // EmuDeck's file binds one key of its own under [keymapper], none of the global ones.
  const player =
    '[scummvm]\nfullscreen=true\nconfirm_exit=false\n\n[keymapper]\nkeymap_gui_INTRCT=JOY_RIGHT_STICK JOY_A\n'
  writeFileSync(scummvm, player)
  const keys = emudeck.sessionSettings?.({ system: 'scummvm' }) ?? []
  await applyOverlay(journal, [{ path: scummvm, keys }], backups)
  const during = readFileSync(scummvm, 'utf8')
  assert.equal(readSetting(during, 'keymapper', 'keymap_global_MENU'), 'C+F5')
  assert.equal(readSetting(during, 'keymapper', 'keymap_gui_INTRCT'), 'JOY_RIGHT_STICK JOY_A')
  // ScummVM writes its whole file back as it quits, with no spaces around `=`.
  writeFileSync(scummvm, during.replace(/ = /g, '='))
  assert.deepEqual(await restoreOverlay(journal, backups), { restored: 1, kept: 0 })
  assert.equal(readFileSync(scummvm, 'utf8'), player)
})
