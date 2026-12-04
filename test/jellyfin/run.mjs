// `npm run test:jellyfin`: the Watch client's real-server suite against a
// disposable Docker Jellyfin, made, brought up, provisioned and taken down
// here. See README.md.
import { spawnSync } from 'node:child_process'

const COMPOSE = ['compose', '-f', 'test/jellyfin/compose.yml']

function run(command, args) {
  return spawnSync(command, args, { stdio: 'inherit' }).status === 0
}

const started = Date.now()
const group = process.env.GITHUB_ACTIONS ? '::group::' : '==> '
console.log(`${group}Docker Jellyfin`)
// The guide is timed from when it is made, so it is made just before the
// server reads it and the suite runs inside its first programme.
const ok =
  run('node', ['test/jellyfin/make-media.mjs']) &&
  ((run('docker', [...COMPOSE, 'up', '-d', '--wait']) &&
    run('node', ['test/jellyfin/provision.mjs'])) ||
    (run('docker', [...COMPOSE, 'logs', '--tail', '200']), false)) &&
  run('node', [
    '--import',
    './scripts/test-resolve.mjs',
    '--experimental-transform-types',
    '--disable-warning=ExperimentalWarning',
    '--disable-warning=MODULE_TYPELESS_PACKAGE_JSON',
    '--test',
    'test/jellyfin/*.real.ts'
  ])
run('docker', [...COMPOSE, 'down', '--volumes', '--timeout', '5'])
console.log(
  `Docker Jellyfin ${ok ? 'passed' : 'failed'} in ${Math.round((Date.now() - started) / 1000)}s`
)
if (process.env.GITHUB_ACTIONS) console.log('::endgroup::')
process.exit(ok ? 0 : 1)
