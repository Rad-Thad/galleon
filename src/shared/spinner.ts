/**
 * The mark a spinner carries when what it waits on is the server's answer.
 *
 * The self-test's screenshots wait for a screen's spinners to go, and a server
 * that is slow to list its platforms would otherwise cost the Emulators and
 * BIOS shots, which are taken for the layout around what the server answers. A spinner with this mark
 * still left when the wait ends does not stop the shot (see `screenProbe`).
 */
export const WAITS_ON_SERVER = 'data-waits-on-server'
