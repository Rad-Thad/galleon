/**
 * The fake RomM as a program, the way run.sh starts it on the Nova: built into
 * one file by `scripts/device-bundle.mjs` and run by the AppImage's own
 * Electron as Node, since the device has no Node of its own.
 *
 *   ELECTRON_RUN_AS_NODE=1 FAKE_ROMM_TOKEN=<token> <electron> fake-romm.cjs \
 *     --rom-ids 1,2 --scratch <dir> --ready <file>
 *
 * The token comes from the environment rather than the command line, which
 * any process on the device can read. Once listening it writes `--ready`, a
 * JSON `{ baseUrl, controlUrl, pid }`, by rename so a reader never sees half
 * of it; the pid is what run.sh records and signals, never a match on command
 * lines. `controlUrl` is where a check steers it (`control.ts`). SIGTERM or
 * SIGINT closes both servers and exits 0.
 *
 * It is the AppImage's Electron, whose executable is named `galleon`, and
 * the bridge and run.sh take a process of that exact name for Galleon in use
 * and skip the run. So it names itself `FAKE_ROMM_TITLE`, which on Linux
 * becomes its process name (`comm`, cut to 15 characters).
 */
import { renameSync, writeFileSync } from 'node:fs'
import { startControl } from './control.ts'
import { startFakeRomm } from './server.ts'

export const FAKE_ROMM_TITLE = 'galleon-fakeromm'

export interface Options {
  token: string
  romIds: number[]
  scratch: string
  ready: string
}

export function parseArgs(argv: readonly string[], env: NodeJS.ProcessEnv): Options {
  const values = new Map<string, string>()
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]]
    if (!['--rom-ids', '--scratch', '--ready'].includes(flag) || value === undefined) {
      throw new Error(`unknown option ${flag}`)
    }
    values.set(flag, value)
  }
  const token = env.FAKE_ROMM_TOKEN ?? ''
  if (!token) throw new Error('FAKE_ROMM_TOKEN is not set')
  const romIds = (values.get('--rom-ids') ?? '').split(',').map(Number)
  if (!romIds.every((id) => Number.isInteger(id) && id > 0)) {
    throw new Error('--rom-ids must be positive integers separated by commas')
  }
  const scratch = values.get('--scratch')
  const ready = values.get('--ready')
  if (!scratch || !ready) throw new Error('--scratch and --ready are required')
  return { token, romIds, scratch, ready }
}

async function main(): Promise<void> {
  process.title = FAKE_ROMM_TITLE
  const options = parseArgs(process.argv.slice(2), process.env)
  const server = await startFakeRomm(options)
  const control = await startControl(server, options.token)
  const stop = (): void => {
    void Promise.all([server.close(), control.close()]).then(() => process.exit(0))
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
  const partial = `${options.ready}.partial`
  writeFileSync(
    partial,
    `${JSON.stringify({ baseUrl: server.baseUrl, controlUrl: control.url, pid: process.pid })}\n`
  )
  renameSync(partial, options.ready)
}

// Run as the program, not when a test imports `parseArgs`.
if (process.argv[1]?.endsWith('fake-romm.cjs') || process.argv[1]?.endsWith('main.ts')) {
  main().catch((error: unknown) => {
    console.error(`fake-romm: ${(error as Error).message}`)
    process.exit(1)
  })
}
