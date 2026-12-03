import type { ConnectPayload } from '@shared/api'
import type { ConnectionStatus } from '@shared/types'
import type { RomMixApp } from '../app.ts'
import { homedir } from 'node:os'
import { log } from '../log.ts'
import { readRommixSignin, rommixImportable } from '../rommiximport.ts'
import { RommError, hasScheme, normaliseBaseUrl, resolveBaseUrl } from '../romm/index.ts'
import { t } from '../i18n.ts'
import type { Handle } from './handler.ts'

/** Which server RomMix is signed in to, and how it got there. */
export function registerServerIpc(rommix: RomMixApp, handle: Handle): void {
  const { store, client } = rommix

  /**
   * Current connection state, including who we are signed in as.
   *
   * Through the watch rather than straight to `connectionStatus`, so an answer
   * somebody asked for counts as one the watch has seen: the interface changes
   * shape between connected and offline, and a push arriving a moment later
   * saying what the screen already knows would redraw it for nothing.
   */
  const status = (): Promise<ConnectionStatus> => rommix.connection.refresh()

  handle('server:status', status)

  /**
   * The address to save for what was typed, its scheme found if none was. See
   * `resolveBaseUrl`.
   */
  const resolve = (typed: string): Promise<string> =>
    resolveBaseUrl(typed, (baseUrl) => client.probe(baseUrl))

  const connect = async (payload: ConnectPayload): Promise<ConnectionStatus> => {
    const baseUrl = await resolve(payload.baseUrl)
    const previousServer = store.server
    /**
     * What was signed in before this attempt, kept whole.
     *
     * A rollback that cleared the credentials would make mistyping a password
     * for server B a sign-out from server A — and that route to the Connect
     * screen is real: `UnsupportedServerError` sends a user there with
     * perfectly good credentials on disk, and the screen's own comment says it
     * leaves the app as it found it.
     */
    const previousCredentials = store.credentials

    // Confirm it is a RomM instance before we store anything.
    await client.heartbeat(baseUrl)
    store.setServer({ baseUrl, authMode: payload.mode, username: payload.username })

    try {
      if (payload.mode === 'password') {
        if (!payload.username || !payload.password) {
          throw new RommError(t('error.credentialsRequired'))
        }
        await client.loginWithPassword(payload.username, payload.password, baseUrl)
      } else if (payload.mode === 'token') {
        if (!payload.token) throw new RommError(t('error.tokenRequired'))
        client.setClientToken(payload.token)
      }
      // 'device' mode has already stored its token via pollPairing.

      const result = await status()
      if (!result.connected) throw new RommError(result.error ?? t('error.couldNotSignIn'))
      await rommix.refreshEmulators()
      log.info('server', 'connected', {
        baseUrl,
        mode: payload.mode,
        user: result.user?.username ?? null,
        serverVersion: result.serverVersion
      })
      return result
    } catch (cause) {
      // Leave the app as we found it rather than half-connected.
      log.error('server', 'sign-in failed, rolling back to the previous server', cause, {
        baseUrl,
        mode: payload.mode
      })
      // The server first, so the device id it drops on a changed address is
      // put back by the credentials below rather than the other way round.
      store.setServer(previousServer)
      store.setCredentials(previousCredentials)
      throw cause
    }
  }
  handle('server:connect', connect)

  /**
   * Stock RomMix's sign-in, offered while Galleon has no server (M1-30). Only
   * the address crosses to the page; the token stays here.
   */
  handle(
    'server:rommixOffer',
    async () => rommixImportable(readRommixSignin(homedir()), store.server !== null)?.offer ?? null
  )

  /**
   * Signs in with RomMix's client token, read again here rather than taken from
   * the page, the way a token typed in signs in: checked against the server and
   * stored in Galleon's own store. RomMix's files are only read.
   */
  handle('server:importRommix', async () => {
    const importable = rommixImportable(readRommixSignin(homedir()), store.server !== null)
    if (!importable) throw new RommError(t('error.noRommixSignin'))
    log.info('server', 'importing the sign-in from RomMix', { baseUrl: importable.offer.baseUrl })
    return connect({ baseUrl: importable.offer.baseUrl, mode: 'token', token: importable.token })
  })

  handle('server:disconnect', async () => {
    log.info('server', 'signed out', { baseUrl: store.server?.baseUrl ?? null })
    store.clearCredentials()
    store.setServer(null)
  })

  handle('server:startPairing', async (baseUrl: string) => {
    const normalised = await resolve(baseUrl)
    const previousServer = store.server
    const previousCredentials = store.credentials
    await client.heartbeat(normalised)
    // Repointed before the request rather than after it, because the token
    // pairing hands back is issued by *this* server and `setServer` drops the
    // device id whenever the address changes — see `Store.setServer`.
    store.setServer({ baseUrl: normalised, authMode: 'device' })
    try {
      return { ...(await client.startDevicePairing(normalised)), baseUrl: normalised }
    } catch (cause) {
      // Rolled back for the same reason `server:connect` rolls back. Without
      // it a pairing that could not be started left RomMix pointed at an
      // address nothing was signed in to, holding the previous server's
      // tokens, reporting itself configured and failing every request.
      log.error('server', 'pairing could not be started, rolling back', cause, {
        baseUrl: normalised
      })
      store.setServer(previousServer)
      store.setCredentials(previousCredentials)
      throw cause
    }
  })

  /**
   * Polled at the address pairing started on.
   *
   * The screen sends back what was typed, and for an address without a scheme
   * that is not yet the address: `server:startPairing` found the scheme and
   * saved the result, and polling over the other one would never see the
   * pairing approved.
   */
  handle('server:pollPairing', async (deviceCode: string, baseUrl: string) => {
    const typed = normaliseBaseUrl(baseUrl)
    const started = store.server?.baseUrl
    const sameHost = (url: string): string => url.replace(/^https?:/, '')
    const address =
      !hasScheme(baseUrl) && started !== undefined && sameHost(started) === sameHost(typed)
        ? started
        : typed
    return client.pollDevicePairing(deviceCode, address)
  })
}
