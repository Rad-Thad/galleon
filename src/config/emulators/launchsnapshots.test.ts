import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { EMULATORS } from './index.ts'

/**
 * The snapshot of every config a launch generates, per emulator and system
 * (M7-02): the command line, the files Galleon writes for it, the settings it
 * gives the session, the file that takes them for an emulator that reads its
 * settings only there, and the keys it sets in the emulator's own files. A
 * change to any of them is a change to a snapshot, made on purpose:
 * `GALLEON_UPDATE_SNAPSHOTS=1` writes them afresh (then `npm run format`), and
 * the diff is reviewed.
 */
const DIR = join(import.meta.dirname, '../../../test/fixtures/snapshots/launch')
const UPDATE = process.env.GALLEON_UPDATE_SNAPSHOTS === '1'

function generated(descriptor: (typeof EMULATORS)[number]): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const system of descriptor.systems) {
    const variants = descriptor.variants?.(system).map((v) => v.id) ?? []
    for (const variant of [undefined, ...variants]) {
      const session = descriptor.sessionSettings?.({ system, variant })
      out[variant === undefined ? system : `${system}/${variant}`] = {
        argv: descriptor.launch({
          exec: ['/run/emulator'],
          installRef: '/opt/install',
          system,
          romPath: `/roms/${system}/game.bin`,
          variant,
          launcherDir: '/galleon/launch',
          session
        }),
        launchFiles:
          descriptor.launchFiles?.({ system, variant, session, launcherDir: '/galleon/launch' }) ??
          [],
        session: session ?? [],
        sessionIni: descriptor.sessionIni?.({ system, variant }) ?? null,
        settingsEdits: descriptor.settingsEdits?.({ system, variant }) ?? []
      }
    }
  }
  return out
}

for (const descriptor of EMULATORS) {
  test(`${descriptor.id}: every generated launch config matches its snapshot`, () => {
    const path = join(DIR, `${descriptor.id}.json`)
    const text = `${JSON.stringify(generated(descriptor), null, 2)}\n`
    if (UPDATE) {
      mkdirSync(DIR, { recursive: true })
      writeFileSync(path, text)
    }
    // Compared as values, so the files can be laid out by the formatter.
    assert.deepEqual(JSON.parse(text), JSON.parse(readFileSync(path, 'utf8')))
  })
}
