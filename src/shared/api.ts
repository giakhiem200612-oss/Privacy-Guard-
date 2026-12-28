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
  UnlockAttemptResult,
  UnlockIntent
} from './types'

/**
 * Hợp đồng API duy nhất mà preload expose cho renderer qua window.privacyGuard.
 * Mọi lời gọi đều được main process kiểm tra loại cửa sổ gửi yêu cầu.
 */
export interface PrivacyGuardApi {
  // ----- Dữ liệu & cài đặt (Dashboard) -----
  getDashboardData(): Promise<DashboardData>
  updateSettings(patch: SettingsPatch): Promise<AppStateSnapshot>
  setAutoStart(enabled: boolean): Promise<AppStateSnapshot>

  // ----- Bảo mật (Dashboard) -----
  setAppPassword(input: { currentPassword?: string; newPassword: string }): Promise<AppStateSnapshot>
  removeAppPassword(input: { currentPassword: string }): Promise<AppStateSnapshot>
  enrollFace(input: { descriptors: number[][]; model: string }): Promise<AppStateSnapshot>
  removeFace(): Promise<AppStateSnapshot>
  setVirusTotalKey(input: { apiKey: string }): Promise<AppStateSnapshot>
  clearVirusTotalKey(): Promise<AppStateSnapshot>

  // ----- Whitelist & cảnh báo (Dashboard) -----
  addWhitelist(input: { name: string; sensitive: boolean }): Promise<AppStateSnapshot>
  removeWhitelist(name: string): Promise<AppStateSnapshot>
  setWhitelistSensitive(input: { name: string; sensitive: boolean }): Promise<AppStateSnapshot>
  dismissAlert(id: string): Promise<AppStateSnapshot>
  whitelistAlert(input: { id: string; sensitive: boolean }): Promise<AppStateSnapshot>

  // ----- Hành động (Dashboard) -----
  scanNow(): Promise<AppStateSnapshot>
  listActivity(limit?: number): Promise<ActivityEntry[]>
  clearActivity(): Promise<AppStateSnapshot>
  openTaskManager(): Promise<void>
  lockNow(): Promise<void>
  hideDashboard(): Promise<void>
  minimizeWindow(): Promise<void>
  toggleMaximizeWindow(): Promise<boolean>
  isWindowMaximized(): Promise<boolean>
  quitApp(): Promise<void>

  // ----- Sự kiện main -> Dashboard -----
  onStateChanged(listener: (state: AppStateSnapshot) => void): () => void
  onActivity(listener: (entry: ActivityEntry) => void): () => void
  onNavigate(listener: (tab: DashboardTab) => void): () => void

  // ----- Lock Overlay -----
  getLockInfo(): Promise<LockInfo>
  submitUnlock(input: { password: string; intent: UnlockIntent }): Promise<UnlockAttemptResult>
  submitLockFace(input: { descriptor: number[] }): Promise<FaceVerifyResult>
  emergencyExitLock(): Promise<void>

  // ----- Scanner ẩn (nội bộ) -----
  scannerCheckFace(input: { descriptor: number[] }): Promise<FaceVerifyResult>
  sendScannerReady(): void
  sendScannerResult(result: PresenceScanResult): void
  onScannerRequest(listener: (request: PresenceScanRequest) => void): () => void
  onScannerCancel(listener: () => void): () => void
}
