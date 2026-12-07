/**
 * Everything that talks to RomM.
 *
 * Split by what each part is answerable for rather than by endpoint: the
 * client says what to ask the server for, `transfer.ts` owns what happens to
 * bytes on their way to the disk, `checksums.ts` decides which hash — if any —
 * describes what is arriving, `devices.ts` keeps what RomM knows this machine
 * as, `scheme.ts` turns a typed address into the one to save, `version.ts`
 * says which servers this build can read at all, and `errors.ts` holds the
 * failures the rest of RomMix branches on.
 *
 * One import for the lot, because every caller wants the client and at least
 * one of the error types: a download that has to tell an outage from a
 * refusal, a screen that has to tell a refusal from a bad hash.
 */

export { MIN_PLAY_SECONDS, RangeRefusedError, RommClient, REQUIRED_SCOPES } from './client.ts'
export { hasScheme, normaliseBaseUrl, resolveBaseUrl } from './scheme.ts'
export type { Probe, ProbeAnswer } from './scheme.ts'
export type { UploadSaveOptions } from './client.ts'
export {
  CorruptDownloadError,
  ReadOnlyError,
  RommError,
  UnreachableError,
  UnsupportedServerError,
  answered,
  refusedUs
} from './errors.ts'
export { ReadOnlyGuard, withoutDeviceId } from './guard.ts'
export { checkDeferredToUnpacking, checksumOf, digestOf } from './checksums.ts'
export {
  atLeast,
  isComparable,
  MINIMUM_SERVER_VERSION,
  negotiatesByGame,
  SCOPED_NEGOTIATE_SINCE
} from './version.ts'
export { partialPathOf, verify } from './transfer.ts'
export type { DownloadProgress, TransferOptions } from './transfer.ts'
