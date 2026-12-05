import { isAbsolute, relative, resolve } from 'node:path'
import type { EmulatorState, SandboxFolders, SavePaths } from '@config/emulators'

/**
 * Where the self-test child's save sync looks for the save of a game it
 * played inside the self-test's sandbox (`saves.journal`, M2-17).
 *
 * The child's emulator is started through `planSandbox`, so it writes its
 * save where the descriptor's recipe put the sandbox's folders, not where the
 * owner's install keeps them. Save sync asks the descriptor with the
 * emulator's state, so the state it is given is the sandbox's: its config and
 * data roots, and its save, state and BIOS folders. Asked with the owner's,
 * it would read the owner's config and could pull a save into the owner's
 * folder, which rail 3 forbids.
 */
export function sandboxedState(state: EmulatorState, folders: SandboxFolders): EmulatorState {
  return {
    ...state,
    configDir: folders.config,
    dataDir: folders.data,
    paths: {
      // The game stays where the child's library put it: only what the
      // emulator writes moves into the sandbox.
      roms: state.paths.roms,
      home: folders.root,
      saves: folders.saves,
      states: folders.states,
      bios: folders.bios
    }
  }
}

/**
 * Every folder save sync would read or write for these locations, the
 * canonical one and those a push also searches.
 */
export function saveFolders(paths: SavePaths): string[] {
  return [paths.saves, paths.states].flatMap((location) =>
    location ? [location.dir, ...(location.search ?? [])] : []
  )
}

/**
 * Whether every folder save sync would touch is inside the sandbox.
 *
 * The descriptor answers from the files it finds, and a config the sandbox
 * has not written yet lets it fall through to the owner's own: the child
 * plays nothing whose saves this does not hold for, asked after
 * `prepareSandbox` has laid the sandbox out.
 */
export function savesInSandbox(paths: SavePaths, folders: SandboxFolders): boolean {
  return saveFolders(paths).every((dir) => {
    const rel = relative(folders.root, resolve(dir))
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
  })
}
