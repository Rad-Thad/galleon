/**
 * The Decky backend and the app agree on Galleon's shortcut.
 *
 * `--add-to-steam` (src/main/steam/addtosteamcli.ts) writes it into Steam's
 * list from Desktop Mode, and the panel adds it from Game Mode through
 * `decky/main.py`, in another language. Run against each other here, so the
 * two cannot drift into two shortcuts for one Galleon.
 */

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { galleonShortcutExe, shortcutAppid } from '../src/main/steam/addshortcut.ts'
import { galleonShortcut } from '../src/main/steam/addtosteamcli.ts'

function fromPython(home: string, armada: boolean) {
  const script = [
    'import json, sys',
    'import main',
    `print(json.dumps(main.shortcut(sys.argv[1], None, armada=${armada ? 'True' : 'False'})))`
  ].join('\n')
  const out = execFileSync('python3', ['-B', '-c', script, home], {
    cwd: import.meta.dirname,
    encoding: 'utf8'
  })
  return JSON.parse(out)
}

for (const armada of [false, true]) {
  test(`the backend's shortcut is the app's, unquoted (armada: ${armada})`, () => {
    const home = '/home/deck'
    const app = galleonShortcut(home, armada)
    const panel = fromPython(home, armada)
    assert.equal(panel.name, app.name)
    assert.equal(`"${panel.exe}"`, app.exe)
    assert.equal(`"${panel.startDir}"`, app.startDir)
    assert.equal(panel.launchOptions, app.launchOptions)
    assert.equal(panel.icon, app.icon)
  })
}

test('the backend knows the appid a shortcut added from Desktop Mode has', () => {
  for (const home of ['/home/deck', '/home/nova', '/home/a b']) {
    const panel = fromPython(home, false)
    assert.deepEqual(panel.knownAppids, [shortcutAppid(galleonShortcutExe(home), 'Galleon')])
  }
})
