import type { JellyfinAuth, JellyfinSession } from './auth.ts'

/** Where the session is kept; `Store` on the device. */
export interface SessionKeeper {
  readonly jellyfinSession: JellyfinSession | null
  setJellyfinSession: (session: JellyfinSession) => void
  clearJellyfinSession: () => void
}

/**
 * Signs out and forgets the session, in that order. A token dropped here
 * while the server still honours it could never be revoked from Galleon
 * again, so a sign-out the server did not confirm keeps it and throws.
 */
export async function signOutAndForget(
  keeper: SessionKeeper,
  auth: (server: string) => Pick<JellyfinAuth, 'signOut'>
): Promise<void> {
  const session = keeper.jellyfinSession
  if (session === null) return
  await auth(session.server).signOut(session)
  keeper.clearJellyfinSession()
}
