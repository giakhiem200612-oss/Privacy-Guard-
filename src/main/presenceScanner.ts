import { randomUUID } from 'node:crypto'
import { app, BrowserWindow } from 'electron'
import type { PresenceScanRequest, PresenceScanResult } from '../shared/types'
import { rendererUrl } from './windowUrls'

const READY_TIMEOUT_MS = 20_000
const ALLOWED_REASONS: ReadonlySet<string> = new Set([
  'matched',
  'timeout',
  'no-camera',
  'model-error',
  'cancelled',
  'error',
  'shutdown'
])

interface PendingScan {
  id: string
  hardTimer: NodeJS.Timeout
  webContentsId: number
  resolve: (result: PresenceScanResult) => void
}

/**
 * Cửa sổ ẩn chạy model khuôn mặt để kiểm tra "chủ máy còn ngồi trước màn hình không?"
 * ngay khi vừa đủ ngưỡng idle. Nếu không nhận diện được trong thời gian cấu hình,
 * LockController mới mở overlay khóa màn hình.
 *
 * Cửa sổ này không bao giờ hiển thị, không nhận dữ liệu từ bên ngoài và bị hủy khi thoát app.
 */
export class PresenceScanner {
  private scannerWin: BrowserWindow | null = null
  private readyPromise: Promise<boolean> | null = null
  private readyResolve: ((ok: boolean) => void) | null = null
  private readyTimer: NodeJS.Timeout | null = null
  private pending: PendingScan | null = null
  private cancelEpoch = 0
  private disposed = false

  constructor(private readonly preloadPath: string) {}

  /** Khởi động sớm để nạp model và xin quyền camera trước khi cần (không chặn). */
  warmUp(): void {
    if (this.disposed) return
    void this.ensureReady().catch(() => undefined)
  }

  private ensureReady(): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false)
    if (this.scannerWin && !this.scannerWin.isDestroyed() && this.readyPromise) {
      return this.readyPromise
    }
    this.createScannerWindow()
    return this.readyPromise ?? Promise.resolve(false)
  }

  private createScannerWindow(): void {
    const win = new BrowserWindow({
      show: false,
      width: 640,
      height: 480,
      skipTaskbar: true,
      backgroundColor: '#000000',
      title: 'Privacy Guard — Face Scanner',
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
        devTools: !app.isPackaged,
        spellcheck: false
      }
    })
    this.scannerWin = win
    this.readyPromise = new Promise<boolean>((resolve) => {
      this.readyResolve = resolve
    })
    this.readyTimer = setTimeout(() => {
      if (this.scannerWin === win) this.resetWindow(win)
    }, READY_TIMEOUT_MS)

    win.webContents.on('render-process-gone', () => {
      this.resetWindow(win)
    })
    win.on('closed', () => {
      this.resetWindow(win)
    })
    void win.loadURL(rendererUrl('scanner.html')).catch(() => {
      this.resetWindow(win)
    })
  }

  /** Dọn cửa sổ scanner và đánh thức mọi promise đang chờ (không bao giờ treo vô hạn). */
  private resetWindow(win: BrowserWindow): void {
    if (this.scannerWin !== win) return
    this.scannerWin = null
    if (this.readyTimer) {
      clearTimeout(this.readyTimer)
      this.readyTimer = null
    }
    const readyResolve = this.readyResolve
    this.readyResolve = null
    this.readyPromise = null
    readyResolve?.(false)

    const pending = this.pending
    if (pending) {
      this.pending = null
      clearTimeout(pending.hardTimer)
      pending.resolve({ id: pending.id, matched: false, reason: 'error', message: 'Bộ quét khuôn mặt đã đóng.' })
    }
    try {
      win.removeAllListeners('closed')
      if (!win.isDestroyed()) win.destroy()
    } catch {
      // bỏ qua
    }
  }

  /** Kiểm tra webContents gửi sự kiện có đúng là cửa sổ scanner hiện tại không. */
  isScannerSender(senderId: number): boolean {
    return Boolean(this.scannerWin && !this.scannerWin.isDestroyed() && this.scannerWin.webContents.id === senderId)
  }

  /** IPC: scanner page báo đã sẵn sàng và bắt đầu lắng nghe yêu cầu. */
  handleReady(senderId: number): void {
    const win = this.scannerWin
    if (!win || win.isDestroyed() || win.webContents.id !== senderId) return
    if (this.readyTimer) {
      clearTimeout(this.readyTimer)
      this.readyTimer = null
    }
    const resolve = this.readyResolve
    this.readyResolve = null
    resolve?.(true)
  }

  /** IPC: scanner page gửi kết quả quét hiện diện. */
  handleResult(senderId: number, raw: unknown): void {
    const pending = this.pending
    const win = this.scannerWin
    if (!pending || !win || win.isDestroyed() || win.webContents.id !== senderId) return
    if (typeof raw !== 'object' || raw === null) return
    const data = raw as Record<string, unknown>
    if (data.id !== pending.id) return
    const reason = typeof data.reason === 'string' && ALLOWED_REASONS.has(data.reason) ? data.reason : 'error'
    const result: PresenceScanResult = {
      id: pending.id,
      matched: data.matched === true && reason === 'matched',
      reason: reason as PresenceScanResult['reason'],
      message: typeof data.message === 'string' ? data.message.slice(0, 240) : undefined
    }
    this.pending = null
    clearTimeout(pending.hardTimer)
    pending.resolve(result)
  }

  /**
   * Yêu cầu scanner kiểm tra hiện diện. Luôn resolve (không reject) với kết quả có cấu trúc.
   * timeoutMs là thời gian quét sau khi camera + model sẵn sàng; có thêm thời gian chờ khởi động.
   */
  async scan(timeoutMs: number): Promise<PresenceScanResult> {
    if (this.disposed) return { id: '', matched: false, reason: 'shutdown' }
    if (this.pending) this.cancel()
    else this.cancelEpoch += 1
    const epoch = this.cancelEpoch
    const id = randomUUID()

    const ready = await this.ensureReady()
    if (this.disposed) return { id, matched: false, reason: 'shutdown' }
    if (epoch !== this.cancelEpoch) return { id, matched: false, reason: 'cancelled' }
    const win = this.scannerWin
    if (!ready || !win || win.isDestroyed()) {
      return { id, matched: false, reason: 'error', message: 'Không khởi động được bộ quét khuôn mặt.' }
    }

    return new Promise<PresenceScanResult>((resolve) => {
      const hardTimer = setTimeout(() => {
        if (this.pending?.id !== id) return
        this.pending = null
        this.cancelEpoch += 1
        if (this.scannerWin && !this.scannerWin.isDestroyed()) {
          this.scannerWin.webContents.send('scanner:cancel')
        }
        resolve({ id, matched: false, reason: 'timeout', message: 'Bộ quét khuôn mặt không phản hồi.' })
      }, Math.max(5000, timeoutMs + 15_000))

      this.pending = { id, hardTimer, webContentsId: win.webContents.id, resolve }
      const request: PresenceScanRequest = { id, timeoutMs }
      win.webContents.send('scanner:scan-request', request)
    })
  }

  /** Huỷ lần quét đang chờ (ví dụ người dùng vừa có thao tác chuột/bàn phím). */
  cancel(): void {
    this.cancelEpoch += 1
    const pending = this.pending
    if (!pending) return
    this.pending = null
    clearTimeout(pending.hardTimer)
    if (this.scannerWin && !this.scannerWin.isDestroyed()) {
      this.scannerWin.webContents.send('scanner:cancel')
    }
    pending.resolve({ id: pending.id, matched: false, reason: 'cancelled' })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.cancel()
    const win = this.scannerWin
    if (win) this.resetWindow(win)
  }
}
