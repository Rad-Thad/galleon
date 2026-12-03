import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { ARMADA_ONLY_CHECKS } from './features-check.mjs'

/**
 * M9-02's guard: TESTING.md's armadaOS-only list, the list features-check
 * holds the Nova's run to, and the fixture scenarios that prove those checks
 * in CI cannot drift apart. A check counts as implemented once the self-test
 * (`src/main`) or the bundle (`test/device`) names it; from then on a fixture
 * scenario must name it too: the armadaOS suite (`test/app/*.armada.ts`, which
 * `npm run test:armada` runs) or, for a check the bundle reports, its helper
 * tests (`test/device/test_*.py`).
 */

const ROOT = join(import.meta.dirname, '..', '..')
const SECTION = '### armadaOS-only checks'

/** The check ids in TESTING.md's armadaOS-only list: the backticked ids leading each bullet. */
export function listedChecks(testing: string): string[] {
  const start = testing.indexOf(SECTION)
  assert.ok(start >= 0, `TESTING.md has no "${SECTION}" section`)
  const rest = testing.slice(start + SECTION.length)
  const end = rest.search(/\n#{1,3} /)
  const section = end < 0 ? rest : rest.slice(0, end)
  const ids: string[] = []
  for (const line of section.split('\n')) {
    if (!line.startsWith('- ')) continue
    // Only the ids before the first colon; what follows explains them.
    const head = line.slice(2, line.indexOf(':') < 0 ? undefined : line.indexOf(':'))
    for (const [, id] of head.matchAll(/`([a-z0-9]+(?:\.[a-z0-9]+)+)`/g)) ids.push(id)
  }
  return ids
}

/** Every file under `dir` (recursively) whose name passes `keep`, read. */
function sources(dir: string, keep: (name: string) => boolean): string[] {
  return readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
    .filter(keep)
    .map((name) => readFileSync(join(ROOT, dir, name), 'utf8'))
}

/** Whether a text names `id` as a whole check id, not as part of a longer one. */
export function names(text: string, id: string): boolean {
  const escaped = id.replaceAll('.', '\\.')
  return new RegExp(`(?<![\\w.])${escaped}(?![\\w.])`).test(text)
}

/** The ids that are implemented and that no fixture scenario names. */
export function uncovered(
  ids: readonly string[],
  implementations: readonly string[],
  scenarios: readonly string[]
): string[] {
  return ids.filter(
    (id) =>
      implementations.some((text) => names(text, id)) && !scenarios.some((text) => names(text, id))
  )
}

test("TESTING.md's armadaOS-only list is the list features-check holds the Nova's run to", () => {
  const testing = readFileSync(join(ROOT, 'docs', 'TESTING.md'), 'utf8')
  assert.deepEqual([...listedChecks(testing)].sort(), [...ARMADA_ONLY_CHECKS].sort())
})

test('every armadaOS-only check the self-test or the bundle implements has a fixture scenario', () => {
  const implementations = [
    ...sources('src/main', (name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)),
    ...sources('test/device', (name) => /^[^/]+\.(sh|py)$/.test(name) && !name.startsWith('test_'))
  ]
  const scenarios = [
    ...sources('test/app', (name) => name.endsWith('.armada.ts')),
    ...sources('test/device', (name) => /^test_[^/]+\.py$/.test(name))
  ]
  assert.deepEqual(uncovered(ARMADA_ONLY_CHECKS, implementations, scenarios), [])
})

test('the list reads only the ids leading each bullet', () => {
  const testing = [
    '### armadaOS-only checks',
    '',
    'Prose naming `not.listed` is not the list.',
    '',
    '- `storage.sdcard` (M1-10): the card, unlike `also.not`.',
    '- `launch.armsx2` (M1-03) and `exit.armsx2` (M1-11): AppImages.',
    '',
    '## Next section',
    '- `elsewhere.check`: not this list.'
  ].join('\n')
  assert.deepEqual(listedChecks(testing), ['storage.sdcard', 'launch.armsx2', 'exit.armsx2'])
})

test('a check named where it is implemented but in no scenario is reported, and only then', () => {
  const ids = ['power.read', 'tune.snes', 'launch.melonds']
  const implementations = [
    "export const POWER_READ_CHECK = 'power.read'",
    'for c in launch.melonds'
  ]
  // `power.reading` is a longer id, not `power.read`.
  assert.deepEqual(uncovered(ids, implementations, ['power.reading']), [
    'power.read',
    'launch.melonds'
  ])
  assert.deepEqual(uncovered(ids, implementations, ["'power.read'", 'launch.melonds']), [])
})
