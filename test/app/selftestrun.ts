import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { after } from 'node:test'
import { electronBinary, seed } from './driver.ts'
import { REQUEST_FILE, RUN_CHECKS } from '../../src/main/selftest.ts'

/**
 * The built app given a self-test request, as run.sh gives it on the Nova, and
 * a fake Armada for the checks that read or switch the power profile. Shared
 * by the pull request's self-test suite and the nightly one.
 */

/** Start-up, the run and the quit together, on a slow CI runner. */
export const EXIT_TIMEOUT_MS = 60_000

export const homes: string[] = []
after(() => {
  for (const home of homes) rmSync(home, { recursive: true, force: true })
})

export async function runWithRequest(
  request: Record<string, unknown>,
  server?: { baseUrl: string; token: string; settings?: Record<string, unknown> },
  timeoutMs = EXIT_TIMEOUT_MS,
  env: Record<string, string> = {},
  files: Record<string, string> = {}
): Promise<{
  code: number | null
  home: string
  results: string
}> {
  const home = mkdtempSync(join(tmpdir(), 'galleon-selftest-app-'))
  homes.push(home)
  const results = join(home, 'results')
  if (server)
    seed(home, { baseUrl: server.baseUrl, token: server.token, settings: server.settings })
  writeFileSync(join(home, REQUEST_FILE), JSON.stringify({ ...request, resultsDir: results }))
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(dirname(join(home, path)), { recursive: true })
    writeFileSync(join(home, path), body)
  }
  const child = spawn(electronBinary(), ['.'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GALLEON_HOME: home,
      XDG_CONFIG_HOME: join(home, 'xdg-config'),
      FLATPAK_SYSTEM_DIR: join(home, 'flatpak-system'),
      FLATPAK_USER_DIR: join(home, 'flatpak-user'),
      ...env
    }
  })
  let output = ''
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()))
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()))
  const code = await new Promise<number | null>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new Error(`the self-test never quit:\n${output}`))
    }, timeoutMs)
    child.on('exit', (exitCode) => {
      clearTimeout(timer)
      resolve(exitCode)
    })
  })
  return { code, home, results }
}

export const REQUEST = {
  schema: 1,
  sha: 'b'.repeat(40),
  budgetSeconds: 600,
  handshakeDir: null,
  checks: [RUN_CHECKS.complete, 'graphics.modes'],
  profiles: ['performance'],
  payloads: {},
  fakeRomm: null,
  readOnlyServer: true,
  privacy: true,
  abortOnInput: true,
  screenshots: []
}

/** What `test/device/armadafixture.py make` made, and a way to switch its profile. */
export interface ArmadaFixture {
  root: string
  /** The home inside the root, which the app is run with as `HOME`. */
  home: string
  /** The folder holding `armada-power`, to put first on `PATH`. */
  bin: string
  card: string | null
  setProfile: (name: string) => void
}

const FIXTURE_SCRIPT = join(import.meta.dirname, '..', 'device', 'armadafixture.py')

/**
 * The Nova's armadaOS under a fresh root, from the one fixture script the
 * bundle shares (M9-02). Armada's AppImages each put up a stub emulator's
 * window (`stubemulator.cjs`); the user is this one, since the card's mount
 * point names it.
 */
export function armadaFixture(
  without: {
    card?: boolean
    power?: boolean
    bios?: boolean
    rommix?: boolean
    /** Stock RomMix signed in with a client token rather than by password. */
    rommixClientToken?: boolean
  } = {},
  server?: { baseUrl: string; token: string }
): ArmadaFixture {
  const root = mkdtempSync(join(tmpdir(), 'galleon-selftest-armada-'))
  homes.push(root)
  const window = [
    electronBinary(),
    '--no-sandbox',
    // With the GPU in its own process, a stop can end the window with a trap.
    '--in-process-gpu',
    join(import.meta.dirname, 'stubemulator.cjs')
  ]
    .map((part) => `'${part.replaceAll("'", `'\\''`)}'`)
    .join(' ')
  const args = ['-B', FIXTURE_SCRIPT, 'make', root, '--user', userInfo().username]
  args.push('--window-command', window)
  if (server) args.push('--server', server.baseUrl, '--token', server.token)
  for (const piece of ['card', 'power', 'bios', 'rommix'] as const)
    if (without[piece] === false) args.push(`--no-${piece}`)
  if (without.rommixClientToken) args.push('--rommix-client-token')
  const made = JSON.parse(execFileSync('python3', args, { encoding: 'utf8' })) as Omit<
    ArmadaFixture,
    'setProfile'
  >
  return {
    ...made,
    setProfile: (name) => {
      execFileSync('python3', ['-B', FIXTURE_SCRIPT, 'profile', root, name])
    }
  }
}
