import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type ArcadiaApi } from '@shared/ipc'

const api: ArcadiaApi = {
  getGames: () => ipcRenderer.invoke(IPC.libraryGet),
  sync: () => ipcRenderer.invoke(IPC.librarySync),
  launch: (gameId) => ipcRenderer.invoke(IPC.gameLaunch, gameId),
  install: (gameId) => ipcRenderer.invoke(IPC.gameInstall, gameId),
  cancelInstall: () => ipcRenderer.invoke(IPC.gameInstallCancel),
  setFavorite: (mergeKey, value) => ipcRenderer.invoke(IPC.gameSetFavorite, mergeKey, value),
  setPreferredStore: (mergeKey, gameId) =>
    ipcRenderer.invoke(IPC.mergeSetPreferred, mergeKey, gameId),
  setSplit: (mergeKey, split) => ipcRenderer.invoke(IPC.mergeSetSplit, mergeKey, split),
  openFolder: (mergeKey) => ipcRenderer.invoke(IPC.gameOpenFolder, mergeKey),
  searchApps: (query) => ipcRenderer.invoke(IPC.metadataSearch, query),
  setMatch: (mergeKey, steamAppId) =>
    ipcRenderer.invoke(IPC.metadataSetMatch, mergeKey, steamAppId),
  getLanguage: () => ipcRenderer.invoke(IPC.settingsGetLanguage),
  setLanguage: (language) => ipcRenderer.invoke(IPC.settingsSetLanguage, language),
  getEnabledStores: () => ipcRenderer.invoke(IPC.settingsGetStores),
  setEnabledStores: (stores) => ipcRenderer.invoke(IPC.settingsSetStores, stores),
  getStoreAvailability: () => ipcRenderer.invoke(IPC.storesAvailability),
  isSecureStorageAvailable: () => ipcRenderer.invoke(IPC.storesSecureStorage),
  getEnvConfig: () => ipcRenderer.invoke(IPC.envConfigGet),
  saveEnvConfig: (values) => ipcRenderer.invoke(IPC.envConfigSave, values),
  addManualGame: (game) => ipcRenderer.invoke(IPC.libraryAddManual, game),
  removeManualGame: (gameId) => ipcRenderer.invoke(IPC.libraryRemoveManual, gameId),
  pickExecutable: () => ipcRenderer.invoke(IPC.libraryPickExecutable),
  reportBrokenArtwork: (mergeKey, kind) => ipcRenderer.invoke(IPC.artworkBroken, mergeKey, kind),
  isScanning: () => ipcRenderer.invoke(IPC.libraryScanState),
  getStartupNotice: () => ipcRenderer.invoke(IPC.startupNotice),
  onScanningChanged: (callback) => {
    const listener = (_event: unknown, scanning: boolean): void => callback(scanning)
    ipcRenderer.on(IPC.libraryScanning, listener)
    return () => ipcRenderer.removeListener(IPC.libraryScanning, listener)
  },
  onLibraryChanged: (callback) => {
    const listener = (): void => callback()
    ipcRenderer.on(IPC.libraryChanged, listener)
    // Return the cleanup function, otherwise listeners pile up on every
    // React remount.
    return () => ipcRenderer.removeListener(IPC.libraryChanged, listener)
  },
  onNavigateBack: (callback) => {
    const listener = (): void => callback()
    ipcRenderer.on(IPC.navigateBack, listener)
    return () => ipcRenderer.removeListener(IPC.navigateBack, listener)
  },
  onNavigateForward: (callback) => {
    const listener = (): void => callback()
    ipcRenderer.on(IPC.navigateForward, listener)
    return () => ipcRenderer.removeListener(IPC.navigateForward, listener)
  },
  getMicrosoftAuth: () => ipcRenderer.invoke(IPC.microsoftAuthState),
  signInToMicrosoft: () => ipcRenderer.invoke(IPC.microsoftSignIn),
  signOutOfMicrosoft: () => ipcRenderer.invoke(IPC.microsoftSignOut),
  onMicrosoftAuthChanged: (callback) => {
    const listener = (_event: unknown, error?: string): void => callback(error)
    ipcRenderer.on(IPC.microsoftAuthChanged, listener)
    return () => ipcRenderer.removeListener(IPC.microsoftAuthChanged, listener)
  },
  getFreebies: () => ipcRenderer.invoke(IPC.freebiesGet),
  refreshFreebies: () => ipcRenderer.invoke(IPC.freebiesRefresh),
  claimFreebie: (id) => ipcRenderer.invoke(IPC.freebiesClaim, id),
  onFreebiesChanged: (callback) => {
    const listener = (): void => callback()
    ipcRenderer.on(IPC.freebiesChanged, listener)
    return () => ipcRenderer.removeListener(IPC.freebiesChanged, listener)
  },
  getUpdateInfo: () => ipcRenderer.invoke(IPC.updatesGetState),
  checkForUpdates: () => ipcRenderer.invoke(IPC.updatesCheck),
  installUpdate: () => ipcRenderer.invoke(IPC.updatesInstall),
  onUpdateInfoChanged: (callback) => {
    const listener = (_event: unknown, info: Parameters<typeof callback>[0]): void => callback(info)
    ipcRenderer.on(IPC.updatesChanged, listener)
    return () => ipcRenderer.removeListener(IPC.updatesChanged, listener)
  }
}

contextBridge.exposeInMainWorld('arcadia', api)
