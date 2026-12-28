import { app, BrowserWindow, globalShortcut, screen, type Display, type Input } from 'electron'
import { rendererUrl } from './windowUrls'

interface LockEntry {
  win: BrowserWindow
  displayId: number
  primary: boolean
}

/**
 * Tổ hợp phím bị nuốt trong lúc khóa để overlay không bị đẩy lùi.
 * KHÔNG bao giờ chặn Ctrl+Alt+Del (Windows luôn xử lý ở cấp hệ điều hành) và không cài hook bàn phím.
 */
const BLOCKED_ACCELERATORS = [
  'Alt+Tab',
  'Alt+Shift+Tab',
  'Alt+Escape',
  'Alt+F4',
  'Super',
  'Super+D',
  'Super+E',
  'Super+Tab',
  'Super+Left',
  'Super+Right',
  'Control+Escape'
]

function shouldBlockInput(input: Input): boolean {
  if (input.type !== 'keyDown') return false
  const key = input.key
  const lower = key.toLowerCase()
  const ctrl = input.control || input.meta
  if (key === 'F5' || key === 'F11' || key === 'F12') return true
  if (ctrl && ['r', 'w', 'q', 'p', 's', 'f', 'u', 'j'].includes(lower)) return true
  if (ctrl && input.shift && ['i', 'j', 'c'].includes(lower)) return true
  if (input.alt && key === 'F4') return true
  return false
}

/**
 * Quản lý các cửa sổ Lock Overlay (mỗi màn hình một overlay) và các phím tắt toàn cục bị chặn.
 * - Cửa sổ luôn on-top mức screen-saver, toàn màn hình, không cho đóng bằng nút/Alt+F4.
 * - Không ẩn tiến trình: icon khay hệ thống luôn hiển thị, Task Manager vẫn thấy Privacy Guard.
 * - Khi renderer lỗi, overlay được tạo lại; khi mở khóa, mọi cửa sổ bị hủy và phím tắt được nhả.
 */
export class LockWindowManager {
  private entries: LockEntry[] = []
  private allowClose = false
  private closing = false
  private registeredShortcuts: string[] = []
  private lastFocused: BrowserWindow | null = null
  private refocusTimer: NodeJS.Timeout | null = null

  constructor(
    private readonly preloadPath: string,
    private readonly iconPath: string
  ) {}

  isOpen(): boolean {
    return this.entries.length > 0
  }

  getWindowCount(): number {
    return this.entries.length
  }

  getPrimaryWindow(): BrowserWindow | null {
    const primary = this.entries.find((entry) => entry.primary && !entry.win.isDestroyed())
    return primary?.win ?? null
  }

  isLockSender(webContentsId: number): boolean {
    return this.entries.some((entry) => !entry.win.isDestroyed() && entry.win.webContents.id === webContentsId)
  }

  isPrimarySender(webContentsId: number): boolean {
    const primary = this.entries.find((entry) => entry.primary && !entry.win.isDestroyed())
    return primary?.win.webContents.id === webContentsId
  }

  /** Mở overlay trên tất cả màn hình. Nếu đã mở thì chỉ đưa lên trước. */
  open(): void {
    if (this.isOpen()) {
      this.focusPrimary()
      return
    }
    this.allowClose = false
    this.closing = false
    this.lastFocused = null
    this.registerShortcuts()

    const primary = screen.getPrimaryDisplay()
    const all = screen.getAllDisplays()
    const ordered: Display[] = [primary, ...all.filter((display) => display.id !== primary.id)]
    for (const [index, display] of ordered.entries()) {
      this.createWindow(display, index === 0)
    }
    this.entries.sort((a, b) => Number(b.primary) - Number(a.primary))
  }

  focus(): void {
    if (this.closing || this.entries.length === 0) return
    const target =
      this.lastFocused && !this.lastFocused.isDestroyed()
        ? this.lastFocused
        : (this.entries.find((entry) => entry.primary) ?? this.entries[0]).win
    if (target.isDestroyed()) return
    target.setAlwaysOnTop(true, 'screen-saver')
    if (!target.isVisible()) target.show()
    target.moveTop()
    target.focus()
  }

  /** Hủy toàn bộ overlay (chỉ gọi khi đã xác thực mở khóa hoặc thoát ứng dụng). */
  close(): void {
    if (this.entries.length === 0 && !this.isOpen()) {
      this.unregisterShortcuts()
      return
    }
    this.allowClose = true
    this.closing = true
    if (this.refocusTimer) {
      clearTimeout(this.refocusTimer)
      this.refocusTimer = null
    }
    this.unregisterShortcuts()
    const windows = this.entries.map((entry) => entry.win)
    this.entries = []
    this.lastFocused = null
    for (const win of windows) {
      if (win.isDestroyed()) continue
      try {
        win.destroy()
      } catch {
        // bỏ qua
      }
    }
    this.closing = false
  }

  private createWindow(display: Display, primary: boolean): void {
    const { x, y, width, height } = display.bounds
    const win = new BrowserWindow({
      x,
      y,
      width,
      height,
      frame: false,
      show: false,
      fullscreen: true,
      alwaysOnTop: true,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: true,
      skipTaskbar: false,
      backgroundColor: '#06131A',
      title: primary ? 'Privacy Guard — Đang khóa màn hình' : 'Privacy Guard',
      icon: this.iconPath,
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

    const entry: LockEntry = { win, displayId: display.id, primary }
    this.entries.push(entry)
    win.setMenu(null)
    win.setAlwaysOnTop(true, 'screen-saver')

    win.once('ready-to-show', () => {
      if (this.closing || this.allowClose || win.isDestroyed()) return
      win.setAlwaysOnTop(true, 'screen-saver')
      win.setFullScreen(true)
      win.show()
      win.moveTop()
      win.focus()
    })

    win.on('focus', () => {
      this.lastFocused = win
    })
    win.on('blur', () => {
      this.scheduleRefocus()
    })
    win.on('close', (event) => {
      if (!this.allowClose) event.preventDefault()
    })
    win.on('leave-full-screen', () => {
      if (this.allowClose || win.isDestroyed()) return
      setTimeout(() => {
        if (!this.allowClose && !win.isDestroyed() && !win.isFullScreen()) {
          win.setFullScreen(true)
          win.focus()
        }
      }, 80)
    })
    win.on('minimize', () => {
      if (this.allowClose || win.isDestroyed()) return
      win.restore()
      win.focus()
    })
    win.on('closed', () => {
      this.entries = this.entries.filter((item) => item.win !== win)
      if (this.lastFocused === win) this.lastFocused = null
    })

    win.webContents.on('before-input-event', (event, input) => {
      if (shouldBlockInput(input)) event.preventDefault()
    })

    win.webContents.on('render-process-gone', (_event, details) => {
      if (this.closing || this.allowClose || details.reason === 'clean-exit') return
      const displayToUse = screen.getAllDisplays().find((item) => item.id === entry.displayId) ?? screen.getPrimaryDisplay()
      // Hủy entry cũ trước khi tạo lại để tránh vòng lặp sự kiện.
      this.entries = this.entries.filter((item) => item !== entry)
      try {
        if (!win.isDestroyed()) win.destroy()
      } catch {
        // bỏ qua
      }
      if (this.allowClose || this.closing) return
      this.createWindow(displayToUse, primary)
      this.entries.sort((a, b) => Number(b.primary) - Number(a.primary))
      this.scheduleRefocus(250)
    })

    void win.loadURL(rendererUrl('lock.html', primary ? '?primary=1' : '?primary=0')).catch(() => {
      // Lỗi tải trang sẽ được xử lý bởi render-process-gone hoặc lần mở sau.
    })
  }

  private scheduleRefocus(delayMs = 70): void {
    if (this.refocusTimer) clearTimeout(this.refocusTimer)
    this.refocusTimer = setTimeout(() => {
      this.refocusTimer = null
      if (this.allowClose || this.closing) return
      const focused = this.entries.some((entry) => !entry.win.isDestroyed() && entry.win.isFocused())
      if (!focused) this.focus()
      else {
        // Đảm bảo mọi overlay vẫn ở lớp trên cùng.
        for (const entry of this.entries) {
          if (!entry.win.isDestroyed()) entry.win.setAlwaysOnTop(true, 'screen-saver')
        }
      }
    }, delayMs)
  }

  private focusPrimary(): void {
    const primary = this.entries.find((entry) => entry.primary) ?? this.entries[0]
    if (!primary || primary.win.isDestroyed()) return
    primary.win.show()
    primary.win.moveTop()
    primary.win.focus()
  }

  private registerShortcuts(): void {
    this.unregisterShortcuts()
    for (const accelerator of BLOCKED_ACCELERATORS) {
      try {
        if (globalShortcut.register(accelerator, () => undefined)) {
          this.registeredShortcuts.push(accelerator)
        }
      } catch {
        // Một số tổ hợp bị hệ điều hành giữ riêng; bỏ qua, không làm hỏng luồng khóa.
      }
    }
  }

  private unregisterShortcuts(): void {
    for (const accelerator of this.registeredShortcuts) {
      try {
        globalShortcut.unregister(accelerator)
      } catch {
        // bỏ qua
      }
    }
    this.registeredShortcuts = []
  }
}
