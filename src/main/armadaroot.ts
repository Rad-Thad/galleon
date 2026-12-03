/**
 * A folder that emulates armadaOS, stood in for `/` by a self-test (M9-02).
 *
 * Device tests run on the Steam Deck, so the checks about armadaOS itself are
 * proved in CI against a fixture root holding Armada's files: its power
 * profiles, its mount table, its emulator installs. The self-test reads the
 * host's system files through this one root so a fixture run and a run on the
 * Nova take the same code path. The emulator installs are in the user's home,
 * which is read through `HOME` as on the Nova, so a fixture run sets `HOME`
 * inside the root.
 */

/** The variable that names the fixture root. */
export const ARMADA_ROOT_VARIABLE = 'GALLEON_ARMADA_ROOT'

/**
 * The fixture root, or null when the host is read as it is.
 *
 * Honoured only in a self-test: outside one, a fixture would have Galleon
 * read a made-up card, power profile or emulator as the player's own.
 */
export function armadaRoot(env: NodeJS.ProcessEnv, selfTest: boolean): string | null {
  if (!selfTest) return null
  return env[ARMADA_ROOT_VARIABLE]?.trim() || null
}
