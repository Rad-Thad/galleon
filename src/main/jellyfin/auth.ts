import type { JellyfinAuthenticationResult, JellyfinQuickConnectResult } from './types.ts'

/**
 * Signing in to the player's Jellyfin and out again.
 *
 * The server's address comes only from what the player types: nothing here
 * knows a host of its own, and `auth.test.ts` fails on any address but a
 * loopback one in this folder's source or fixtures. A token and a password
 * are never put into an error's message or anything else that can reach a
 * log; see `JellyfinError`.
 */

/** Who is asking, sent with every request in Jellyfin's `Authorization` header. */
export interface JellyfinClientInfo {
  client: string
  device: string
  /**
   * Stable for this install: Jellyfin keys a sign-in to its device id, and a
   * new id per start would leave a new session listed on the server each time.
   */
  deviceId: string
  version: string
}

export interface JellyfinResponse {
  status: number
  json(): Promise<unknown>
}

/** The one way out to the network, so tests answer as a server would. */
export type JellyfinFetch = (
  url: string,
  init: { method: 'GET' | 'POST'; headers: Record<string, string>; body?: string }
) => Promise<JellyfinResponse>

/** What a sign-in keeps: enough to make requests as this user and to sign out. */
export interface JellyfinSession {
  server: string
  serverId: string
  userId: string
  userName: string
  token: string
}

/**
 * A request Jellyfin refused or never answered. `status` is null when nothing
 * answered. The message names the route and status only, never a header or
 * body, which carry the token and password.
 */
export class JellyfinError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null
  ) {
    super(message)
    this.name = 'JellyfinError'
  }
}

/**
 * The server's base address from what the player typed.
 *
 * A bare host gets `http://`, as Jellyfin serves plain HTTP unless its owner
 * set up more. A trailing `/web` is the address of Jellyfin's own web client,
 * which players copy from their browser, and the API is at its parent.
 */
export function serverAddress(input: string): string {
  const trimmed = input.trim()
  if (trimmed === '') throw new JellyfinError('no server address was given')
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    throw new JellyfinError('the server address is not one Galleon can read')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new JellyfinError('the server address must start with http:// or https://')
  }
  const path = url.pathname.replace(/\/+$/, '').replace(/\/web(\/index\.html)?$/i, '')
  return `${url.protocol}//${url.host}${path}`
}

/**
 * Jellyfin's `Authorization` header. Each value is URL-encoded, because the
 * server decodes them and a device name may hold a quote or a comma.
 */
export function authorizationHeader(info: JellyfinClientInfo, token?: string): string {
  const fields: [string, string][] = [
    ['Client', info.client],
    ['Device', info.device],
    ['DeviceId', info.deviceId],
    ['Version', info.version]
  ]
  if (token !== undefined) fields.push(['Token', token])
  return `MediaBrowser ${fields.map(([k, v]) => `${k}="${encodeURIComponent(v)}"`).join(', ')}`
}

export class JellyfinAuth {
  readonly server: string

  constructor(
    serverInput: string,
    private readonly info: JellyfinClientInfo,
    private readonly fetch: JellyfinFetch
  ) {
    this.server = serverAddress(serverInput)
  }

  /** Whether the server lets a device sign in with a code approved elsewhere. */
  async quickConnectEnabled(): Promise<boolean> {
    const answer = await this.request('GET', '/QuickConnect/Enabled')
    return answer === true
  }

  /** A code for the player to approve in Jellyfin, and the secret to wait on. */
  async startQuickConnect(): Promise<{ code: string; secret: string }> {
    const result = quickConnectResult(await this.request('POST', '/QuickConnect/Initiate'))
    return { code: result.Code, secret: result.Secret }
  }

  /** Whether the code for `secret` has been approved yet. */
  async quickConnectApproved(secret: string): Promise<boolean> {
    const query = `?secret=${encodeURIComponent(secret)}`
    return quickConnectResult(await this.request('GET', `/QuickConnect/Connect${query}`))
      .Authenticated
  }

  /** The session for an approved code. */
  async finishQuickConnect(secret: string): Promise<JellyfinSession> {
    const answer = await this.request('POST', '/Users/AuthenticateWithQuickConnect', {
      Secret: secret
    })
    return this.session(answer)
  }

  async signInByName(username: string, password: string): Promise<JellyfinSession> {
    const answer = await this.request('POST', '/Users/AuthenticateByName', {
      Username: username,
      Pw: password
    })
    return this.session(answer)
  }

  /**
   * Ends the session on the server, so the token stops working there and not
   * only here. A 401 means the server no longer honours it, which is the same
   * end.
   */
  async signOut(session: JellyfinSession): Promise<void> {
    try {
      await this.request('POST', '/Sessions/Logout', undefined, session.token)
    } catch (cause) {
      if (cause instanceof JellyfinError && cause.status === 401) return
      throw cause
    }
  }

  private session(answer: unknown): JellyfinSession {
    const result = answer as Partial<JellyfinAuthenticationResult> | null
    const user = result?.User
    if (
      typeof result?.AccessToken !== 'string' ||
      result.AccessToken === '' ||
      typeof result.ServerId !== 'string' ||
      typeof user?.Id !== 'string' ||
      typeof user.Name !== 'string'
    ) {
      throw new JellyfinError('the server signed in without saying who or with what token')
    }
    return {
      server: this.server,
      serverId: result.ServerId,
      userId: user.Id,
      userName: user.Name,
      token: result.AccessToken
    }
  }

  private request(
    method: 'GET' | 'POST',
    route: string,
    body?: unknown,
    token?: string
  ): Promise<unknown> {
    return jellyfinRequest(this.fetch, this.server, this.info, { method, route, body, token })
  }
}

/**
 * One request to Jellyfin, answered as parsed JSON (null for no content).
 * An error names the method, the route without its query and the status,
 * never a header or the body, which carry the token and the password.
 */
export async function jellyfinRequest(
  fetch: JellyfinFetch,
  server: string,
  info: JellyfinClientInfo,
  request: { method: 'GET' | 'POST'; route: string; body?: unknown; token?: string }
): Promise<unknown> {
  const { method, route, body, token } = request
  const headers: Record<string, string> = {
    Authorization: authorizationHeader(info, token),
    Accept: 'application/json'
  }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const name = route.split('?')[0]
  let response: JellyfinResponse
  try {
    response = await fetch(`${server}${route}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    })
  } catch {
    throw new JellyfinError(`${method} ${name} was not answered`)
  }
  if (response.status === 204) return null
  if (response.status < 200 || response.status >= 300) {
    throw new JellyfinError(`${method} ${name} answered ${response.status}`, response.status)
  }
  try {
    return await response.json()
  } catch {
    throw new JellyfinError(`${method} ${name} did not answer with JSON`, response.status)
  }
}

function quickConnectResult(answer: unknown): JellyfinQuickConnectResult {
  const result = answer as Partial<JellyfinQuickConnectResult> | null
  if (
    typeof result?.Secret !== 'string' ||
    typeof result.Code !== 'string' ||
    typeof result.Authenticated !== 'boolean'
  ) {
    throw new JellyfinError('the server answered Quick Connect without a code')
  }
  return result as JellyfinQuickConnectResult
}
