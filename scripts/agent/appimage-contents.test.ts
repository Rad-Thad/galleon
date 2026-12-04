import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, describe, test } from 'node:test'
import { imageProblems } from './appimage-contents.mjs'

/** Temporary directories made by these tests, removed when they finish. */
const made: string[] = []
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

function temp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  made.push(dir)
  return dir
}

/** An extracted image holding `files` (relative paths), each a small file. */
function image(files: string[]): string {
  const root = temp('galleon-image-')
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), 'x')
  }
  return root
}

const ELECTRON = [
  'AppRun',
  'rommix.bin',
  'galleon',
  'LICENSE.electron.txt',
  'LICENSES.chromium.html',
  'libffmpeg.so',
  'libvk_swiftshader.so',
  'resources/app.asar'
]

describe('imageProblems', () => {
  test("Electron's own files with their notices pass", () => {
    const root = image(ELECTRON)
    symlinkSync('libvk_swiftshader.so', join(root, 'libvulkan.so.1'))
    assert.deepEqual(imageProblems(root), [])
  })

  test("each of the AppImage toolset's six libraries in usr/lib fails, links too", () => {
    const toolset = [
      'libappindicator3.so.1.0.0',
      'libindicator3.so.7.0.0',
      'libgconf-2.so.4.1.5',
      'libnotify.so.4.0.0',
      'libXss.so.1.0.0',
      'libXtst.so.6.1.0'
    ]
    const root = image([...ELECTRON, ...toolset.map((file) => `usr/lib/${file}`)])
    symlinkSync('libindicator3.so.7.0.0', join(root, 'usr/lib/libindicator3.so.7'))
    assert.deepEqual(
      imageProblems(root).sort(),
      [...toolset, 'libindicator3.so.7']
        .map((file) => `usr/lib/${file}: the AppImage toolset's libraries must stay out (#457)`)
        .sort()
    )
  })

  test("a shared library that is not Electron's fails wherever it is", () => {
    const root = image([...ELECTRON, 'libfoo.so', 'resources/app.asar.unpacked/native.so.2'])
    assert.deepEqual(imageProblems(root), [
      "libfoo.so: a shared library that is not Electron's own; check its licence (rail 8)",
      "resources/app.asar.unpacked/native.so.2: a shared library that is not Electron's own; check its licence (rail 8)"
    ])
  })

  test('mpv or libmpv fails wherever it is, as mpv rather than as an unknown library', () => {
    const root = image([
      ...ELECTRON,
      'resources/bin/mpv',
      'libmpv.so.2',
      'usr/lib/libmpv.so',
      'resources/mpv.conf'
    ])
    assert.deepEqual(imageProblems(root).sort(), [
      "libmpv.so.2: mpv is never bundled; Galleon starts the device's own (ADR 0010)",
      "resources/bin/mpv: mpv is never bundled; Galleon starts the device's own (ADR 0010)",
      "usr/lib/libmpv.so: mpv is never bundled; Galleon starts the device's own (ADR 0010)"
    ])
  })

  test("a missing notice fails; Electron's names elsewhere than the root do not count", () => {
    const root = image(
      ELECTRON.filter((file) => file !== 'LICENSES.chromium.html').concat(
        'resources/libffmpeg.so',
        'docs/LICENSES.chromium.html'
      )
    )
    assert.deepEqual(imageProblems(root), [
      'LICENSES.chromium.html is missing from the image root',
      "resources/libffmpeg.so: a shared library that is not Electron's own; check its licence (rail 8)"
    ])
  })
})
