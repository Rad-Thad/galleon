import { baseName, dirName, joinPath } from './savepaths.ts'
import type { SaveEnvironment } from './savepaths.ts'
import type { SessionSetting } from './types.ts'

/**
 * A session's libretro core options (ADR 0018): the `section` that marks a
 * session setting as one, and the options file a launch builds for them.
 *
 * RetroArch reads a core's options from one file it picks as the core loads,
 * never from its main config, so an appended config cannot set them. A launch
 * with core options gives RetroArch a file of Galleon's own instead: the one
 * RetroArch would have read for this game, with the session's options on top.
 * The player's files are only read.
 */
export const CORE_OPTION_SECTION = 'core-option'

/** The settings of the player's `retroarch.cfg` that decide which options file is read. */
export interface CoreOptionsConfig {
  /** `rgui_config_directory`, with RetroArch's fallbacks applied. */
  configDir: string
  /** `core_options_path`, else the file beside `retroarch.cfg`. */
  globalFile: string
  gameSpecific: boolean
  global: boolean
}

/** The keys of a config file, last value winning, as RetroArch's config reader keeps them. */
export function configValues(text: string): Map<string, string> {
  const values = new Map<string, string>()
  for (const line of text.split('\n')) {
    const match = /^\s*([^\s=#]+)\s*=\s*"?([^"\r\n]*)"?\s*$/.exec(line)
    if (match) values.set(match[1], match[2].trim())
  }
  return values
}

/**
 * What the player's `retroarch.cfg`, at `configPath`, says about core
 * options, as `config_load_file` in RetroArch's `configuration.c` reads it.
 *
 * Without `rgui_config_directory` RetroArch uses its own default, the
 * `config` folder beside its config; set to `default` or nothing, the folder
 * of the config itself (`fill_pathname_application_special`).
 */
export function readCoreOptionsConfig(
  text: string,
  configPath: string,
  home: string
): CoreOptionsConfig {
  const values = configValues(text)
  const base = dirName(configPath)
  const path = (value: string): string =>
    value.startsWith('~') ? joinPath(home, value.slice(1)) : value
  const menuConfig = values.get('rgui_config_directory')
  const configDir =
    menuConfig === undefined
      ? joinPath(base, 'config')
      : menuConfig === '' || menuConfig === 'default'
        ? base
        : path(menuConfig)
  const globalFile = values.get('core_options_path') || ''
  const flag = (key: string, fallback: boolean): boolean => {
    const value = values.get(key)
    return value === undefined ? fallback : ['true', '1'].includes(value.toLowerCase())
  }
  return {
    configDir,
    globalFile: globalFile ? path(globalFile) : joinPath(base, 'retroarch-core-options.cfg'),
    gameSpecific: flag('game_specific_options', true),
    global: flag('global_core_options', false)
  }
}

/**
 * The options file RetroArch would read for this game in the core named
 * `library` (its `library_name`), in the order `runloop_init_core_options_path`
 * in its `runloop.c` tries them: the game's, its folder's, the core's, then
 * the global file. A per-core file not yet written is seeded from the global
 * one, so that is what it would read.
 */
export function playerOptionsFile(
  env: Pick<SaveEnvironment, 'exists'>,
  config: CoreOptionsConfig,
  library: string,
  romPath: string
): string {
  const inCore = (name: string): string => joinPath(config.configDir, library, `${name}.opt`)
  const candidates: string[] = []
  if (config.gameSpecific) {
    candidates.push(inCore(baseName(romPath).replace(/\.[^.]*$/, '')))
    candidates.push(inCore(baseName(dirName(romPath))))
  }
  if (!config.global) candidates.push(inCore(library))
  return candidates.find((candidate) => env.exists(candidate)) ?? config.globalFile
}

/**
 * The options file for a session: the player's `text` (null when they have
 * none), every line naming one of the session's options dropped, and the
 * session's options after it. Dropped rather than edited in place, so which
 * of two lines for one key RetroArch keeps never matters.
 */
export function sessionOptionsFile(
  text: string | null,
  options: readonly SessionSetting[]
): string {
  const keys = new Set(options.map((option) => option.key))
  const kept = (text ?? '')
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => {
      const match = /^\s*([^\s=#]+)\s*=/.exec(line)
      return line.trim() !== '' && !(match && keys.has(match[1]))
    })
  return [...kept, ...options.map(({ key, value }) => `${key} = "${value}"`)]
    .map((line) => `${line}\n`)
    .join('')
}
