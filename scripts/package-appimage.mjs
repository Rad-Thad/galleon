#!/usr/bin/env node
//
// `npm run package`: electron-builder, handed an AppImage toolset that brings
// no libraries of its own (ADR 0016, #457).
//
// electron-builder's AppImage toolset copies its own copies of some desktop
// libraries into every image's `usr/lib`. Those of the toolset
// electron-builder.yml pins include GPL-3 and LGPL ones (#457 lists them),
// which rail 8 keeps out of the AppImage, and nothing in Galleon or Electron
// loads them. No electron-builder option leaves
// them out. `APPIMAGE_TOOLS_PATH` is the one supported override: it names a
// toolset directory to use instead of the downloaded one. This script makes
// that directory from the same pinned, checksummed download, with every
// `lib/<arch>` emptied, and runs electron-builder with the arguments it was
// given. `afterPack` cannot do it, since the libraries are copied in after it
// runs, and editing the finished image would leave its update metadata
// describing a different file.
import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const ROOT = resolve(import.meta.dirname, '..')

/**
 * Make `into` a toolset that is `toolset` with no libraries: every entry other
 * than `lib` is a link to the original, and `lib` holds one empty directory per
 * architecture the original has. Anything already at `into` is replaced.
 */
export function toolsetWithoutLibraries(toolset, into) {
  rmSync(into, { recursive: true, force: true })
  mkdirSync(join(into, 'lib'), { recursive: true })
  for (const entry of readdirSync(toolset)) {
    if (entry === 'lib') continue
    symlinkSync(join(toolset, entry), join(into, entry))
  }
  for (const arch of readdirSync(join(toolset, 'lib'))) {
    mkdirSync(join(into, 'lib', arch))
  }
  return into
}

/**
 * The toolset version electron-builder.yml asks for, read the way
 * scripts/warm-package-cache.mjs reads it.
 */
export function toolsetVersion(yaml) {
  return /^toolsets:\s*\n\s+appimage:\s*(\S+)/m.exec(yaml)?.[1] ?? null
}

async function main(args) {
  const version = toolsetVersion(readFileSync(join(ROOT, 'electron-builder.yml'), 'utf8'))
  if (!version) {
    console.error('electron-builder.yml names no `toolsets.appimage`; refusing to package')
    process.exit(1)
  }
  // 0.0.0 is the legacy FUSE2 toolset, laid out differently (tools under
  // linux-<arch>/), which the mirror below does not reproduce.
  if (version === '0.0.0') {
    console.error(
      'toolsets.appimage 0.0.0 has another layout; package-appimage.mjs mirrors 1.x only'
    )
    process.exit(1)
  }
  // Fetched as electron-builder would fetch it, never through an override set
  // by the caller: that could name the mirror itself, which is rebuilt below.
  delete process.env.APPIMAGE_TOOLS_PATH
  const require = createRequire(import.meta.url)
  const { getAppImageTools } = require('app-builder-lib/out/toolsets/linux.js')
  const { Arch } = require('builder-util')
  // The toolset is one download for every architecture; the arch only picks
  // which runtime the returned paths name, and mksquashfs sits at its root.
  const { mksquashfs } = await getAppImageTools(version, Arch.x64)
  const tools = toolsetWithoutLibraries(
    dirname(mksquashfs),
    join(ROOT, 'node_modules', '.cache', `galleon-appimage-tools-${version}`)
  )
  const result = spawnSync(join(ROOT, 'node_modules', '.bin', 'electron-builder'), args, {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, APPIMAGE_TOOLS_PATH: tools }
  })
  if (result.error) console.error(`electron-builder did not start: ${result.error.message}`)
  process.exit(result.status ?? 1)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2))
