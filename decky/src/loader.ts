/**
 * The one door from the panel to its Python half, opened through Decky
 * Loader's own plugin interface rather than through `@decky/api`.
 *
 * `@decky/api` is a thin LGPL-2.1 wrapper around this same interface, and
 * bundling it would put LGPL code inside the plugin zip, which rail 8 keeps out
 * of what Galleon ships (docs/decisions/0028-decky-panel-without-bundled-lgpl.md).
 * The loader publishes the interface on `window` before it imports a plugin;
 * the panel needs only `call` from it.
 */

/** The property the loader sets on `window` for plugins to connect through. */
export const LOADER_INIT =
  '__DECKY_SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED_deckyLoaderAPIInit'

/**
 * The interface versions to ask for, newest first: a loader that predates the
 * newest refuses it, and the oldest has everything the panel uses.
 */
export const API_VERSIONS = [3, 1] as const

/** The part of the loader's interface the panel uses. */
export interface LoaderApi {
  call(method: string, ...args: unknown[]): Promise<unknown>
}

interface LoaderInit {
  connect(version: number, pluginName: string): LoaderApi
}

function isLoaderInit(value: unknown): value is LoaderInit {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { connect?: unknown }).connect === 'function'
  )
}

/**
 * Connect as `pluginName`, or null when there is no loader to connect to.
 *
 * Null rather than a throw, here and for a loader that refuses every version:
 * the panel then says it cannot reach Galleon, which is true, instead of Quick
 * Access losing the plugin's tab to an exception at import.
 */
export function connectLoader(host: object, pluginName: string): LoaderApi | null {
  const init = (host as Record<string, unknown>)[LOADER_INIT]
  if (!isLoaderInit(init)) return null
  for (const version of API_VERSIONS) {
    try {
      const api = init.connect(version, pluginName)
      if (typeof api?.call === 'function') return api
    } catch {
      // Too new for this loader; try the next.
    }
  }
  return null
}
