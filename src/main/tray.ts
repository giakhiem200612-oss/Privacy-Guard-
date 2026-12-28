import { Menu, Tray, nativeImage, type MenuItemConstructorOptions } from 'electron'
import type { AppStateSnapshot } from '../shared/types'

export interface TrayCallbacks {
  onOpen: () => void
  onOpenAlerts: () => void
  onLockNow: () => void
  onTogglePause: () => void
  onScanNow: () => void
  onQuit: () => void
}

export interface TrayIcons {
  active: string
  paused: string
  alert: string
}

/** Icon khay luôn hiển thị; menu cho phép mở, khóa, tạm dừng, quét và thoát bình thường. */
export class TrayManager {
  private readonly tray: Tray
  private currentIcon: 'active' | 'paused' | 'alert' | null = null

  constructor(
    private readonly icons: TrayIcons,
    private readonly callbacks: TrayCallbacks
  ) {
    this.tray = new Tray(nativeImage.createFromPath(icons.active))
    this.tray.setToolTip('Privacy Guard')
    this.tray.on('click', () => this.callbacks.onOpen())
    this.tray.on('double-click', () => this.callbacks.onOpen())
  }

  update(state: AppStateSnapshot): void {
    const alertCount = state.activeAlerts.length
    const iconKind: 'active' | 'paused' | 'alert' = state.settings.paused ? 'paused' : alertCount > 0 ? 'alert' : 'active'
    if (iconKind !== this.currentIcon) {
      this.currentIcon = iconKind
      try {
        this.tray.setImage(nativeImage.createFromPath(this.icons[iconKind]))
      } catch {
        // bỏ qua lỗi đổi icon
      }
    }
    const statusText = state.status.locked
      ? 'Đang khóa màn hình'
      : state.settings.paused
        ? 'Tạm dừng bảo vệ'
        : 'Đang bảo vệ'
    this.tray.setToolTip(`Privacy Guard — ${statusText}${alertCount > 0 ? ` • ${alertCount} cảnh báo` : ''}`)

    const template: MenuItemConstructorOptions[] = [{ label: `Privacy Guard • ${statusText}`, enabled: false }]
    if (alertCount > 0) {
      template.push({ label: `${alertCount} cảnh báo đang chờ xử lý`, click: () => this.callbacks.onOpenAlerts() })
    }
    template.push(
      { type: 'separator' },
      { label: 'Mở bảng điều khiển', click: () => this.callbacks.onOpen() },
      { label: 'Khóa ngay', click: () => this.callbacks.onLockNow() },
      { label: 'Tạm dừng bảo vệ', type: 'checkbox', checked: state.settings.paused, click: () => this.callbacks.onTogglePause() },
      { label: 'Quét bảo mật ngay', click: () => this.callbacks.onScanNow() },
      { type: 'separator' },
      { label: 'Thoát Privacy Guard', click: () => this.callbacks.onQuit() }
    )
    this.tray.setContextMenu(Menu.buildFromTemplate(template))
  }

  /** Bong bóng thông báo hệ thống (khi cửa sổ ẩn xuống khay). */
  notify(title: string, content: string): void {
    try {
      this.tray.displayBalloon({ title: title.slice(0, 63), content: content.slice(0, 250), iconType: 'info' })
    } catch {
      // không bắt buộc
    }
  }

  destroy(): void {
    try {
      this.tray.destroy()
    } catch {
      // bỏ qua
    }
  }
}
