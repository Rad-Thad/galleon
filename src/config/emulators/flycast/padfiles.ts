/**
 * The mapping folder a Flycast session reads its pads' layouts from (ADR
 * 0019, points 3 to 6): one file per pad Galleon knows, each with the menu
 * off Select and Flycast's own exit off the pad.
 */

import { joinPath, type SaveEnvironment } from '../savepaths.ts'
import type { LaunchFile } from '../types.ts'
import { flycastMappingFileName, flycastMappingName, flycastSessionMapping } from './mapping.ts'
import {
  flycastSessionDefaultMapping,
  parseSdlControllerConfig,
  SDL_DATABASE_MAPPINGS,
  sdlMappingForPad,
  sdlSticks,
  type SdlPadIds
} from './sdl.ts'

/** The folder in the launch folder that holds the session's mappings. */
export const FLYCAST_SESSION_MAPPINGS = 'mappings'

/**
 * The session's mapping folder as `-config config:Dreamcast.MappingsPath=`,
 * which Flycast searches for a pad's mapping before its own `mappings/` and
 * saves a changed mapping into (ADR 0019, point 3). A path Flycast would read
 * as more than one folder (a `;`, or a leading `"`), or that would end a
 * `-config` setting (a `,`) or open a quote (a `'`), is left out, and
 * Flycast's own mappings apply for the session, as for a pad Galleon has no
 * file for. Flycast's own launch and EmuDeck's `flycast.sh` both pass it.
 */
export function flycastMappingsArgs(launcherDir: string): string[] {
  const folder = joinPath(launcherDir, FLYCAST_SESSION_MAPPINGS)
  if (/[,';]/.test(folder) || folder.startsWith('"')) return []
  return ['-config', `config:Dreamcast.MappingsPath=${folder}`]
}

/** What a session's mapping files are built from. */
export interface FlycastPadSources {
  /**
   * Flycast's config folder for the install (`flycast` under its XDG config
   * root), whose `mappings/` holds the player's own files, and the reader for
   * it. Absent when the player's install is not read.
   */
  player?: { configDir: string; env: SaveEnvironment }
  /** Names of pads Flycast opened in earlier sessions. */
  padNames: readonly string[]
  /** `SDL_GAMECONTROLLERCONFIG`, when Galleon's environment has it. */
  sdlControllerConfig?: string
  /** The input devices' vendor and product, by device name. See `LaunchFilesContext.padIds`. */
  padIds?: ReadonlyMap<string, SdlPadIds>
}

/**
 * The player's own mapping files, by file name, and the pads they name. A
 * pad's file is the one Flycast would load for it, found by its file name
 * alone (`GamepadDevice::find_mapping`), so a pad an earlier session named
 * takes the file of its name, whatever pad its `mapping_name` says it was
 * saved for. A pad is learned from a file only when the file says it was
 * saved for that pad and carries the name Flycast gives that pad's plain
 * file: per-game, per-instance and arcade files carry the same pad name in a
 * longer file name, and Flycast looks for them before the session's (ADR
 * 0019, Consequences).
 */
function playerMappings(player: FlycastPadSources['player']): {
  files: Map<string, string>
  names: string[]
} {
  const files = new Map<string, string>()
  const names: string[] = []
  if (player === undefined) return { files, names }
  const folder = joinPath(player.configDir, 'mappings')
  for (const file of player.env.files(folder)) {
    if (!file.startsWith('SDL_') || !file.endsWith('.cfg')) continue
    const text = player.env.text(joinPath(folder, file))
    if (text === null) continue
    files.set(file, text)
    const name = flycastMappingName(text)
    if (name !== null && flycastMappingFileName(name) === file) names.push(name)
  }
  return { files, names }
}

/**
 * One file per pad, in the session's mapping folder: the player's own
 * mapping for that pad through the session's copy, else Flycast's default
 * from the pad's SDL mapping, else none, which leaves Flycast its own default
 * for that pad. The pad's SDL mapping is Steam's for it when Steam hands one
 * over, else the entry SDL's own database has for it (ADR 0027), the same
 * one SDL inside Flycast falls back to. The sticks' numbers come from that
 * mapping either way; without them the menu is off the pad for the session.
 */
export function flycastSessionMappingFiles(sources: FlycastPadSources): LaunchFile[] {
  const own = playerMappings(sources.player)
  const sdl = parseSdlControllerConfig(sources.sdlControllerConfig ?? '')
  const names = [...new Set([...own.names, ...sources.padNames])]
  const files = new Map<string, LaunchFile>()
  for (const name of names) {
    const fileName = flycastMappingFileName(name)
    // Two names Flycast writes to one file name are one file to Flycast too.
    if (files.has(fileName)) continue
    const ids = sources.padIds?.get(name)
    const mapping =
      sdlMappingForPad(sdl, name, ids) ?? sdlMappingForPad(SDL_DATABASE_MAPPINGS, name, ids)
    const text = own.files.get(fileName)
    const content =
      (text === undefined
        ? null
        : flycastSessionMapping(text, mapping ? sdlSticks(mapping) : undefined)) ??
      (mapping ? flycastSessionDefaultMapping(mapping) : null)
    if (content !== null) {
      files.set(fileName, { name: fileName, content, folder: FLYCAST_SESSION_MAPPINGS })
    }
  }
  return [...files.values()]
}
