import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { PLUGIN_FILES, pluginName, stage } from './decky-package.mjs'

const ROOT = join(import.meta.dirname, '..')

test('the plugin folder holds its files, install.sh and the built frontend, and nothing left over', () => {
  const out = mkdtempSync(join(tmpdir(), 'galleon-decky-stage-'))
  try {
    const built = join(out, 'index.js')
    writeFileSync(built, 'export default () => ({})\n')
    const folder = stage(out, built)
    writeFileSync(join(folder, 'stale.txt'), 'from an earlier build')
    stage(out, built)
    assert.equal(folder, join(out, pluginName()))
    assert.deepEqual(readdirSync(folder).sort(), [...PLUGIN_FILES, 'dist', 'install.sh'].sort())
    assert.equal(
      readFileSync(join(folder, 'install.sh'), 'utf8'),
      readFileSync(join(ROOT, 'install.sh'), 'utf8')
    )
    assert.deepEqual(readdirSync(join(folder, 'dist')), ['index.js'])
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})
