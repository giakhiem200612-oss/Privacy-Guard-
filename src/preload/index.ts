import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { PrivacyGuardApi } from '../shared/api'
import type {
  ActivityEntry,
  AppStateSnapshot,
  DashboardData,
  DashboardTab,
  FaceVerifyResult,
  LockInfo,
  PresenceScanRequest,
  PresenceScanResult,
  SettingsPatch,
  UnlockAttemptResult
} from '../shared/types'

function cleanError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  return raw.replace(/^Error invoking remote method '[^']+':\s*/, '').replace(/^Error:\s*/, '').trim()
}

function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  return ipcRenderer.invoke(channel, ...args).catch((error: unknown) => {
    throw new Error(cleanError(error))
  })
}

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, payload: T): void => listener(payload)
  ipcRenderer.on(channel, wrapped)
  return () => {
    ipcRenderer.removeListener(channel, wrapped)
  }
}

const api: PrivacyGuardApi = {
  getDashboardData: () => invoke<DashboardData>('app:get-dashboard'),
  updateSettings: (patch: SettingsPatch) => invoke<AppStateSnapshot>('settings:update', patch),
  setAutoStart: (enabled: boolean) => invoke<AppStateSnapshot>('app:set-auto-start', enabled),
  setAppPassword: (input) => invoke<AppStateSnapshot>('password:set', input),
  removeAppPassword: (input) => invoke<AppStateSnapshot>('password:remove', input),
  enrollFace: (input) => invoke<AppStateSnapshot>('face:enroll', input),
  removeFace: () => invoke<AppStateSnapshot>('face:remove'),
  setVirusTotalKey: (input) => invoke<AppStateSnapshot>('vt:set-key', input),
  clearVirusTotalKey: () => invoke<AppStateSnapshot>('vt:clear-key'),
  addWhitelist: (input) => invoke<AppStateSnapshot>('whitelist:add', input),
  removeWhitelist: (name: string) => invoke<AppStateSnapshot>('whitelist:remove', name),
  setWhitelistSensitive: (input) => invoke<AppStateSnapshot>('whitelist:set-sensitive', input),
  dismissAlert: (id: string) => invoke<AppStateSnapshot>('alerts:dismiss', id),
  whitelistAlert: (input) => invoke<AppStateSnapshot>('alerts:whitelist', input),
  scanNow: () => invoke<AppStateSnapshot>('scan:now'),
  listActivity: (limit?: number) => invoke<ActivityEntry[]>('activity:list', limit),
  clearActivity: () => invoke<AppStateSnapshot>('activity:clear'),
  openTaskManager: () => invoke<void>('app:open-task-manager'),
  lockNow: () => invoke<void>('app:lock-now'),
  hideDashboard: () => invoke<void>('window:hide'),
  minimizeWindow: () => invoke<void>('window:minimize'),
  toggleMaximizeWindow: () => invoke<boolean>('window:toggle-maximize'),
  isWindowMaximized: () => invoke<boolean>('window:is-maximized'),
  quitApp: () => invoke<void>('app:quit'),
  onStateChanged: (listener: (state: AppStateSnapshot) => void) => subscribe('state:changed', listener),
  onActivity: (listener: (entry: ActivityEntry) => void) => subscribe('activity:new', listener),
  onNavigate: (listener: (tab: DashboardTab) => void) => subscribe('navigate', listener),

  getLockInfo: () => invoke<LockInfo>('lock:get-info'),
  submitUnlock: (input) => invoke<UnlockAttemptResult>('lock:submit-unlock', input),
  submitLockFace: (input) => invoke<FaceVerifyResult>('lock:submit-face', input),
  emergencyExitLock: () => invoke<void>('lock:emergency-exit'),

  scannerCheckFace: (input) => invoke<FaceVerifyResult>('scanner:check-face', input),
  sendScannerReady: () => ipcRenderer.send('scanner:ready'),
  sendScannerResult: (result: PresenceScanResult) => ipcRenderer.send('scanner:result', result),
  onScannerRequest: (listener: (request: PresenceScanRequest) => void) => subscribe('scanner:scan-request', listener),
  onScannerCancel: (listener: () => void) => {
    const wrapped = (): void => listener()
    ipcRenderer.on('scanner:cancel', wrapped)
    return () => {
      ipcRenderer.removeListener('scanner:cancel', wrapped)
    }
  }
}

contextBridge.exposeInMainWorld('privacyGuard', api)
