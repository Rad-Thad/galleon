/** What asking to play a Watch item answers. */
export type WatchPlayAnswer =
  | { kind: 'started' }
  /** No mpv on this machine; nothing was started. */
  | { kind: 'mpv-missing' }
  /** Something is already playing; one plays at a time. */
  | { kind: 'busy' }
  /** No Jellyfin session to play from. */
  | { kind: 'signed-out' }

/** Where a Watch playback stopped, told once the screen is Galleon's again. */
export interface WatchEnded {
  itemId: string
  positionSeconds: number
  /** Ended because it broke, not because the player stopped it or it reached the end. */
  failed: boolean
}
