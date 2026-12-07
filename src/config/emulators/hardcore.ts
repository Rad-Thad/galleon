import { coreLibraryName } from './libretro.ts'

/**
 * The libretro core options RetroAchievements' hardcore mode does not allow,
 * by the name a core reports as `library_name` (M7-11).
 *
 * A frontend in hardcore that loads a core with one of these set turns
 * hardcore off for the game, so a session must never set one while the player
 * has hardcore on. The table is rcheevos' own (`rc_disallowed_core_settings`
 * in `src/rc_libretro.c`, MIT, credited in THIRD_PARTY.md at the commit
 * `HARDCORE_TABLE_SOURCE` names), which RetroArch consults for the same
 * decision. Each `refused` is read by `refusedValue`.
 */
export const HARDCORE_REFUSED_OPTIONS: Readonly<
  Record<string, readonly { key: string; refused: string }[]>
> = {
  'Beetle PSX': [{ key: 'beetle_psx_cpu_freq_scale', refused: '<100' }],
  'Beetle PSX HW': [{ key: 'beetle_psx_hw_cpu_freq_scale', refused: '<100' }],
  'bsnes-mercury': [{ key: 'bsnes_region', refused: 'pal' }],
  cap32: [{ key: 'cap32_autorun', refused: 'disabled' }],
  'dolphin-emu': [{ key: 'dolphin_cheats_enabled', refused: 'enabled' }],
  'DOSBox-pure': [{ key: 'dosbox_pure_strict_mode', refused: 'false' }],
  DuckStation: [{ key: 'duckstation_CDROM.LoadImagePatches', refused: 'true' }],
  ecwolf: [{ key: 'ecwolf-invulnerability', refused: 'enabled' }],
  FCEUmm: [{ key: 'fceumm_region', refused: ',PAL,Dendy' }],
  'FinalBurn Neo': [
    { key: 'fbneo-allow-patched-romsets', refused: 'enabled' },
    { key: 'fbneo-cheat-*', refused: '!,Disabled,0 - Disabled' },
    // A two-character percentage: any speed under 100%.
    { key: 'fbneo-cpu-speed-adjust', refused: '??%' },
    { key: 'fbneo-dipswitch-*', refused: 'Universe BIOS*' },
    { key: 'fbneo-neogeo-mode', refused: 'UNIBIOS' }
  ],
  Flycast: [{ key: 'reicast_sh4clock', refused: '<200' }],
  'Genesis Plus GX': [
    { key: 'genesis_plus_gx_lock_on', refused: ',action replay (pro),game genie' },
    { key: 'genesis_plus_gx_region_detect', refused: 'pal' }
  ],
  'Genesis Plus GX Wide': [
    { key: 'genesis_plus_gx_wide_lock_on', refused: ',action replay (pro),game genie' },
    { key: 'genesis_plus_gx_wide_region_detect', refused: 'pal' }
  ],
  Mesen: [{ key: 'mesen_region', refused: ',PAL,Dendy' }],
  'Mesen-S': [{ key: 'mesen-s_region', refused: 'PAL' }],
  NeoCD: [{ key: 'neocd_bios', refused: 'uni-bios*' }],
  PPSSPP: [{ key: 'ppsspp_cheats', refused: 'enabled' }],
  'PCSX-ReARMed': [
    { key: 'pcsx_rearmed_psxclock', refused: '<55' },
    { key: 'pcsx_rearmed_region', refused: 'pal' }
  ],
  PicoDrive: [{ key: 'picodrive_region', refused: ',Europe,Japan PAL' }],
  QUASI88: [{ key: 'q88_cpu_clock', refused: ',1,2' }],
  'SMS Plus GX': [{ key: 'smsplus_region', refused: 'pal' }],
  Snes9x: [
    { key: 'snes9x_gfx_clip', refused: 'disabled' },
    { key: 'snes9x_gfx_transp', refused: 'disabled' },
    { key: 'snes9x_layer_*', refused: 'disabled' },
    { key: 'snes9x_region', refused: 'pal' }
  ],
  SwanStation: [{ key: 'swanstation_CPU_Overclock', refused: '<100' }],
  'VICE x64': [
    // Autostart decides how a game first loads, and how the menu's reset
    // restarts it.
    { key: 'vice_autostart', refused: 'disabled' },
    { key: 'vice_reset', refused: '!autostart' }
  ],
  'Virtual Jaguar': [{ key: 'virtualjaguar_pal', refused: 'enabled' }]
}

/** The rcheevos release and commit `HARDCORE_REFUSED_OPTIONS` is read from. */
export const HARDCORE_TABLE_SOURCE = {
  release: 'v11.6.0',
  commit: '3106e6d3d274b63c59976cb07dda94a292ab45ca'
} as const

/**
 * Whether `value` is one `refused` describes, in rcheevos' notation:
 * - `,a,b`: any of the listed values, ignoring case;
 * - `!rule`: anything the rest of the rule does not describe;
 * - `<n`: a number below `n`, read as the whole number the value starts with
 *   (a value with none reads as zero, so it is refused too);
 * - otherwise one value, ignoring case, where `?` stands for any one
 *   character and `*` for one or more.
 */
export function refusedValue(value: string, refused: string): boolean {
  if (refused.startsWith(',')) {
    const wanted = value.toLowerCase()
    return refused
      .slice(1)
      .split(',')
      .some((listed) => listed.toLowerCase() === wanted)
  }
  if (refused.startsWith('!')) return !refusedValue(value, refused.slice(1))
  if (refused.startsWith('<')) return leadingNumber(value) < leadingNumber(refused.slice(1))
  return wildcardEqual(value, refused)
}

/**
 * The whole number a value starts with, after any spaces and a sign, or zero;
 * how rcheevos reads both sides of a `<n` rule, so "90%" is 90.
 */
function leadingNumber(text: string): number {
  const match = /^\s*([+-]?\d+)/.exec(text)
  return match ? Number(match[1]) : 0
}

/**
 * `value` against a pattern, ignoring case. A `*` stands for the rest of the
 * value, and there has to be some: rcheevos compares character by character
 * and takes a `*` only where the value still has one to compare.
 */
function wildcardEqual(value: string, pattern: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const want = pattern[i]
    if (want === undefined) return false
    if (want === '?' || want.toLowerCase() === value[i].toLowerCase()) continue
    return want === '*'
  }
  return value.length === pattern.length
}

/**
 * Whether hardcore refuses this core option for the core RomMix names by its
 * file name (`systems.ts`). A core without an entry has nothing refused. The
 * key is compared as written, as cores name their options; a key ending in
 * `*` covers every option that starts with what comes before it.
 */
export function hardcoreRefuses(core: string | null, key: string, value: string): boolean {
  const library = coreLibraryName(core)
  if (library === null) return false
  return (HARDCORE_REFUSED_OPTIONS[library] ?? []).some(
    (rule) =>
      (rule.key.endsWith('*') ? key.startsWith(rule.key.slice(0, -1)) : key === rule.key) &&
      refusedValue(value, rule.refused)
  )
}
