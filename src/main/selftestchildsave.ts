import { isAbsolute, relative, resolve } from 'node:path'
import { emulatorById } from '@config/emulators'
import type { EmulatorState, SandboxFolders, SavePaths } from '@config/emulators'
import type { SandboxedStart } from './launcher.ts'
import { extrasRoot } from './gameextras.ts'
import { log } from './log.ts'
import { descriptorContext, type SaveConfinement, type SaveTarget } from './saves.ts'
import { fileSystemEnvironment } from './saveenv.ts'
import type { ChildOwner } from './selftestchild.ts'
import {
  CANNOT_SANDBOX,
  clearStrays,
  planSandbox,
  prepareSandbox,
  resolveLinks,
  sandboxEnvironment,
  sandboxFolders,
  straysToClear,
  type SandboxRequest
} from './selftestsandbox.ts'
import { signalEmulator } from './selftestemulators.ts'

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
  return saveFolders(paths).every((dir) => inSandbox(dir, folders))
}

function inSandbox(dir: string, folders: SandboxFolders): boolean {
  const rel = relative(folders.root, resolve(dir))
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

/**
 * The home a sandboxed emulator expands `~` against: the sandbox's root for
 * a flatpak, which `flatpakStart` gives that home, and the owner's otherwise,
 * where only the XDG roots move.
 */
function sandboxHome(state: EmulatorState, folders: SandboxFolders, owner: ChildOwner): string {
  return state.install?.kind === 'flatpak' ? folders.root : owner.home
}

/**
 * Save sync in the self-test child: every target asked as the sandbox
 * `childSandbox` starts the emulator in, and an answer that leaves it taken
 * as nothing. The same for the launch's own pull and push and for a later
 * start's drain of what a killed one left, so neither can reach the owner's
 * folders. With no owner the child plays nothing, so there is nothing of its
 * own to look for.
 */
export function childSaveConfinement(home: string, owner: ChildOwner | null): SaveConfinement {
  const foldersOf = (target: SaveTarget): SandboxFolders => sandboxFolders(home, target.emulator.id)
  return {
    target: (target) => {
      const folders = foldersOf(target)
      return {
        ...target,
        emulator: sandboxedState(target.emulator, folders),
        home: owner ? sandboxHome(target.emulator, folders, owner) : folders.root
      }
    },
    holds: (paths, target) => owner !== null && savesInSandbox(paths, foldersOf(target))
  }
}

export interface ChildSandboxDeps {
  /** The child's own home, `GALLEON_HOME`, below which every sandbox lives. */
  home: string
  owner: ChildOwner | null
  /** Galleon's own environment, which a sandboxed start's is derived from. */
  parentEnv: Readonly<Record<string, string | undefined>>
  /** `SandboxRequest.realPath`. */
  realPath?: SandboxRequest['realPath']
}

/**
 * `Launcher.sandbox` in the self-test child: the game starts through
 * `planSandbox`, as every launch check does, with the sandbox laid out
 * before save sync is asked anything, since until then the descriptor reads
 * the owner's config (see `savesInSandbox`). What cannot be sandboxed is
 * not played, and the child's log says why.
 */
export function childSandbox(
  deps: ChildSandboxDeps
): (options: Omit<SaveTarget, 'home'>) => SandboxedStart {
  const skip = (detail: string, reason: string = CANNOT_SANDBOX): SandboxedStart => {
    log.warn('selftest', 'the child will not play outside the sandbox', { reason, detail })
    return { kind: 'skip', reason: `${reason}: ${detail}` }
  }
  return (target) => {
    const { emulator, system, romPath, variant } = target
    const { owner } = deps
    if (!owner) return skip('no-owner')
    const descriptor = emulatorById(emulator.id)
    if (!descriptor || !emulator.install) return skip('no-descriptor')
    const plan = planSandbox({
      descriptor,
      install: emulator.install,
      system,
      romPath,
      variant,
      home: deps.home,
      owner: {
        home: owner.home,
        configDir: emulator.configDir,
        dataDir: emulator.dataDir,
        env: fileSystemEnvironment()
      },
      flatpakUserDir: owner.flatpakUserDir,
      realPath: deps.realPath ?? resolveLinks
    })
    if (plan.kind === 'skip') return skip(plan.detail)
    const prepared = prepareSandbox(plan, emulator.paths.bios)
    if (prepared.kind === 'skip') return skip(prepared.detail, prepared.reason)
    // Asked as save sync will ask it, now that the sandbox's config is there
    // to be read: a save written where sync would not look is one the check
    // could never find, and one it looks for outside is the owner's.
    const confined = childSaveConfinement(deps.home, owner).target(target)
    let paths: SavePaths
    try {
      paths = descriptor.saves(descriptorContext(confined, fileSystemEnvironment()))
    } catch {
      return skip('saves-unknown')
    }
    if (!savesInSandbox(paths, plan.folders)) return skip('saves-outside-sandbox')
    const strays = straysToClear(plan)
    // The game's extras go where the sandboxed emulator reads them, asked as
    // the launch asks it of an install, and only ever inside the sandbox.
    const rule = descriptor.extras
    const extras = rule ? extrasRoot(rule, confined.emulator) : null
    log.info('selftest', 'the child plays in the sandbox', {
      emulator: emulator.id,
      biosFiles: prepared.biosFiles
    })
    return {
      kind: 'run',
      argv: plan.argv,
      env: sandboxEnvironment(plan, deps.parentEnv),
      cwd: plan.cwd,
      exited: () => {
        clearStrays(strays)
      },
      // As the launch checks stop theirs: a flatpak's emulator, not its bwrap.
      signal: (group, signal) => signalEmulator(group, signal),
      extrasRoot: extras && inSandbox(extras, plan.folders) ? extras : null
    }
  }
}
