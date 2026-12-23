import { realpathSync } from 'node:fs'
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type {
  EmulatorDescriptor,
  EmulatorState,
  LaunchFile,
  LaunchFilesContext,
  SessionSetting
} from '@config/emulators'
import { overlayMode, sessionIniPath } from './inioverlay.ts'
import { fileSystemEnvironment } from './saveenv.ts'
import { realHome } from './xdg.ts'
import { rootPaths } from './root.ts'
import { t } from './i18n.ts'
/** Advertise an INI setting only when this launch can actually overlay its file. */
export function launchSession(
  descriptor:
    Partial<Pick<EmulatorDescriptor, 'sessionSettings' | 'sessionIni'>> | null | undefined,
  system: string,
  variant: string | undefined,
  player?: LaunchFilesContext['player']
): { session: readonly SessionSetting[] | undefined; ini: string | null } {
  const session = descriptor?.sessionSettings?.({ system, variant }, player)
  const spec =
    session?.length &&
    descriptor?.sessionIni?.({ system, variant, configHomeSet: player?.configHomeSet })
  if (!spec) return { session, ini: null }
  const ini = player?.overlayPath?.(spec) ?? null
  return { session: ini ? session : undefined, ini }
}

/** The game page and the launcher must agree about which settings will apply. */
export function launchPlayer(
  emulator: EmulatorState,
  romPath: string
): NonNullable<LaunchFilesContext['player']> {
  const { install, configDir } = emulator
  const home = realHome()
  return {
    home,
    configDir,
    env: fileSystemEnvironment(),
    overlayPath(spec) {
      const path = sessionIniPath(spec, emulator, home)
      return path && overlayMode(path) !== null ? path : null
    },
    romPath,
    install,
    configHomeSet:
      install?.kind === 'flatpak' || process.env.XDG_CONFIG_HOME?.startsWith('/') === true,
    // Only a descriptor that checks for a portable install needs to resolve links.
    get installTarget() {
      if (!install?.ref.startsWith('/')) return null
      try {
        return realpathSync(install.ref)
      } catch {
        return null
      }
    }
  }
}

/** The folder of RomMix's own an emulator's launch files live in. */
export function launcherDir(emulatorId: string, root = rootPaths().config): string {
  return join(root, 'launch', emulatorId)
}

/** Whether `name` names an entry directly inside a folder, and not a hidden one. */
function plainName(name: string): boolean {
  return name !== '' && basename(name) === name && !name.startsWith('.')
}

/**
 * Remove the folders a launch's files went into, so what an earlier session
 * left in them, or an emulator saved there during it, is never read by this
 * one. Only folders: the loose files are rewritten whole.
 */
async function clearLaunchFolders(dir: string): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (entry.isDirectory()) await rm(join(dir, entry.name), { recursive: true, force: true })
  }
}

/**
 * Write a launch's files into `dir`, each whole before the launch reads it.
 *
 * Written through a temporary name and renamed, so an emulator never reads a
 * half-written config from a launch that was interrupted. A name, or a folder,
 * that is not a plain file name is refused rather than written somewhere
 * outside `dir`. Every folder in `dir` lasts one launch (`LaunchFile.folder`).
 */
export async function writeLaunchFiles(dir: string, files: readonly LaunchFile[]): Promise<void> {
  for (const file of files) {
    if (!plainName(file.name) || (file.folder !== undefined && !plainName(file.folder))) {
      const name = file.folder === undefined ? file.name : `${file.folder}/${file.name}`
      throw new Error(t('launch.badLaunchFile', { name }))
    }
  }
  await clearLaunchFolders(dir)
  if (files.length === 0) return
  await mkdir(dir, { recursive: true })
  for (const file of files) {
    const folder = file.folder === undefined ? dir : join(dir, file.folder)
    await mkdir(folder, { recursive: true })
    const path = join(folder, file.name)
    const partial = `${path}.partial`
    await writeFile(partial, file.content)
    await rename(partial, path)
  }
}
