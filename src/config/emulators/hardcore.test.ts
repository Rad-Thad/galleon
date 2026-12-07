import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  HARDCORE_REFUSED_OPTIONS,
  HARDCORE_TABLE_SOURCE,
  hardcoreRefuses,
  refusedValue
} from './hardcore.ts'
import { coreLibraryName, hardcoreOn, readLibretroConfig } from './libretro.ts'
import { retroarch } from './retroarch/index.ts'

test('a single value is refused ignoring case, and nothing else', () => {
  assert.equal(refusedValue('pal', 'pal'), true)
  assert.equal(refusedValue('PAL', 'pal'), true)
  assert.equal(refusedValue('ntsc', 'pal'), false)
  assert.equal(refusedValue('pal60', 'pal'), false)
  assert.equal(refusedValue('pa', 'pal'), false)
  assert.equal(refusedValue('', 'pal'), false)
})

test('a list refuses each of its values ignoring case, and only those', () => {
  assert.equal(refusedValue('PAL', ',PAL,Dendy'), true)
  assert.equal(refusedValue('dendy', ',PAL,Dendy'), true)
  assert.equal(refusedValue('NTSC', ',PAL,Dendy'), false)
  assert.equal(refusedValue('Japan PAL', ',Europe,Japan PAL'), true)
  assert.equal(refusedValue('Japan', ',Europe,Japan PAL'), false)
  assert.equal(refusedValue('action replay (pro)', ',action replay (pro),game genie'), true)
})

test('a leading ! refuses everything the rest does not describe', () => {
  assert.equal(refusedValue('autostart', '!autostart'), false)
  assert.equal(refusedValue('AutoStart', '!autostart'), false)
  assert.equal(refusedValue('cold', '!autostart'), true)
  assert.equal(refusedValue('Disabled', '!,Disabled,0 - Disabled'), false)
  assert.equal(refusedValue('0 - disabled', '!,Disabled,0 - Disabled'), false)
  assert.equal(refusedValue('1 - Infinite lives', '!,Disabled,0 - Disabled'), true)
})

test('a leading < refuses a number below it, read from the start of the value', () => {
  assert.equal(refusedValue('54', '<55'), true)
  assert.equal(refusedValue('55', '<55'), false)
  assert.equal(refusedValue('100', '<55'), false)
  assert.equal(refusedValue('90%', '<100'), true)
  assert.equal(refusedValue('100%(native)', '<100'), false)
  assert.equal(refusedValue('-5', '<100'), true)
  // A value with no number reads as zero, as rcheevos reads it.
  assert.equal(refusedValue('native', '<100'), true)
})

test('? stands for one character and * for one or more', () => {
  assert.equal(refusedValue('50%', '??%'), true)
  assert.equal(refusedValue('5%', '??%'), false)
  assert.equal(refusedValue('100%', '??%'), false)
  assert.equal(refusedValue('uni-bios-4.0', 'uni-bios*'), true)
  assert.equal(refusedValue('UNI-BIOS 3.3', 'uni-bios*'), true)
  assert.equal(refusedValue('uni-bios', 'uni-bios*'), false)
  assert.equal(refusedValue('neogeo', 'uni-bios*'), false)
  assert.equal(refusedValue('Universe BIOS ver. 4.0', 'Universe BIOS*'), true)
})

test('a core option is refused by the core its file is named for', () => {
  assert.equal(hardcoreRefuses('pcsx_rearmed', 'pcsx_rearmed_psxclock', '50'), true)
  assert.equal(hardcoreRefuses('pcsx_rearmed', 'pcsx_rearmed_psxclock', '57'), false)
  assert.equal(hardcoreRefuses('pcsx_rearmed', 'pcsx_rearmed_region', 'PAL'), true)
  assert.equal(hardcoreRefuses('pcsx_rearmed', 'pcsx_rearmed_region', 'auto'), false)
  assert.equal(hardcoreRefuses('swanstation', 'swanstation_CPU_Overclock', '50'), true)
  assert.equal(hardcoreRefuses('mednafen_psx_hw', 'beetle_psx_hw_cpu_freq_scale', '90%'), true)
  assert.equal(hardcoreRefuses('ppsspp', 'ppsspp_cheats', 'enabled'), true)
  assert.equal(hardcoreRefuses('dolphin', 'dolphin_cheats_enabled', 'enabled'), true)
  assert.equal(hardcoreRefuses('flycast', 'reicast_sh4clock', '100'), true)
  assert.equal(hardcoreRefuses('flycast', 'reicast_sh4clock', '200'), false)
  // An option another core refuses is not this core's to refuse.
  assert.equal(hardcoreRefuses('swanstation', 'pcsx_rearmed_psxclock', '50'), false)
  // A core with no entry, or no core at all, has nothing refused.
  assert.equal(hardcoreRefuses('mgba', 'mgba_skip_bios', 'ON'), false)
  assert.equal(hardcoreRefuses('no_such_core', 'pcsx_rearmed_psxclock', '50'), false)
  assert.equal(hardcoreRefuses(null, 'pcsx_rearmed_psxclock', '50'), false)
})

test('a key ending in * covers every option that starts with it, and keys keep their case', () => {
  assert.equal(hardcoreRefuses('snes9x', 'snes9x_layer_1', 'disabled'), true)
  assert.equal(hardcoreRefuses('snes9x', 'snes9x_layer_5', 'Disabled'), true)
  assert.equal(hardcoreRefuses('snes9x', 'snes9x_layer_1', 'enabled'), false)
  assert.equal(hardcoreRefuses('snes9x', 'snes9x_gfx_clip', 'disabled'), true)
  assert.equal(hardcoreRefuses('snes9x', 'snes9x_layer', 'disabled'), false)
  assert.equal(hardcoreRefuses('swanstation', 'swanstation_cpu_overclock', '50'), false)
  assert.equal(hardcoreRefuses('fbneo', 'fbneo-cheat-lives', '1 - Infinite'), true)
  assert.equal(hardcoreRefuses('fbneo', 'fbneo-cheat-lives', 'Disabled'), false)
})

test('every rule is one the matcher can read, and the table names its source', () => {
  for (const [library, rules] of Object.entries(HARDCORE_REFUSED_OPTIONS)) {
    assert.ok(rules.length > 0, library)
    for (const { key, refused } of rules) {
      assert.match(key, /^[A-Za-z0-9_.-]+\*?$/, `${library}: ${key}`)
      assert.ok(refused.length > 0, `${library}: ${key}`)
      if (refused.startsWith('<')) assert.match(refused, /^<\d+$/, `${library}: ${key}`)
    }
  }
  assert.match(HARDCORE_TABLE_SOURCE.commit, /^[0-9a-f]{40}$/)
})

test('every core RetroArch offers for a system that hardcore names is named alike', () => {
  // A core whose library name drifted from the table's would have nothing
  // refused; the cores RetroArch offers are checked by name here.
  const offered = new Set(retroarch.systems.flatMap((system) => retroarch.variants?.(system) ?? []))
  const named = [...offered].map((core) => coreLibraryName(core.id))
  assert.ok(named.every((name) => name !== null))
  for (const library of [
    'Snes9x',
    'SwanStation',
    'PCSX-ReARMed',
    'Beetle PSX HW',
    'PPSSPP',
    'dolphin-emu',
    'Flycast'
  ]) {
    assert.ok(named.includes(library), library)
    assert.ok(library in HARDCORE_REFUSED_OPTIONS, library)
  }
})

function config(text: string | null): ReturnType<typeof readLibretroConfig> {
  return readLibretroConfig({ text: () => text } as never, ['/cfg/retroarch.cfg'], '/home/p')
}

test('hardcore is on only with achievements on and hardcore not turned off', () => {
  assert.equal(hardcoreOn(config(null)), false)
  assert.equal(hardcoreOn(config('cheevos_enable = "false"\n')), false)
  // RetroArch asks for hardcore unless the player said otherwise.
  assert.equal(hardcoreOn(config('cheevos_enable = "true"\n')), true)
  assert.equal(
    hardcoreOn(config('cheevos_enable = "true"\ncheevos_hardcore_mode_enable = "true"\n')),
    true
  )
  assert.equal(
    hardcoreOn(config('cheevos_enable = "true"\ncheevos_hardcore_mode_enable = "false"\n')),
    false
  )
  assert.equal(
    hardcoreOn(config('cheevos_enable = "false"\ncheevos_hardcore_mode_enable = "true"\n')),
    false
  )
})
