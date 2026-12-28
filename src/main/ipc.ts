import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { PrivacyGuardApplication } from './application'

/** Đăng ký toàn bộ IPC handler. Mỗi handler đều kiểm tra loại cửa sổ gửi yêu cầu. */
export function registerIpcHandlers(app: PrivacyGuardApplication): void {
  const dashboard = (event: IpcMainInvokeEvent): boolean => app.isDashboardSender(event.sender.id)
  const lock = (event: IpcMainInvokeEvent): boolean => app.isLockSender(event.sender.id)

  const handle = (
    channel: string,
    guard: (event: IpcMainInvokeEvent) => boolean,
    handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
  ): void => {
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      if (!guard(event)) throw new Error('Yêu cầu không được phép từ cửa sổ này.')
      return handler(event, ...args)
    })
  }

  const requireDashboardWindow = () => {
    const win = app.getDashboardWindow()
    if (!win || win.isDestroyed()) throw new Error('Cửa sổ bảng điều khiển không khả dụng.')
    return win
  }

  handle('app:get-dashboard', dashboard, () => app.getDashboardData())
  handle('settings:update', dashboard, (_e, patch) => app.updateSettings(patch))
  handle('app:set-auto-start', dashboard, (_e, enabled) => app.setAutoStart(Boolean(enabled)))
  handle('password:set', dashboard, (_e, input) => app.setAppPassword(input as { currentPassword?: string; newPassword: string }))
  handle('password:remove', dashboard, (_e, input) => app.removeAppPassword(input as { currentPassword: string }))
  handle('face:enroll', dashboard, (_e, input) => app.enrollFace(input as { descriptors: number[][]; model: string }))
  handle('face:remove', dashboard, () => app.removeFace())
  handle('vt:set-key', dashboard, (_e, input) => app.setVirusTotalKey(input as { apiKey: string }))
  handle('vt:clear-key', dashboard, () => app.clearVirusTotalKey())
  handle('whitelist:add', dashboard, (_e, input) => app.addWhitelist(input as { name: string; sensitive: boolean }))
  handle('whitelist:remove', dashboard, (_e, name) => app.removeWhitelist(String(name ?? '')))
  handle('whitelist:set-sensitive', dashboard, (_e, input) => app.setWhitelistSensitive(input as { name: string; sensitive: boolean }))
  handle('alerts:dismiss', dashboard, (_e, id) => app.dismissAlert(String(id ?? '')))
  handle('alerts:whitelist', dashboard, (_e, input) => app.whitelistAlert(input as { id: string; sensitive: boolean }))
  handle('scan:now', dashboard, () => app.scanNow())
  handle('activity:list', dashboard, (_e, limit) => app.listActivity(typeof limit === 'number' ? limit : undefined))
  handle('activity:clear', dashboard, () => app.clearActivity())
  handle('app:open-task-manager', dashboard, () => app.openTaskManager())
  handle('app:lock-now', dashboard, () => app.lockNow())
  handle('app:quit', dashboard, () => app.quitApp())

  handle('window:minimize', dashboard, () => requireDashboardWindow().minimize())
  handle('window:toggle-maximize', dashboard, () => {
    const win = requireDashboardWindow()
    if (win.isMaximized()) win.unmaximize()
    else win.maximize()
    return win.isMaximized()
  })
  handle('window:is-maximized', dashboard, () => requireDashboardWindow().isMaximized())
  handle('window:hide', dashboard, () => requireDashboardWindow().hide())

  // ----- Lock Overlay: chỉ chấp nhận từ cửa sổ khóa -----
  handle('lock:get-info', lock, (event) => app.getLockInfo(app.isLockPrimarySender(event.sender.id)))
  handle('lock:submit-unlock', lock, (_e, input) => app.submitUnlock(input))
  handle('lock:submit-face', lock, (_e, input) => app.submitLockFace(input))
  handle('lock:emergency-exit', lock, () => app.emergencyExitLock())

  // ----- Scanner ẩn: chỉ chấp nhận từ đúng webContents của scanner -----
  handle('scanner:check-face', (event) => app.isScannerSender(event.sender.id), (event, input) => app.scannerCheckFaceForSender(event.sender.id, input))

  ipcMain.removeAllListeners('scanner:ready')
  ipcMain.on('scanner:ready', (event) => {
    if (app.isScannerSender(event.sender.id)) app.scannerReady(event.sender.id)
  })
  ipcMain.removeAllListeners('scanner:result')
  ipcMain.on('scanner:result', (event, raw: unknown) => {
    if (app.isScannerSender(event.sender.id)) app.scannerResult(event.sender.id, raw)
  })
}
