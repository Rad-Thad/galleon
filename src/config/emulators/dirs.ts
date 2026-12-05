import { joinPath } from './savepaths.ts'
import type {
  DirBase,
  DirSpec,
  EmulationPaths,
  EmulatorDescriptor,
  ResolvedInstall
} from './types.ts'

/** The machine's own folders a `DirBase` can land under. */
export interface DirRoots {
  /** The user's real home directory. */
  home: string
  /** The folder the game library is kept in (see `Settings.libraryRoot`). */
  library: string
  /** `$XDG_CONFIG_HOME`, or its default. */
  xdgConfig: string
  /** `$XDG_DATA_HOME`, or its default. */
  xdgData: string
}

/**
 * Where each `DirBase` lands for an install. A flatpak keeps config and data
 * inside its own per-app tree; a native install, or no install yet while one
 * is still being looked for, uses the XDG roots.
 *
 * Kept here rather than in the main process so the folders a descriptor
 * declares can be checked against a described machine: a BIOS copied into the
 * wrong one is reported installed and never found by the emulator.
 */
export function dirBases(
  install: Pick<ResolvedInstall, 'kind' | 'ref'> | null,
  roots: DirRoots
): Record<DirBase, string> {
  const { home, library } = roots
  if (install?.kind === 'flatpak') {
    const app = joinPath(home, '.var', 'app', install.ref)
    return { home, library, config: joinPath(app, 'config'), data: joinPath(app, 'data') }
  }
  return { home, library, config: roots.xdgConfig, data: roots.xdgData }
}

/** A descriptor's declared folders, resolved against the bases of its install. */
export function declaredDirs(
  descriptor: Pick<EmulatorDescriptor, 'dirs'>,
  bases: Record<DirBase, string>
): EmulationPaths {
  const resolve = (spec: DirSpec | undefined): string | null =>
    spec ? joinPath(bases[spec.base], spec.path) : null
  return {
    // No emulator declares `home`; it is only shown in diagnostics, so the
    // config root is the most useful thing to point at.
    home: resolve(descriptor.dirs.home) ?? bases.config,
    roms: resolve(descriptor.dirs.roms),
    saves: resolve(descriptor.dirs.saves),
    states: resolve(descriptor.dirs.states),
    bios: resolve(descriptor.dirs.bios)
  }
}
