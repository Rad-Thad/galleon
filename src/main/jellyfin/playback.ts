import { randomUUID } from 'node:crypto'
import {
  jellyfinRequest,
  type JellyfinClientInfo,
  type JellyfinFetch,
  type JellyfinSession
} from './auth.ts'
import { TICKS_PER_SECOND } from './library.ts'
import type {
  JellyfinPlaybackProgress,
  JellyfinPlaybackStart,
  JellyfinPlaybackStop
} from './types.ts'

/**
 * Telling the player's Jellyfin what is being watched, so its Continue
 * watching, Next up and watched marks follow what was played here as they
 * do for its own apps. The server decides from these reports where an item
 * resumes and whether it counts as watched; nothing here marks either.
 */

/** One playback, from start to stop. */
export interface PlaybackReport {
  itemId: string
  /** Ties the start, progress and stop of one playback together on the server. */
  playSessionId: string
  positionSeconds: number
}

/** A new id for one playback. */
export function newPlaySessionId(): string {
  return randomUUID().replaceAll('-', '')
}

/**
 * mpv plays what the server serves without asking it to transcode (ADR 0010),
 * so the server is told the playback is direct and holds no transcode for it.
 */
const PLAY_METHOD = 'DirectPlay'

function ticks(seconds: number): number {
  return Math.max(0, Math.round(seconds * TICKS_PER_SECOND))
}

export class JellyfinPlayback {
  constructor(
    private readonly session: JellyfinSession,
    private readonly info: JellyfinClientInfo,
    private readonly fetch: JellyfinFetch
  ) {}

  async started(report: PlaybackReport): Promise<void> {
    const body: JellyfinPlaybackStart = {
      ...this.common(report),
      IsPaused: false,
      CanSeek: true,
      PlayMethod: PLAY_METHOD
    }
    await this.post('/Sessions/Playing', body)
  }

  async progress(report: PlaybackReport & { paused: boolean }): Promise<void> {
    const body: JellyfinPlaybackProgress = {
      ...this.common(report),
      IsPaused: report.paused,
      CanSeek: true,
      PlayMethod: PLAY_METHOD
    }
    await this.post('/Sessions/Playing/Progress', body)
  }

  /** `failed` when playback ended because it broke, not because the player stopped it. */
  async stopped(report: PlaybackReport & { failed?: boolean }): Promise<void> {
    const body: JellyfinPlaybackStop = { ...this.common(report), Failed: report.failed === true }
    await this.post('/Sessions/Playing/Stopped', body)
  }

  private common(report: PlaybackReport): {
    ItemId: string
    MediaSourceId: string
    PlaySessionId: string
    PositionTicks: number
  } {
    return {
      ItemId: report.itemId,
      // Galleon plays an item's own source, which Jellyfin ids as the item.
      MediaSourceId: report.itemId,
      PlaySessionId: report.playSessionId,
      PositionTicks: ticks(report.positionSeconds)
    }
  }

  private async post(route: string, body: unknown): Promise<void> {
    await jellyfinRequest(this.fetch, this.session.server, this.info, {
      method: 'POST',
      route,
      body,
      token: this.session.token
    })
  }
}
