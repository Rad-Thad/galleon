import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { AUTH_MODES, type AuthMode } from '@shared/types'

/**
 * Stock RomMix's sign-in, read so the owner never pairs again (M1-30).
 *
 * RomMix keeps `config/settings.json` (whose `server` names the address and
 * how it signed in) and `config/credentials.bin` (a 4-byte magic, `RAW1` for
 * plain text or `ENC1` for Electron's keyring, then JSON tokens) under a root
 * found the way RomMix finds it: `ROMMIX_HOME`, else the path written in
 * `~/.config/rommix/root`, else `~/rommix` (docs/DEVICE-FACTS.md).
 *
 * Its files are only ever read, and are never links themselves; nothing here
 * keeps RomMix's device id: Galleon registers as a device of its own, so the
 * two apps' save-sync records stay apart.
 */

/** What an import can carry over. The device id is never among it. */
export interface RommixSignin {
  server: { baseUrl: string; authMode: AuthMode; username?: string }
  credentials: {
    clientToken: string | null
    accessToken: string | null
    refreshToken: string | null
  }
}

export type RommixImport =
  | { kind: 'found'; signin: RommixSignin; root: string }
  /** Kept in the keyring, which Galleon cannot open for another app. Pairing it is. */
  | { kind: 'encrypted'; root: string }
  /** Nothing there, or nothing usable, with why. */
  | { kind: 'none'; reason: string }

const PLAIN = 'RAW1'
const KEYRING = 'ENC1'

/** The largest settings or credentials file read; RomMix's are a few kilobytes. */
const MAX_FILE_BYTES = 1024 * 1024

/** Where RomMix keeps its files, the way RomMix itself finds them. */
export function rommixRoot(
  home: string,
  env: Readonly<Record<string, string | undefined>>,
  readPointer: (path: string) => string | null = readSmall
): string {
  const named = env.ROMMIX_HOME?.trim()
  if (named) return named
  const pointed = readPointer(join(home, '.config', 'rommix', 'root'))?.trim()
  if (pointed && isAbsolute(pointed)) return pointed
  return join(home, 'rommix')
}

/** RomMix's two files, as read, into what can be imported. */
export function parseRommixSignin(
  settingsText: string,
  credentials: Buffer
):
  | { kind: 'found'; signin: RommixSignin }
  | { kind: 'encrypted' }
  | { kind: 'none'; reason: string } {
  let server: unknown
  try {
    server = (JSON.parse(settingsText) as { server?: unknown } | null)?.server
  } catch {
    return { kind: 'none', reason: 'settings-unreadable' }
  }
  const { baseUrl, authMode, username } = (server ?? {}) as Record<string, unknown>
  if (typeof baseUrl !== 'string' || !/^https?:\/\//i.test(baseUrl))
    return { kind: 'none', reason: 'no-server' }
  const magic = credentials.subarray(0, 4).toString('latin1')
  if (magic === KEYRING) return { kind: 'encrypted' }
  if (magic !== PLAIN) return { kind: 'none', reason: 'credentials-unreadable' }
  let stored: Record<string, unknown>
  try {
    stored = JSON.parse(credentials.subarray(4).toString('utf8')) as Record<string, unknown>
  } catch {
    return { kind: 'none', reason: 'credentials-unreadable' }
  }
  const token = (key: string): string | null =>
    typeof stored?.[key] === 'string' && stored[key] !== '' ? (stored[key] as string) : null
  const tokens = {
    clientToken: token('clientToken'),
    accessToken: token('accessToken'),
    refreshToken: token('refreshToken')
  }
  if (!tokens.clientToken && !tokens.accessToken) return { kind: 'none', reason: 'no-token' }
  const mode = (AUTH_MODES as readonly unknown[]).includes(authMode)
    ? (authMode as AuthMode)
    : tokens.clientToken
      ? 'token'
      : 'password'
  return {
    kind: 'found',
    signin: {
      server: {
        baseUrl,
        authMode: mode,
        ...(typeof username === 'string' ? { username } : {})
      },
      credentials: tokens
    }
  }
}

/** Stock RomMix's sign-in under `home`, read without changing anything of RomMix's. */
export function readRommixSignin(
  home: string,
  env: Readonly<Record<string, string | undefined>> = process.env
): RommixImport {
  const root = rommixRoot(home, env)
  const settings = readSmall(join(root, 'config', 'settings.json'))
  if (settings === null) return { kind: 'none', reason: 'no-rommix' }
  const credentials = readSmallBytes(join(root, 'config', 'credentials.bin'))
  if (credentials === null) return { kind: 'none', reason: 'no-credentials' }
  const parsed = parseRommixSignin(settings, credentials)
  return parsed.kind === 'none' ? parsed : { ...parsed, root }
}

function readSmall(path: string): string | null {
  return readSmallBytes(path)?.toString('utf8') ?? null
}

/**
 * A regular file's bytes, opened read-only and never through a link, or null.
 * Read whole up to `MAX_FILE_BYTES`; a larger file is not one RomMix wrote.
 */
function readSmallBytes(path: string): Buffer | null {
  let fd: number
  try {
    fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  } catch {
    return null
  }
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null
    const buffer = Buffer.alloc(stat.size)
    let read = 0
    while (read < stat.size) {
      const got = readSync(fd, buffer, read, stat.size - read, read)
      if (got === 0) break
      read += got
    }
    return buffer.subarray(0, read)
  } catch {
    return null
  } finally {
    closeSync(fd)
  }
}

/** What the sign-in screen may offer: the address an import would sign in to. */
export interface RommixOffer {
  baseUrl: string
}

/**
 * Whether to offer the import, and what it would sign in with.
 *
 * Only a client token is imported. An OAuth pair would have to be refreshed,
 * and RomM rotates a refresh token as it is used, so refreshing RomMix's from
 * here would sign RomMix out; a RomMix signed in that way is left to pairing,
 * as an encrypted one is. Nothing is offered once Galleon has a server.
 */
export function rommixImportable(
  found: RommixImport,
  serverConfigured: boolean
): { offer: RommixOffer; token: string } | null {
  if (serverConfigured || found.kind !== 'found') return null
  const token = found.signin.credentials.clientToken
  return token ? { offer: { baseUrl: found.signin.server.baseUrl }, token } : null
}
