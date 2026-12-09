import { contextBridge, ipcRenderer } from 'electron'
import type { PairingStarted } from '@shared/pairing'
import type {
  BiosProgress,
  ConnectPayload,
  KeyboardPreview,
  RunningState,
  RomMixBridge,
  SaveProgress,
  SyncProgress
} from '@shared/api'
import type {
  ConnectionStatus,
  DownloadItem,
  InstalledRom,
  EmulatorAsset,
  EmulatorInstallProgress,
  PerfSummary,
  PowerAction,
  RomQuery,
  RomUserStatus,
  ConflictChoice,
  SaveDeleteScope,
  SavesUploadState,
  SavesWaiting,
  Settings,
  UpdateStatus,
  WatchEnded
} from '@shared/types'

/**
 * The only channel between the renderer and the outside world.
 *
 * Nothing here exposes ipcRenderer itself — each method is a named call onto a
 * fixed channel, so a compromised renderer cannot reach arbitrary IPC.
 */

/** Subscribe to a main-process event, returning an unsubscribe function. */
function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: Electron.IpcRendererEvent, payload: T): void => listener(payload)
  ipcRenderer.on(channel, wrapped)
  return () => ipcRenderer.removeListener(channel, wrapped)
}

const bridge: RomMixBridge = {
  server: {
    status: () => ipcRenderer.invoke('server:status'),
    connect: (payload: ConnectPayload) => ipcRenderer.invoke('server:connect', payload),
    disconnect: () => ipcRenderer.invoke('server:disconnect'),
    startPairing: (baseUrl: string) => ipcRenderer.invoke('server:startPairing', baseUrl),
    pollPairing: (deviceCode: string, baseUrl: string) =>
      ipcRenderer.invoke('server:pollPairing', deviceCode, baseUrl),
    rommixOffer: () => ipcRenderer.invoke('server:rommixOffer'),
    importRommix: () => ipcRenderer.invoke('server:importRommix'),
    onStatus: (listener: (status: ConnectionStatus) => void) =>
      subscribe<ConnectionStatus>('server:status', listener)
  },
  library: {
    platforms: () => ipcRenderer.invoke('library:platforms'),
    collections: () => ipcRenderer.invoke('library:collections'),
    virtualCollections: () => ipcRenderer.invoke('library:virtualCollections'),
    platformCounts: (platformIds: number[], search: string) =>
      ipcRenderer.invoke('library:platformCounts', platformIds, search),
    roms: (query: RomQuery) => ipcRenderer.invoke('library:roms', query),
    rom: (id: number) => ipcRenderer.invoke('library:rom', id),
    playTime: (romId: number) => ipcRenderer.invoke('library:playTime', romId),
    favourite: (romId: number) => ipcRenderer.invoke('library:favourite', romId),
    setFavourite: (romId: number, favourite: boolean) =>
      ipcRenderer.invoke('library:setFavourite', romId, favourite),
    setStatus: (romId: number, status: RomUserStatus | null) =>
      ipcRenderer.invoke('library:setStatus', romId, status),
    setCollection: (romId: number, collectionId: number, member: boolean) =>
      ipcRenderer.invoke('library:setCollection', romId, collectionId, member),
    installed: () => ipcRenderer.invoke('library:installed'),
    files: (romId: number) => ipcRenderer.invoke('library:files', romId),
    folders: () => ipcRenderer.invoke('library:folders'),
    planMove: (libraryRoot: string) => ipcRenderer.invoke('library:planMove', libraryRoot),
    move: (libraryRoot: string) => ipcRenderer.invoke('library:move', libraryRoot),
    stock: () => ipcRenderer.invoke('library:stock'),
    adoptStock: () => ipcRenderer.invoke('library:adoptStock'),
    moveStock: () => ipcRenderer.invoke('library:moveStock'),
    sync: () => ipcRenderer.invoke('library:sync'),
    onSyncProgress: (listener: (progress: SyncProgress) => void) =>
      subscribe<SyncProgress>('library:syncProgress', listener),
    onInstalledChanged: (listener: (installed: InstalledRom[]) => void) =>
      subscribe<InstalledRom[]>('library:installed', listener),
    onAdopted: (listener: (entries: InstalledRom[]) => void) =>
      subscribe<InstalledRom[]>('library:adopted', listener)
  },
  saves: {
    list: (romId: number) => ipcRenderer.invoke('saves:list', romId),
    waiting: () => ipcRenderer.invoke('saves:waiting'),
    onWaiting: (listener: (waiting: SavesWaiting[]) => void) =>
      subscribe<SavesWaiting[]>('saves:waiting', listener),
    onSent: (listener: (romIds: number[]) => void) => subscribe<number[]>('saves:sent', listener),
    uploadState: () => ipcRenderer.invoke('saves:uploadState'),
    onUploadState: (listener: (state: SavesUploadState) => void) =>
      subscribe<SavesUploadState>('saves:uploadState', listener),
    onProgress: (listener: (progress: SaveProgress) => void) =>
      subscribe<SaveProgress>('saves:progress', listener),
    pull: (romId: number) => ipcRenderer.invoke('saves:pull', romId),
    push: (romId: number) => ipcRenderer.invoke('saves:push', romId),
    pushPreview: (romId: number) => ipcRenderer.invoke('saves:pushPreview', romId),
    pushSelected: (romId: number, paths: string[]) =>
      ipcRenderer.invoke('saves:pushSelected', romId, paths),
    resolve: (romId: number, choice: ConflictChoice) =>
      ipcRenderer.invoke('saves:resolve', romId, choice),
    remove: (
      romId: number,
      kind: 'save' | 'state',
      id: number | null,
      fileName: string,
      scope: SaveDeleteScope
    ) => ipcRenderer.invoke('saves:delete', romId, kind, id, fileName, scope)
  },
  bios: {
    list: () => ipcRenderer.invoke('bios:list'),
    platform: (platformId: number) => ipcRenderer.invoke('bios:platform', platformId),
    install: (firmwareId: number, confirmedUnverified?: boolean) =>
      ipcRenderer.invoke('bios:install', firmwareId, confirmedUnverified === true),
    syncAll: (platformId?: number | null) => ipcRenderer.invoke('bios:syncAll', platformId ?? null),
    onProgress: (listener: (progress: BiosProgress) => void) =>
      subscribe<BiosProgress>('bios:progress', listener)
  },
  downloads: {
    list: () => ipcRenderer.invoke('downloads:list'),
    start: (romId: number) => ipcRenderer.invoke('downloads:start', romId),
    promote: (romId: number) => ipcRenderer.invoke('downloads:promote', romId),
    pause: (romId: number) => ipcRenderer.invoke('downloads:pause', romId),
    cancel: (romId: number) => ipcRenderer.invoke('downloads:cancel', romId),
    clearFinished: () => ipcRenderer.invoke('downloads:clearFinished'),
    uninstall: (romId: number) => ipcRenderer.invoke('downloads:uninstall', romId),
    onUpdate: (listener: (items: DownloadItem[]) => void) =>
      subscribe<DownloadItem[]>('downloads:update', listener)
  },
  game: {
    variants: (romId: number) => ipcRenderer.invoke('game:variants', romId),
    launch: (romId: number, variant?: string) => ipcRenderer.invoke('game:launch', romId, variant)
  },
  steam: {
    games: () => ipcRenderer.invoke('steam:games'),
    launch: (appid: string) => ipcRenderer.invoke('steam:launch', appid)
  },
  watch: {
    play: (itemId: string, resumeSeconds: number) =>
      ipcRenderer.invoke('watch:play', itemId, resumeSeconds),
    stop: () => ipcRenderer.invoke('watch:stop'),
    onEnded: (listener: (end: WatchEnded) => void) => subscribe<WatchEnded>('watch:ended', listener)
  },
  running: {
    stop: () => ipcRenderer.invoke('running:stop'),
    forceStop: () => ipcRenderer.invoke('running:force'),
    onState: (listener: (state: RunningState) => void) =>
      subscribe<RunningState>('running:state', listener)
  },
  focus: {
    onState: (listener: (state: 'foreground' | 'background') => void) =>
      subscribe<'foreground' | 'background'>('focus:state', listener)
  },
  updates: {
    status: () => ipcRenderer.invoke('update:status'),
    check: () => ipcRenderer.invoke('update:check'),
    download: () => ipcRenderer.invoke('update:download'),
    restart: () => ipcRenderer.invoke('update:restart'),
    goBack: () => ipcRenderer.invoke('update:goBack'),
    keepBuild: () => ipcRenderer.invoke('update:keepBuild'),
    onStatus: (listener: (status: UpdateStatus) => void) =>
      subscribe<UpdateStatus>('update:status', listener)
  },
  system: {
    settings: () => ipcRenderer.invoke('system:settings'),
    updateSettings: (patch: Partial<Settings>) =>
      ipcRenderer.invoke('system:updateSettings', patch),
    emulatorStates: () => ipcRenderer.invoke('emulators:states'),
    emulatorReleases: (id: string) => ipcRenderer.invoke('emulators:releases', id),
    installEmulator: (id: string, asset: EmulatorAsset) =>
      ipcRenderer.invoke('emulators:install', id, asset),
    installEmulatorFlatpak: (id: string) => ipcRenderer.invoke('emulators:installFlatpak', id),
    runEmulator: (id: string) => ipcRenderer.invoke('emulators:run', id),
    onInstallProgress: (listener: (progress: EmulatorInstallProgress) => void) =>
      subscribe<EmulatorInstallProgress>('emulators:progress', listener),
    diagnostics: () => ipcRenderer.invoke('system:diagnostics'),
    report: () => ipcRenderer.invoke('system:report'),
    drives: () => ipcRenderer.invoke('system:drives'),
    root: () => ipcRenderer.invoke('system:root'),
    setRoot: (path: string) => ipcRenderer.invoke('system:setRoot', path),
    restart: () => ipcRenderer.invoke('system:restart'),
    startOnBoot: () => ipcRenderer.invoke('system:startOnBoot'),
    setStartOnBoot: (on: boolean) => ipcRenderer.invoke('system:setStartOnBoot', on),
    // Synchronous on purpose: it only builds a URL string, and <img src> needs
    // it during render.
    assetUrl: (path: string | null) =>
      path ? `rommix-img://asset/?p=${encodeURIComponent(path)}` : null,
    toggleFullscreen: () => ipcRenderer.invoke('system:toggleFullscreen'),
    quit: () => ipcRenderer.invoke('system:quit'),
    powerActions: () => ipcRenderer.invoke('system:powerActions'),
    power: (action: PowerAction) => ipcRenderer.invoke('system:power', action),
    gameMode: () => ipcRenderer.invoke('system:gameMode'),
    powerHint: () => ipcRenderer.invoke('system:powerHint'),
    perfState: () => ipcRenderer.invoke('system:perfState'),
    perfSummary: (summary: PerfSummary) => ipcRenderer.invoke('system:perfSummary', summary),
    openExternal: (url: string) => ipcRenderer.invoke('system:openExternal', url),
    onError: (listener: (message: string) => void) => subscribe<string>('app:error', listener)
  },
  selfTest: {
    onPairingPreview: (listener: (pairing: PairingStarted | null) => void) =>
      subscribe<PairingStarted | null>('selftest:pairing', listener),
    onQuitPreview: (listener: (open: boolean) => void) =>
      subscribe<boolean>('selftest:quit', listener),
    onKeyboardPreview: (listener: (preview: KeyboardPreview | null) => void) =>
      subscribe<KeyboardPreview | null>('selftest:keyboard', listener)
  }
}

contextBridge.exposeInMainWorld('rommix', bridge)
