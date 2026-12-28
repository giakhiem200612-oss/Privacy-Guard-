/**
 * Kiểu dữ liệu dùng chung giữa main process, preload và renderer.
 * Không import bất kỳ module Node/Electron nào ở đây để renderer dùng lại an toàn.
 */

/** Chỉ còn xác thực bằng mật khẩu ứng dụng hoặc khuôn mặt; không dùng mật khẩu Windows. */
export type AuthMode = 'app'
export type LockOverrideKind = 'update' | 'uninstall'
export type UnlockIntent = 'unlock' | 'exit'
export type ActivityLevel = 'info' | 'success' | 'warning' | 'critical'
export type ActivityType = 'lock' | 'unlock' | 'face' | 'security' | 'privacy' | 'settings' | 'system'
export type FindingSource = 'process-ioc' | 'virustotal' | 'camera' | 'microphone'
export type FindingSeverity = 'warning' | 'critical'
export type DashboardTab = 'general' | 'face' | 'security' | 'privacy' | 'whitelist' | 'about'

export interface WhitelistEntry {
  /** Tên tiến trình chuẩn hoá, chữ thường, ví dụ chrome.exe hoặc package family name. */
  name: string
  /** Chỉ các mục được đánh dấu nhạy cảm mới bị đóng khi nhập sai mật khẩu N lần (nếu bật). */
  sensitive: boolean
  addedAt: string
}

export interface FaceSettings {
  enabled: boolean
  /** Ngưỡng khoảng cách Euclidean tối đa để coi là khớp (càng nhỏ càng nghiêm ngặt). */
  threshold: number
  /** Thời gian quét khuôn mặt khi máy vừa đủ idle trước khi quyết định khóa. */
  presenceTimeoutMs: number
}

export interface SecuritySettings {
  processScanEnabled: boolean
  processScanIntervalSeconds: number
  cameraMicWatchEnabled: boolean
  cameraMicIntervalSeconds: number
  /** Khi bật, chỉ gửi SHA-256 của file thực thi tới VirusTotal. Mặc định TẮT. */
  virusTotalEnabled: boolean
}

export interface LockSettings {
  /** Mặc định TẮT. Chỉ đóng các mục whitelist có sensitive=true do chính người dùng thêm. */
  closeSensitiveOnFailEnabled: boolean
  failedAttemptsThreshold: number
}

export interface Settings {
  version: 1
  paused: boolean
  autoLockEnabled: boolean
  idleSeconds: number
  face: FaceSettings
  security: SecuritySettings
  lock: LockSettings
  whitelist: WhitelistEntry[]
}

export interface SettingsPatch {
  paused?: boolean
  autoLockEnabled?: boolean
  idleSeconds?: number
  face?: Partial<FaceSettings>
  security?: Partial<SecuritySettings>
  lock?: Partial<LockSettings>
}

export interface FaceInfo {
  enrolled: boolean
  sampleCount: number
  enrolledAt: string | null
  model: string | null
}

export interface RuntimeStatus {
  locked: boolean
  checkingPresence: boolean
  lastProcessScanAt: string | null
  lastCameraMicScanAt: string | null
  processScanRunning: boolean
  cameraMicScanRunning: boolean
}

export interface AppStateSnapshot {
  settings: Settings
  face: FaceInfo
  hasAppPassword: boolean
  hasVirusTotalKey: boolean
  autoStartEnabled: boolean
  vaultAvailable: boolean
  appVersion: string
  isPackaged: boolean
  platform: string
  status: RuntimeStatus
  activeAlerts: Finding[]
  /** Tiến trình canh gác (guardian) đang chạy và giám sát cửa sổ khóa. */
  guardianActive: boolean
}

export interface ActivityEntry {
  id: string
  timestamp: string
  type: ActivityType
  level: ActivityLevel
  title: string
  detail: string
}

export interface DashboardData {
  state: AppStateSnapshot
  activity: ActivityEntry[]
}

export interface Finding {
  /** Khoá ổn định theo nguồn + đối tượng, dùng để chống trùng và bỏ qua. */
  id: string
  source: FindingSource
  severity: FindingSeverity
  title: string
  detail: string
  /** Tên tiến trình/định danh dùng để thêm vào whitelist. */
  processName?: string
  pid?: number
  pids?: number[]
  firstSeenAt: string
  lastSeenAt: string
  /** Đường dẫn file thực thi (nếu có) để hiển thị minh bạch. */
  path?: string
}

export interface LockInfo {
  locked: boolean
  lockReason: 'idle' | 'manual'
  lockedAt: string
  faceEnabled: boolean
  faceEnrolled: boolean
  appPasswordAvailable: boolean
  accountName: string
  machineName: string
  /** Cửa sổ đang chạy quét khuôn mặt (chỉ màn hình chính). */
  primary: boolean
  /** Cờ bảo trì (cập nhật/gỡ cài đặt) hoặc null. */
  override?: LockOverrideKind | null
  /**
   * Chỉ true khi không còn bất kỳ phương thức xác thực nào khả dụng (không mật khẩu ứng dụng,
   * không Face Lock). Khi đó overlay cho phép thoát khẩn cấp để không bao giờ biến thành
   * "ransomware tự khoá" máy người dùng.
   */
  emergencyExitWithoutAuth: boolean
}

export interface UnlockAttemptResult {
  ok: boolean
  error?: string
  attempts?: number
  /** Số lần sai còn lại trước khi cơ chế đóng ứng dụng nhạy cảm (nếu bật) kích hoạt. */
  remainingBeforeClose?: number | null
  closedApps?: string[]
  /** Thông báo an toàn, không tiết lộ mật khẩu hay dữ liệu khuôn mặt. */
  notice?: string
}

export interface FaceVerifyResult {
  matched: boolean
  /** Khoảng cách Euclidean; chỉ trả về khi có mẫu khuôn mặt. */
  distance?: number
}

export interface PresenceScanRequest {
  id: string
  timeoutMs: number
}

export interface PresenceScanResult {
  id: string
  matched: boolean
  reason: 'matched' | 'timeout' | 'no-camera' | 'model-error' | 'cancelled' | 'error' | 'shutdown'
  message?: string
}

export interface LocalIocProcess {
  name: string
  category: string
  description: string
  severity?: FindingSeverity
}

export interface LocalIocHash {
  sha256: string
  category: string
  description: string
  severity?: FindingSeverity
}

export interface LocalIocFile {
  version: number
  updatedAt: string
  processNames: LocalIocProcess[]
  sha256: LocalIocHash[]
}

/** Kết quả thô của helper PowerShell đọc CapabilityAccessManager. */
export interface CapabilityRegistryEntry {
  device: 'camera' | 'microphone'
  id: string
  displayName: string
  path: string | null
  packaged: boolean
  start: number
  stop: number
}

/** Ứng dụng đang thực sự truy cập camera/micro (đã lọc trùng). */
export interface ActiveCapabilityApp {
  device: 'camera' | 'microphone'
  id: string
  displayName: string
  path: string | null
  packaged: boolean
}
