#!/usr/bin/env node
//
// Build the Decky panel (decky/) and pack it the way Decky Loader installs a
// plugin from a URL: one zip holding one folder named after the plugin, with
// plugin.json, package.json, the licence, the Python backend, install.sh and
// the built frontend in it.
//
// Usage: node scripts/decky-package.mjs [--out <dir>] [--tag <release tag>]
//
// `--tag` names the release the zip is published with (CI passes `canary` or
// `v<version>`). It is written into the plugin as release.json, and the
// panel's install button then installs that release: the build the plugin
// came with, rather than whichever release GitHub calls latest that day.
//
// Prints the zip's path. Needs `zip`, which the CI runners and the VM have.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { pathToFileURL } from 'node:url'

const ROOT = resolve(import.meta.dirname, '..')
const DECKY = join(ROOT, 'decky')

/** What goes in the plugin's folder besides the built `dist/index.js`. */
export const PLUGIN_FILES = ['plugin.json', 'package.json', 'LICENSE', 'main.py']

/**
 * The repository's own install script, which the backend runs for the
 * panel's install button, so both ways in leave the same files.
 */
const INSTALL_SCRIPT = join(ROOT, 'install.sh')

/** The folder name inside the zip, which Decky takes from plugin.json. */
export function pluginName() {
  return JSON.parse(readFileSync(join(DECKY, 'plugin.json'), 'utf8')).name
}

/**
 * Lay out `<out>/<name>/` from decky/ and a built `index.js`, ready to zip.
 *
 * Laid out afresh each time, so a file dropped from PLUGIN_FILES cannot ride
 * along in the next zip from an earlier build.
 */
export function stage(out, builtIndex, tag = null) {
  const folder = join(out, pluginName())
  rmSync(folder, { recursive: true, force: true })
  mkdirSync(join(folder, 'dist'), { recursive: true })
  for (const file of PLUGIN_FILES) copyFileSync(join(DECKY, file), join(folder, file))
  copyFileSync(INSTALL_SCRIPT, join(folder, 'install.sh'))
  copyFileSync(builtIndex, join(folder, 'dist', 'index.js'))
  if (tag !== null) {
    if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(tag)) throw new Error(`not a release tag: ${tag}`)
    writeFileSync(join(folder, 'release.json'), `${JSON.stringify({ tag })}\n`)
  }
  return folder
}

async function main() {
  const { values } = parseArgs({ options: { out: { type: 'string' }, tag: { type: 'string' } } })
  const out = resolve(values.out ?? join(ROOT, 'out', 'decky'))
  const { build } = await import('vite')
  await build({ configFile: join(DECKY, 'vite.config.ts'), logLevel: 'warn' })
  const folder = stage(out, join(ROOT, 'out', 'decky', 'dist', 'index.js'), values.tag ?? null)
  const zip = join(out, `${pluginName()}-decky.zip`)
  rmSync(zip, { force: true })
  execFileSync('zip', ['-q', '-r', '-X', zip, pluginName()], { cwd: out, stdio: 'inherit' })
  console.log(zip)
  return folder
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main()
}
