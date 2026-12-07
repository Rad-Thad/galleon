import type { SessionSetting } from './types.ts'

/**
 * Why a session's settings cannot be given to an emulator as they stand, or
 * null when they can.
 *
 * Each emulator reads a key once, so a key named twice, in any case, would
 * leave which value won to the emulator, and a session put back afterwards
 * would restore the wrong one. A key with a space in it never reads back as
 * that key. A value with spaces around it never reads back as the value
 * set, so a journalled key holding it would look changed by the player and
 * never be put back. Line breaks, and the quote RetroArch wraps a value in,
 * would end the line early and start another setting of their own.
 */
export function sessionSettingsProblem(settings: readonly SessionSetting[]): string | null {
  const seen = new Set<string>()
  for (const { section, key, value } of settings) {
    if (key === '' || /\s/.test(key)) return `bad-key:${key}`
    if (section !== section.trim()) return `bad-section:${section}`
    if (value !== value.trim()) return `untrimmed-value:${key}`
    for (const part of [section, key, value]) {
      if (/[\r\n"]/.test(part)) return `bad-character:${key}`
    }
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
  settings: readonly SessionSetting[] | undefined
): readonly SessionSetting[] {
  const list = settings ?? []
  const problem = sessionSettingsProblem(list)
  if (problem !== null) throw new Error(`session settings refused: ${problem}`)
  return list
}
