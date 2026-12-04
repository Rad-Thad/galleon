// The shape of lib.mjs, for the TypeScript that tests and uses it.

export const BASE_URL: string
export const ADMIN: { username: string; password: string }
export const MEDIA_DIR: string
export const FIXTURES_DIR: string
export const MOVIE: { folder: string; name: string }
export const SHOW: { folder: string; name: string; episodes: number }
export const CLIP_SECONDS: number
export const GUIDE: { channel: string; title: string; from: number; to: number }[]
export function xmltvTime(date: Date): string
export function renderGuide(template: string, now: Date): string
