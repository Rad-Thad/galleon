import assert from 'node:assert/strict'
import { test } from 'node:test'
import { editSetting, readSetting, removeSetting } from './settingsedit.ts'
import type { SettingsEdit } from './types.ts'

const SLOT: SettingsEdit = {
  file: 'Dolphin.ini',
  section: 'Core',
  key: 'SlotA',
  value: '8',
  whenAbsent: 'leave',
  folder: undefined
}

test('changes only the value of the key, in its own section', () => {
  const text = '[General]\nSlotA = 1\n[Core]\nCPUThread = True\nSlotA = 1\n[DSP]\nSlotA = 1\n'
  assert.equal(
    editSetting(text, SLOT),
    '[General]\nSlotA = 1\n[Core]\nCPUThread = True\nSlotA = 8\n[DSP]\nSlotA = 1\n'
  )
})

test('a key already set is nothing to write', () => {
  assert.equal(editSetting('[Core]\nSlotA = 8\n', SLOT), null)
  assert.equal(editSetting('[core]\nslota=8', SLOT), null)
})

test('keeps the spacing, case and line ends the file has', () => {
  assert.equal(
    editSetting('[core]\r\nslota=1\r\nX = 2\r\n', SLOT),
    '[core]\r\nslota=8\r\nX = 2\r\n'
  )
  assert.equal(editSetting('[Core]\nSlotA =\n', SLOT), '[Core]\nSlotA = 8\n')
})

test('only the first matching key is changed, the one an INI reader takes', () => {
  assert.equal(
    editSetting('[Core]\nSlotA = 1\nSlotA = 2\n', SLOT),
    '[Core]\nSlotA = 8\nSlotA = 2\n'
  )
})

test('a missing key is left missing when the default is already the value', () => {
  assert.equal(editSetting('[Core]\nCPUThread = True\n', SLOT), null)
  assert.equal(editSetting('', SLOT), null)
})

test('a missing key is added after its section’s last setting when asked for', () => {
  const add = { ...SLOT, whenAbsent: 'add' } as const
  assert.equal(
    editSetting('[Core]\nCPUThread = True\n\n[DSP]\nVolume = 0\n', add),
    '[Core]\nCPUThread = True\nSlotA = 8\n\n[DSP]\nVolume = 0\n'
  )
  assert.equal(editSetting('[Core]\r\nA = 1\r\n', add), '[Core]\r\nA = 1\r\nSlotA = 8\r\n')
})

test('a missing section is added at the end when asked for', () => {
  const add = { ...SLOT, whenAbsent: 'add' } as const
  assert.equal(editSetting('[DSP]\nVolume = 0', add), '[DSP]\nVolume = 0\n[Core]\nSlotA = 8\n')
  assert.equal(editSetting('', add), '[Core]\nSlotA = 8\n')
})

const INI =
  '[General]\nVolume = 5\n\n[Graphics]\r\nvsync = True\r\n VSync = False\r\n[Other]\nVSync = 1\n'

test('reads the first matching key of its section, without regard to case', () => {
  assert.equal(readSetting(INI, 'graphics', 'VSYNC'), 'True')
  assert.equal(readSetting(INI, 'General', 'Volume'), '5')
  assert.equal(readSetting(INI, 'Other', 'VSync'), '1')
})

test('a key or section that is not there reads as null', () => {
  assert.equal(readSetting(INI, 'General', 'VSync'), null)
  assert.equal(readSetting(INI, 'Audio', 'Volume'), null)
  assert.equal(readSetting('', 'General', 'Volume'), null)
})

test('removing a key takes only its line, and the section stays', () => {
  assert.equal(
    removeSetting(INI, 'Graphics', 'vsync'),
    '[General]\nVolume = 5\n\n[Graphics]\r\n VSync = False\r\n[Other]\nVSync = 1\n'
  )
  assert.equal(removeSetting('[General]\nVolume = 5\n', 'General', 'Volume'), '[General]\n')
})

test('removing a key that is not there changes nothing', () => {
  assert.equal(removeSetting(INI, 'General', 'VSync'), null)
  assert.equal(removeSetting(INI, 'Audio', 'Volume'), null)
})

test('a value read back after an edit is the value set', () => {
  const edited = editSetting(INI, {
    file: 'x.ini',
    section: 'Audio',
    key: 'Volume',
    value: '9',
    whenAbsent: 'add',
    folder: undefined
  })
  assert.ok(edited)
  assert.equal(readSetting(edited, 'Audio', 'Volume'), '9')
  assert.equal(removeSetting(edited, 'Audio', 'Volume'), `${INI}[Audio]\r\n`)
})

test("RetroArch's file: no section, values in quotes kept as RetroArch writes them", () => {
  const cfg =
    'config_save_on_exit = "true"\ninput_quit_gamepad_combo = "4"\nvideo_driver = vulkan\n'
  const edit = (key: string, value: string): SettingsEdit => ({
    file: 'retroarch/retroarch.cfg',
    section: '',
    key,
    value,
    whenAbsent: 'add',
    folder: undefined
  })
  assert.equal(readSetting(cfg, '', 'input_quit_gamepad_combo'), '4')
  assert.equal(
    editSetting(cfg, edit('input_quit_gamepad_combo', '0')),
    'config_save_on_exit = "true"\ninput_quit_gamepad_combo = "0"\nvideo_driver = vulkan\n'
  )
  assert.equal(editSetting(cfg, edit('input_quit_gamepad_combo', '4')), null)
  // A value without quotes stays without.
  assert.equal(
    editSetting(cfg, edit('video_driver', 'gl')),
    'config_save_on_exit = "true"\ninput_quit_gamepad_combo = "4"\nvideo_driver = gl\n'
  )
  // A missing key goes after the last setting, quoted.
  assert.equal(
    editSetting(cfg, edit('input_menu_toggle_gamepad_combo', '2')),
    'config_save_on_exit = "true"\ninput_quit_gamepad_combo = "4"\nvideo_driver = vulkan\ninput_menu_toggle_gamepad_combo = "2"\n'
  )
  assert.equal(
    removeSetting(cfg, '', 'input_quit_gamepad_combo'),
    'config_save_on_exit = "true"\nvideo_driver = vulkan\n'
  )
})

test('the empty section is the lines before the first header, never a named section', () => {
  const ini = 'Top = 1\n\n[Core]\nKey = 2\n'
  assert.equal(readSetting(ini, '', 'Key'), null)
  assert.equal(readSetting(ini, '', 'Top'), '1')
  assert.equal(readSetting(ini, 'Core', 'Top'), null)
  assert.equal(
    editSetting(ini, { ...SLOT, section: '', key: 'Key', value: '3', whenAbsent: 'add' }),
    'Top = 1\nKey = "3"\n\n[Core]\nKey = 2\n'
  )
  // A file that starts with a header has its empty section at the top.
  assert.equal(
    editSetting('[Core]\nKey = 2\n', {
      ...SLOT,
      section: '',
      key: 'Top',
      value: '1',
      whenAbsent: 'add'
    }),
    'Top = "1"\n[Core]\nKey = 2\n'
  )
})
