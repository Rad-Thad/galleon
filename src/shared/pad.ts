/**
 * How often the pad is read while an emulator has the screen.
 *
 * A timer rather than animation frames, because a frame asked for by a window
 * nobody is looking at is still a frame the compositor and the GPU are woken
 * for, every refresh, for the whole game. Only the Start hold is looked for
 * then, and a hold of `SUSPENDED_HOLD_MS` (`gamepad.ts`) is found as well at
 * this rate.
 *
 * Shared because `focus.suspend` tells this read apart from every other timer
 * by its period: it is the one timer allowed while a game of Galleon's has the
 * screen (decision #579).
 */
export const SUSPENDED_POLL_MS = 100
