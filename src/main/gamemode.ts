/**
 * Whether Galleon is running inside Steam's Game Mode session.
 *
 * Both halves are needed. Steam sets `SteamGameId` or `SteamAppId` for every
 * launch it makes, Desktop Mode's Steam included, and gamescope can host a
 * session with no Steam in it at all (RomMix's own whole-screen session). Only
 * the two together mean Steam is the session's client: the one place where the
 * machine's own power actions belong to Steam, and where quitting returns the
 * player to Steam rather than to a black screen.
 *
 * gamescope is recognised by what it puts in a launched app's environment
 * (docs/DEVICE-FACTS.md, "Sessions and display"): `XDG_SESSION_DESKTOP` or
 * `XDG_CURRENT_DESKTOP` naming it, or the Wayland display it serves.
 */
export function inGameMode(env: NodeJS.ProcessEnv = process.env): boolean {
  const marks = gameModeMarks(env)
  return marks.steamId && (marks.gamescopeDisplay || marks.sessionDesktop)
}

/**
 * Which of the marks `inGameMode` reads are present, each on its own, so a
 * device run can say what a session looked like without carrying a value.
 */
export function gameModeMarks(env: NodeJS.ProcessEnv = process.env): {
  steamId: boolean
  gamescopeDisplay: boolean
  sessionDesktop: boolean
} {
  return {
    steamId: Boolean(env.SteamGameId?.trim() || env.SteamAppId?.trim()),
    gamescopeDisplay: Boolean(env.GAMESCOPE_WAYLAND_DISPLAY?.trim()),
    sessionDesktop: [env.XDG_SESSION_DESKTOP, env.XDG_CURRENT_DESKTOP].some((value) =>
      (value ?? '').split(':').some((name) => name.trim().toLowerCase() === 'gamescope')
    )
  }
}
