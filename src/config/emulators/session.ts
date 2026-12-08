import type { SessionSetting } from './types.ts'

/**
 * Where a session's settings are given: on a command line or in an appended
 * config (`line`), or overlaid on the emulator's own settings file (`file`).
 */
export type SessionTarget = 'line' | 'file'

/**
 * Why a session's settings cannot be given to an emulator as they stand, or
 * null when they can.
 *
 * Each emulator reads a key once, so a key named twice, in any case, would
 * leave which value won to the emulator, and a session put back afterwards
 * would restore the wrong one. On a command line or in RetroArch's config a
 * key ends at its first space, so a key with one never reads back as that
 * key there. A settings file overlaid for a session (`sessionIni`) reads a
 * key up to its `=`, so `file` settings may hold single spaces inside a key,
 * as PPSSPP's `Exit App` does. A value with spaces around it never reads
 * back as the value set, so a journalled key holding it would look changed
 * by the player and never be put back. Line breaks, and the quote RetroArch
 * wraps a value in, would end the line early and start another setting of
 * their own. In a file a section is only ever written between brackets, so
 * a quote there is a character like any other, as in RMG's section names,
 * and a bracket is what would end it early.
 */
export function sessionSettingsProblem(
  settings: readonly SessionSetting[],
  where: SessionTarget = 'line'
): string | null {
  const seen = new Set<string>()
  const spaced = where === 'file' ? /^\s|\s$|[^\S ]| {2}/ : /\s/
  for (const { section, key, value } of settings) {
    if (key === '' || spaced.test(key)) return `bad-key:${key}`
    if (section !== section.trim()) return `bad-section:${section}`
    if (value !== value.trim()) return `untrimmed-value:${key}`
    if ([section, key, value].some((part) => /[\r\n]/.test(part))) return `bad-character:${key}`
    const quotable = where === 'file' ? [key, value] : [section, key, value]
    if (quotable.some((part) => part.includes('"'))) return `bad-character:${key}`
    if (where === 'file' && /[[\]]/.test(section)) return `bad-section:${section}`
    // What separates a section from its key, and a key from its value, on a
    // command line (`Section.Key=Value`, `section:key=value`).
    if (/[=:]/.test(key)) return `bad-key:${key}`
    if (/[=:]/.test(section)) return `bad-section:${section}`
    // Case-blind, as Dolphin matches its sections and keys.
    const id = `${section}\u0000${key}`.toLowerCase()
    if (seen.has(id)) return `duplicate-key:${key}`
    seen.add(id)
  }
  return null
}

/**
 * `settings`, or an error naming why the emulator cannot be given them. A
 * descriptor's own table is checked by the registry's tests; this guards the
 * moment they become a command line or a file.
 */
export function checkedSessionSettings(
  settings: readonly SessionSetting[] | undefined,
  where: SessionTarget = 'line'
): readonly SessionSetting[] {
  const list = settings ?? []
  const problem = sessionSettingsProblem(list, where)
  if (problem !== null) throw new Error(`session settings refused: ${problem}`)
  return list
}
