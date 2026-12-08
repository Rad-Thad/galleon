/**
 * The panel as Decky Loader gets it: built by decky/vite.config.ts, imported
 * into a page that has Steam's React and the loader's components on `window`,
 * and drawn.
 */

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { build } from 'vite'
import { LOADER_INIT } from './src/loader.ts'
import { ownCodeOnly } from './vite.config.ts'

const CONFIG = join(import.meta.dirname, 'vite.config.ts')

let out: string
let built: string

before(async () => {
  out = mkdtempSync(join(tmpdir(), 'galleon-decky-'))
  await build({ configFile: CONFIG, logLevel: 'silent', build: { outDir: out } })
  built = join(out, 'index.js')
})

after(() => rmSync(out, { recursive: true, force: true }))

/** Decky's components, reduced to markup a test can read. */
const DFL = {
  PanelSection: ({ title, children }: { title: string; children: React.ReactNode }) =>
    React.createElement('section', { title }, children),
  PanelSectionRow: ({ children }: { children: React.ReactNode }) =>
    React.createElement('div', null, children),
  Field: ({ label }: { label: string }) => React.createElement('p', null, label),
  ButtonItem: ({ disabled, children }: { disabled: boolean; children: React.ReactNode }) =>
    React.createElement('button', { disabled }, children)
}

async function loadPlugin(loader: unknown) {
  const page = globalThis as Record<string, unknown>
  page.window = { SP_REACT: React, DFL, [LOADER_INIT]: loader }
  try {
    // A fresh copy each time: the module reads `window` once, when imported.
    const module = await import(`${pathToFileURL(built).href}?${Math.random()}`)
    return module.default()
  } finally {
    delete page.window
  }
}

test('the built file holds no React, no Decky code and no JSX runtime', () => {
  const code = readFileSync(built, 'utf8')
  assert.match(code, /window\.SP_REACT/)
  assert.match(code, /window\.DFL/)
  assert.doesNotMatch(code, /^import /m)
  assert.doesNotMatch(code, /jsx-runtime|react\.production|SteamDeckHomebrew/)
})

test('it builds as Decky imports it: one default export that makes the plugin', async () => {
  const plugin = await loadPlugin({
    connect: () => ({ call: async () => ({ reach: 'not-running' }) })
  })
  assert.equal(plugin.name, 'Galleon')
  assert.ok(React.isValidElement(plugin.content))
  assert.ok(React.isValidElement(plugin.icon))
})

test('with no loader at all the panel still draws, with quitting off', async () => {
  const plugin = await loadPlugin(undefined)
  const html = renderToStaticMarkup(plugin.content)
  assert.match(html, /<section title="Galleon">/)
  assert.match(html, /<button disabled="">Quit game<\/button>/)
  // Setup does not wait on Galleon: it is how Galleon gets installed.
  assert.match(html, /<section title="Setup">/)
  assert.match(html, /<button>Install or update Galleon<\/button>/)
  assert.match(html, /<button>Add Galleon to Steam<\/button>/)
})

test('the guard refuses a bundle with anything from node_modules in it', () => {
  const guard = ownCodeOnly() as unknown as {
    generateBundle(this: { error(message: string): never }, options: unknown, bundle: unknown): void
  }
  const errors: string[] = []
  const context = {
    error(message: string): never {
      errors.push(message)
      throw new Error(message)
    }
  }
  const chunk = (ids: string[]) => ({
    'index.js': { type: 'chunk', modules: Object.fromEntries(ids.map((id) => [id, {}])) },
    'style.css': { type: 'asset' }
  })
  guard.generateBundle.call(context, {}, chunk(['/repo/decky/src/index.tsx']))
  assert.deepEqual(errors, [])
  for (const foreign of ['/repo/node_modules/@decky/ui/dist/index.js', '\0commonjsHelpers.js']) {
    assert.throws(() =>
      guard.generateBundle.call(context, {}, chunk(['/repo/decky/src/index.tsx', foreign]))
    )
  }
  assert.equal(errors.length, 2)
  assert.match(errors[0], /@decky\/ui/)
})
