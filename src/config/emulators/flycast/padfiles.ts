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
  sdlMappingForPad,
  sdlSticks
} from './sdl.ts'

/** The folder in the launch folder that holds the session's mappings. */
export const FLYCAST_SESSION_MAPPINGS = 'mappings'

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
}

/**
 * The player's own mapping files, by the pad each was saved for. Only a file
 * named as Flycast names a pad's plain file counts: per-game, per-instance
 * and arcade files carry the same pad name in a longer file name, and
 * Flycast looks for them before the session's (ADR 0019, Consequences).
 */
function playerMappings(player: FlycastPadSources['player']): Map<string, string> {
  const found = new Map<string, string>()
  if (player === undefined) return found
  const folder = joinPath(player.configDir, 'mappings')
  for (const file of player.env.files(folder)) {
    if (!file.startsWith('SDL_') || !file.endsWith('.cfg')) continue
    const text = player.env.text(joinPath(folder, file))
    const name = text === null ? null : flycastMappingName(text)
    if (text !== null && name !== null && flycastMappingFileName(name) === file) {
      found.set(name, text)
    }
  }
  return found
}

/**
 * One file per pad, in the session's mapping folder: the player's own
 * mapping for that pad through the session's copy, else Flycast's default
 * from Steam's SDL mapping, else none, which leaves Flycast its own default
 * for that pad. The sticks' numbers come from the pad's SDL mapping either
 * way; without them the menu is off the pad for the session.
 */
export function flycastSessionMappingFiles(sources: FlycastPadSources): LaunchFile[] {
  const own = playerMappings(sources.player)
  const sdl = parseSdlControllerConfig(sources.sdlControllerConfig ?? '')
  const names = [...new Set([...own.keys(), ...sources.padNames])]
  const files = new Map<string, LaunchFile>()
  for (const name of names) {
    const fileName = flycastMappingFileName(name)
    // Two names Flycast writes to one file name are one file to Flycast too.
    if (files.has(fileName)) continue
    const mapping = sdlMappingForPad(sdl, name)
    const text = own.get(name)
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
