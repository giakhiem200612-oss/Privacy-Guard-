import type { AuthMode, FaceVerifyResult, LockInfo, PresenceScanResult, UnlockAttemptResult, UnlockIntent } from '../shared/types'
import type { AuthService } from './services/authService'
import type { ActivityLog } from './services/activityLog'
import type { FaceService } from './services/faceService'
import type { CloseSensitiveResult } from './services/processCloser'
import type { SettingsStore } from './services/settingsStore'

export const PRESENCE_HOLD_MS = 60_000
const ACTIVE_RESET_SECONDS = 3
const MAX_PASSWORD_LENGTH = 256

export interface LockUiPort {
  open(): void
  close(): void
  focus(): void
  isOpen(): boolean
}

/** Nguồn xác định "đang khóa" bền vững, dùng chung cho tiến trình chính và guardian. */
export interface LockStatePort {
  isLockedNow(): boolean
  setLocked(locked: boolean): void
  /** Đánh dấu có tiến trình khác đang cố gỡ lớp khóa (để báo cho người dùng). */
  markTamper?(kind: 'console' | 'killed'): void
}

export interface PresenceScannerPort {
  scan(timeoutMs: number): Promise<PresenceScanResult>
  cancel(): void
}

export interface LockControllerDeps {
  settingsStore: SettingsStore
  authService: AuthService
  faceService: FaceService
  activityLog: ActivityLog
  lockUi: LockUiPort
  presenceScanner: PresenceScannerPort
  closeSensitiveApps?: () => Promise<CloseSensitiveResult>
  idleProvider: () => number
  accountName: string
  machineName: string
  /** Lưu trạng thái khóa bền vững (lock-state.json) để guardian biết khi bị tắt ngang. */
  lockState?: LockStatePort
  /** Khóa ngay thì bắt buộc phải có mật khẩu ứng dụng (mặc định true). */
  requirePasswordForLock?: boolean
  /** Gọi khi app khởi động lại trong lúc trạng thái lưu là đang khóa (sau khi bị tắt ngang). */
  onTamperDetected?: (kind: 'killed' | 'console') => void
  onStateChanged?: () => void
  requestQuit?: () => void
  now?: () => number
  presenceHoldMs?: number
  tickIntervalMs?: number
  setIntervalFn?: (handler: () => void, ms: number) => NodeJS.Timeout
  clearIntervalFn?: (handle: NodeJS.Timeout) => void
}

type Phase = 'unlocked' | 'checking' | 'locked'
type UnlockMethod = 'app' | 'face' | 'exit' | 'emergency'

/**
 * Máy trạng thái khóa/mở khóa:
 * unlocked --(idle >= ngưỡng, có Face Lock)--> checking --(nhận diện đúng)--> unlocked (giữ chỗ 60s)
 *                                                        --(không khớp/hết giờ/lỗi camera)--> locked
 * unlocked --(idle >= ngưỡng, không Face Lock)--> locked
 * locked --(mật khẩu app / Windows / khuôn mặt đúng)--> unlocked
 *
 * Sau khi mở khóa, phải có ít nhất một thao tác (idle < 3 giây) trước khi tự khóa lại,
 * tránh vòng lặp khóa ngay lập tức khi người dùng vừa xác thực mà chưa di chuột.
 */
export class LockController {
  private phase: Phase = 'unlocked'
  private lockReason: 'idle' | 'manual' = 'manual'
  private lockedAt = ''
  private requireActivityToRearm = false
  private cooldownUntil = 0
  private presenceToken = 0
  private failedAttempts = 0
  private closeTriggeredThisLock = false
  private timer: NodeJS.Timeout | null = null
  private started = false
  private externalOverride: 'update' | 'uninstall' | null = null

  private readonly now: () => number
  private readonly presenceHoldMs: number
  private readonly tickIntervalMs: number
  private readonly setIntervalFn: (handler: () => void, ms: number) => NodeJS.Timeout
  private readonly clearIntervalFn: (handle: NodeJS.Timeout) => void

  constructor(private readonly deps: LockControllerDeps) {
    this.now = deps.now ?? (() => Date.now())
    this.presenceHoldMs = deps.presenceHoldMs ?? PRESENCE_HOLD_MS
    this.tickIntervalMs = deps.tickIntervalMs ?? 1000
    this.setIntervalFn = deps.setIntervalFn ?? ((handler, ms) => setInterval(handler, ms))
    this.clearIntervalFn = deps.clearIntervalFn ?? ((handle) => clearInterval(handle))
  }

  get isLocked(): boolean {
    return this.phase === 'locked'
  }

  get isCheckingPresence(): boolean {
    return this.phase === 'checking'
  }

  start(): void {
    if (this.started) return
    this.started = true
    // Khởi động lại sau khi bị tắt ngang trong lúc đang khóa: vào thẳng màn hình khóa.
    if (this.deps.lockState?.isLockedNow()) {
      this.deps.onTamperDetected?.('killed')
      this.enterLock('manual', undefined, true)
    }
    // Trạng thái khóa được lưu từ phiên trước (app chạy lại sau khi thoát êm hợp lệ) nhưng tiến trình
    // chính mới không khóa: xóa cờ cũ để guardian không hiểu nhầm và khóa phiên Windows oan.
    // Đánh dấu tamper='console' để guardian cũ (nếu còn) chỉ khởi động lại app, không khóa phiên Windows.
    if (this.phase !== 'locked' && this.deps.lockState?.isLockedNow()) {
      this.deps.lockState.markTamper?.('console')
      this.deps.lockState.setLocked(false)
    }
    this.timer = this.setIntervalFn(() => this.tick(), this.tickIntervalMs)
    this.tick()
  }

  /**
   * Người/nhân bản khác cố mở khóa bằng console hoặc tắt tiến trình khác khi đang khóa.
   * Không mở khóa — chỉ ghi nhận để thông báo cho người dùng thật.
   */
  flagExternalTamper(kind: 'console' | 'killed' = 'console'): void {
    this.deps.lockState?.markTamper?.(kind)
    this.deps.onTamperDetected?.(kind)
    this.deps.onStateChanged?.()
  }

  stop(): void {
    this.started = false
    if (this.timer) {
      this.clearIntervalFn(this.timer)
      this.timer = null
    }
    this.presenceToken += 1
    this.deps.presenceScanner.cancel()
  }

  /** Gọi mỗi giây (hoặc thủ công trong test) để đánh giá idle và chuyển trạng thái. */
  tick(now = this.now()): void {
    const settings = this.deps.settingsStore.get()

    if (this.phase === 'checking') {
      // Người dùng vừa quay lại (có input) hoặc tắt tự khóa/tạm dừng -> huỷ kiểm tra, không khóa.
      if (!this.isAutoLockActive(settings) || this.safeIdle() < settings.idleSeconds) {
        this.cancelPresenceCheck()
      }
      return
    }
    if (this.phase !== 'unlocked') return
    if (!this.isAutoLockActive(settings)) return

    const idle = this.safeIdle()
    if (this.requireActivityToRearm) {
      if (idle < ACTIVE_RESET_SECONDS) this.requireActivityToRearm = false
      return
    }
    if (idle < settings.idleSeconds) return
    if (now < this.cooldownUntil) return

    if (this.isFaceUsable(settings)) {
      this.beginPresenceCheck(settings.face.presenceTimeoutMs)
    } else {
      this.enterLock('idle')
    }
  }

  /** Khóa ngay theo yêu cầu người dùng (bỏ qua kiểm tra hiện diện). */
  lockNow(): void {
    if (this.phase === 'locked') {
      this.deps.lockUi.focus()
      return
    }
    // Chưa đặt mật khẩu ứng dụng thì không khóa để tránh tự khóa mình ngoài ý muốn.
    if (this.deps.requirePasswordForLock !== false && !this.deps.authService.hasAppPassword()) {
      return
    }
    this.enterLock('manual')
  }

  /** Dashboard/khay gọi khi thay đổi cấu hình để huỷ kiểm tra nếu cần. */
  notifySettingsChanged(): void {
    const settings = this.deps.settingsStore.get()
    if (this.phase === 'checking' && (!this.isAutoLockActive(settings) || !this.isFaceUsable(settings))) {
      this.cancelPresenceCheck()
    }
    this.deps.onStateChanged?.()
  }

  getLockInfo(primary: boolean, override: 'update' | 'uninstall' | null = null): LockInfo {
    this.externalOverride = override
    const settings = this.deps.settingsStore.get()
    const faceInfo = this.deps.faceService.getInfo()
    const faceEnabled = settings.face.enabled && faceInfo.enrolled
    const appPasswordAvailable = this.deps.authService.hasAppPassword()
    return {
      locked: this.phase === 'locked',
      lockReason: this.lockReason,
      lockedAt: this.lockedAt,
      faceEnabled,
      faceEnrolled: faceInfo.enrolled,
      appPasswordAvailable,
      accountName: this.deps.accountName,
      machineName: this.deps.machineName,
      primary,
      override: this.externalOverride,
      emergencyExitWithoutAuth: !faceEnabled && !appPasswordAvailable
    }
  }

  /** Xác thực bằng mật khẩu (ứng dụng hoặc Windows) để mở khóa hoặc thoát ứng dụng. */
  async submitPassword(password: string, mode: AuthMode | string, intent: UnlockIntent): Promise<UnlockAttemptResult> {
    if (mode !== 'app') {
      return { ok: false, error: 'Phương thức xác thực không hợp lệ.' }
    }
    if (this.phase !== 'locked') {
      return { ok: false, error: 'Màn hình hiện không ở trạng thái khóa.' }
    }
    if (typeof password !== 'string' || password.length === 0) {
      return { ok: false, error: 'Vui lòng nhập mật khẩu.', attempts: this.failedAttempts, remainingBeforeClose: this.remainingBeforeClose() }
    }
    if (password.length > MAX_PASSWORD_LENGTH) {
      return { ok: false, error: 'Mật khẩu quá dài.', attempts: this.failedAttempts, remainingBeforeClose: this.remainingBeforeClose() }
    }

    const result = await this.deps.authService.verifyCredential(mode, password)
    if (this.phase !== 'locked') {
      // Một cửa sổ khác (hoặc khuôn mặt) đã mở khóa trong lúc đang xác thực.
      return { ok: false, error: 'Màn hình đã được mở khóa.' }
    }

    if (result.ok) {
      if (intent === 'exit') {
        this.unlockInternal('exit')
        this.deps.requestQuit?.()
      } else {
        this.unlockInternal(mode)
      }
      return { ok: true }
    }

    if (result.error === 'unavailable') {
      // Không thể xác thực (kho mã hoá tạm lỗi) không tính là nhập sai mật khẩu.
      return {
        ok: false,
        error: 'Không thể xác thực mật khẩu ứng dụng lúc này.',
        attempts: this.failedAttempts,
        remainingBeforeClose: this.remainingBeforeClose()
      }
    }

    this.failedAttempts += 1
    let closedApps: string[] | undefined
    let notice: string | undefined

    const settings = this.deps.settingsStore.get()
    const shouldTriggerClose =
      settings.lock.closeSensitiveOnFailEnabled &&
      !this.closeTriggeredThisLock &&
      this.failedAttempts >= settings.lock.failedAttemptsThreshold

    if (shouldTriggerClose) {
      // Đánh dấu trước khi await để nhiều yêu cầu đồng thời không kích hoạt đóng app hai lần.
      this.closeTriggeredThisLock = true
      let closeResult: CloseSensitiveResult = { attempted: [], closed: [] }
      if (this.deps.closeSensitiveApps) {
        try {
          closeResult = await this.deps.closeSensitiveApps()
        } catch {
          closeResult = { attempted: [], closed: [], error: 'Không đóng được ứng dụng nhạy cảm.' }
        }
      }
      closedApps = closeResult.closed
      const threshold = settings.lock.failedAttemptsThreshold
      if (closeResult.closed.length > 0) {
        notice = `Đã đóng mềm ứng dụng nhạy cảm trong whitelist: ${closeResult.closed.join(', ')}.`
      } else if (closeResult.attempted.length > 0) {
        notice = `Đã đạt ${threshold} lần nhập sai; ứng dụng nhạy cảm không phản hồi lệnh đóng mềm: ${closeResult.attempted.join(', ')}.`
      } else if (closeResult.error) {
        notice = `Đã đạt ${threshold} lần nhập sai nhưng không thể đóng ứng dụng nhạy cảm: ${closeResult.error}`
      } else {
        notice = `Đã đạt ${threshold} lần nhập sai; không có ứng dụng nhạy cảm nào trong whitelist đang chạy.`
      }
      this.deps.activityLog.append({
        type: 'security',
        level: 'warning',
        title: 'Kích hoạt đóng ứng dụng nhạy cảm sau nhập sai mật khẩu',
        detail: notice
      })
    }

    return {
      ok: false,
      error: 'Mật khẩu ứng dụng không đúng.',
      attempts: this.failedAttempts,
      remainingBeforeClose: this.remainingBeforeClose(),
      closedApps,
      notice
    }
  }

  /** Gọi từ lock overlay khi cửa sổ chính nhận diện được khuôn mặt. */
  verifyFaceFromLock(descriptor: unknown): FaceVerifyResult {
    if (this.phase !== 'locked') return { matched: false }
    const settings = this.deps.settingsStore.get()
    if (!this.isFaceUsable(settings)) return { matched: false }
    const result = this.deps.faceService.verify(descriptor, settings.face.threshold)
    if (result.matched) this.unlockInternal('face')
    return result
  }

  /** Thoát khẩn cấp không cần xác thực, chỉ khả dụng khi không còn phương thức xác thực nào. */
  emergencyExitWithoutAuth(): boolean {
    if (this.phase !== 'locked') return false
    if (!this.getLockInfo(true).emergencyExitWithoutAuth) return false
    this.unlockInternal('emergency')
    this.deps.requestQuit?.()
    return true
  }

  // ----- Nội bộ -----

  private isAutoLockActive(settings: ReturnType<SettingsStore['get']>): boolean {
    if (!settings.autoLockEnabled || settings.paused) return false
    // Bắt buộc có mật khẩu ứng dụng trước khi tự động khóa (không còn mật khẩu Windows dự phòng).
    if (this.deps.requirePasswordForLock !== false && !this.deps.authService.hasAppPassword()) return false
    return true
  }

  private isFaceUsable(settings: ReturnType<SettingsStore['get']>): boolean {
    return settings.face.enabled && this.deps.faceService.getInfo().enrolled
  }

  private safeIdle(): number {
    try {
      const value = this.deps.idleProvider()
      return Number.isFinite(value) && value > 0 ? value : 0
    } catch {
      return 0
    }
  }

  private remainingBeforeClose(): number | null {
    const settings = this.deps.settingsStore.get()
    if (!settings.lock.closeSensitiveOnFailEnabled || this.closeTriggeredThisLock) return null
    return Math.max(0, settings.lock.failedAttemptsThreshold - this.failedAttempts)
  }

  private beginPresenceCheck(timeoutMs: number): void {
    this.presenceToken += 1
    const token = this.presenceToken
    this.phase = 'checking'
    this.deps.onStateChanged?.()
    void Promise.resolve()
      .then(() => this.deps.presenceScanner.scan(timeoutMs))
      .then((result) => this.handlePresenceResult(token, result))
      .catch(() => this.handlePresenceResult(token, { id: '', matched: false, reason: 'error' }))
  }

  private handlePresenceResult(token: number, result: PresenceScanResult): void {
    if (token !== this.presenceToken || this.phase !== 'checking') return
    if (result.matched) {
      this.phase = 'unlocked'
      this.cooldownUntil = this.now() + this.presenceHoldMs
      this.deps.onStateChanged?.()
      return
    }
    if (result.reason === 'cancelled') {
      this.phase = 'unlocked'
      this.deps.onStateChanged?.()
      return
    }
    // Người dùng có thể vừa quay lại đúng lúc scanner hết giờ nhưng tick 1 giây chưa kịp huỷ.
    const settings = this.deps.settingsStore.get()
    if (!this.isAutoLockActive(settings) || this.safeIdle() < settings.idleSeconds) {
      this.phase = 'unlocked'
      this.deps.onStateChanged?.()
      return
    }
    this.enterLock('idle', result.reason)
  }

  private cancelPresenceCheck(): void {
    if (this.phase !== 'checking') return
    this.presenceToken += 1
    this.phase = 'unlocked'
    this.deps.presenceScanner.cancel()
    this.deps.onStateChanged?.()
  }

  private enterLock(reason: 'idle' | 'manual', presenceReason?: string, restored = false): void {
    if (this.phase === 'locked') {
      this.deps.lockUi.focus()
      return
    }
    this.presenceToken += 1
    if (this.phase === 'checking') this.deps.presenceScanner.cancel()
    this.phase = 'locked'
    this.lockReason = reason
    this.lockedAt = new Date(this.now()).toISOString()
    this.deps.lockState?.setLocked(true)
    this.failedAttempts = 0
    this.closeTriggeredThisLock = false
    this.requireActivityToRearm = true
    this.cooldownUntil = 0

    try {
      this.deps.lockUi.open()
    } catch {
      // Không mở được overlay: quay lại trạng thái mở khóa và thử lại ở tick kế tiếp
      // thay vì kẹt ở trạng thái "đã khóa" ảo.
      this.phase = 'unlocked'
      this.requireActivityToRearm = false
      this.presenceToken += 1
      this.deps.activityLog.append({
        type: 'lock',
        level: 'critical',
        title: 'Không mở được lớp khóa màn hình',
        detail: 'Cửa sổ khóa không thể khởi tạo. Ứng dụng vẫn tiếp tục chạy và sẽ thử lại ở chu kỳ sau.'
      })
      this.deps.onStateChanged?.()
      return
    }

    const settings = this.deps.settingsStore.get()
    if (restored) {
      this.deps.activityLog.append({
        type: 'lock',
        level: 'warning',
        title: 'Đã khôi phục màn hình khóa',
        detail: 'Ứng dụng khởi động lại trong lúc màn hình đang khóa (ví dụ bị tắt ngang hoặc vừa cập nhật). Màn hình khóa được giữ nguyên và cần xác thực để tiếp tục.'
      })
    } else if (reason === 'manual') {
      this.deps.activityLog.append({
        type: 'lock',
        level: 'info',
        title: 'Đã khóa màn hình theo yêu cầu',
        detail: 'Người dùng chọn "Khóa ngay". Cần xác thực để mở khóa.'
      })
    } else {
      const minutes = Math.round((settings.idleSeconds / 60) * 10) / 10
      const reasonText =
        presenceReason === 'no-camera'
          ? 'Không truy cập được camera.'
          : presenceReason === 'model-error'
            ? 'Không tải được model nhận diện khuôn mặt.'
            : presenceReason === 'timeout'
              ? 'Không nhận diện được chủ máy qua khuôn mặt trong thời gian cho phép.'
              : presenceReason === 'error'
                ? 'Không kiểm tra được khuôn mặt.'
                : 'Face Lock tắt hoặc chưa đăng ký khuôn mặt.'
      this.deps.activityLog.append({
        type: 'lock',
        level: 'info',
        title: 'Đã khóa màn hình do không hoạt động',
        detail: `Không có thao tác chuột/bàn phím trong ${minutes} phút. ${reasonText}`.trim()
      })
    }
    this.deps.onStateChanged?.()
  }

  private unlockInternal(method: UnlockMethod): void {
    if (this.phase !== 'locked') return
    this.phase = 'unlocked'
    this.deps.lockState?.setLocked(false)
    this.presenceToken += 1
    this.requireActivityToRearm = true
    this.cooldownUntil = 0
    this.failedAttempts = 0
    this.closeTriggeredThisLock = false
    try {
      this.deps.lockUi.close()
    } catch {
      // bỏ qua, trạng thái đã được mở
    }

    const title =
      method === 'app'
        ? 'Đã mở khóa bằng mật khẩu ứng dụng'
        : method === 'face'
          ? 'Đã mở khóa bằng khuôn mặt'
          : method === 'exit'
            ? 'Đã mở khóa và thoát Privacy Guard'
            : 'Đã thoát khẩn cấp khỏi màn hình khóa'
    const detail =
      method === 'app'
        ? 'Xác thực thành công bằng mật khẩu ứng dụng đã đặt.'
        : method === 'face'
          ? 'Nhận diện khuôn mặt cục bộ thành công.'
          : method === 'exit'
            ? 'Người dùng xác thực thành công và chọn thoát ứng dụng.'
            : 'Không còn phương thức xác thực khả dụng nên lối thoát khẩn cấp được kích hoạt.'
    this.deps.activityLog.append({
      type: 'unlock',
      level: 'success',
      title,
      detail
    })
    this.deps.onStateChanged?.()
  }
}
