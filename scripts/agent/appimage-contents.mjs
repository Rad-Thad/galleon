#!/usr/bin/env node
//
// What the built AppImage carries, against rail 8 and ADR 0016: Electron's
// own files and their notices, and no shared library that nobody reviewed.
// `licence-guard.mjs` reads the npm tree; this reads the image, extracted with
// `--appimage-extract`. Exits 1 with one line per problem.
import { lstatSync, readdirSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'

/**
 * The shared libraries Electron itself ships at the image root, whose
 * licences are in LICENSES.chromium.html: FFmpeg (LGPL-2.1-or-later, allowed
 * by ADR 0016), SwiftShader and the Vulkan loader. A library outside this list
 * is a licence question before it ships.
 */
export const ELECTRON_LIBRARIES = new Set([
  'libffmpeg.so',
  'libvk_swiftshader.so',
  'libvulkan.so.1'
])

/** The notices Electron's distribution carries, which the image must keep. */
export const NOTICES = ['LICENSE.electron.txt', 'LICENSES.chromium.html']

const SHARED_LIBRARY = /\.so(\.\d+)*$/

/**
 * mpv and libmpv, by file name: GPL/LGPL, and a program Galleon finds on the
 * device and starts, never one it carries (ADR 0010, rail 8).
 */
export function isMpv(file) {
  const name = basename(file).toLowerCase()
  return (
    /^mpv(\.exe|\.com)?$/.test(name) || /^(lib)?mpv[-.\d]*\.(so|dll|dylib|a)(\.[\d.]+)?$/.test(name)
  )
}

/** Every file and link under `dir`, as paths relative to `root`. */
function walk(root, dir = root, found = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry)
    const stat = lstatSync(path)
    if (stat.isDirectory()) walk(root, path, found)
    else found.push(relative(root, path))
  }
  return found
}

/** Every reason the extracted image at `root` breaks rail 8, empty when none. */
export function imageProblems(root) {
  const problems = []
  const files = walk(root)
  for (const notice of NOTICES) {
    if (!files.includes(notice)) problems.push(`${notice} is missing from the image root`)
  }
  for (const file of files) {
    if (isMpv(file)) {
      problems.push(`${file}: mpv is never bundled; Galleon starts the device's own (ADR 0010)`)
    } else if (file.startsWith('usr/lib/')) {
      problems.push(`${file}: the AppImage toolset's libraries must stay out (#457)`)
    } else if (SHARED_LIBRARY.test(file) && !ELECTRON_LIBRARIES.has(file)) {
      problems.push(
        `${file}: a shared library that is not Electron's own; check its licence (rail 8)`
      )
    }
  }
  return problems
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [root] = process.argv.slice(2)
  if (!root) {
    console.error('usage: appimage-contents.mjs <extracted squashfs-root>')
    process.exit(2)
  }
  const problems = imageProblems(root)
  for (const problem of problems) console.error(problem)
  if (problems.length) process.exit(1)
  const libraries = walk(root).filter((file) => SHARED_LIBRARY.test(file))
  console.log(`appimage-contents: notices present; shared libraries: ${libraries.join(', ')}`)
}
