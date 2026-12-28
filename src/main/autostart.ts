import { app } from 'electron'

/**
 * Đăng ký khởi động cùng Windows bằng API chuẩn của Electron (registry Run của người dùng).
 * Mục này hiển thị công khai trong Windows Settings > Apps > Startup và Task Manager > Startup apps.
 * Không dùng Task Scheduler ẩn, không chống tắt, không cần quyền admin.
 */
function loginItemOptions(): { path: string; args: string[] } {
  if (app.isPackaged) {
    return { path: process.execPath, args: ['--hidden'] }
  }
  // Khi chạy dev: electron.exe <project> --hidden
  return { path: process.execPath, args: [app.getAppPath(), '--hidden'] }
}

export function isAutoStartEnabled(): boolean {
  if (process.platform !== 'win32') return false
  try {
    const { path, args } = loginItemOptions()
    return app.getLoginItemSettings({ path, args }).openAtLogin
  } catch {
    return false
  }
}

export function setAutoStartEnabled(enabled: boolean): boolean {
  if (process.platform !== 'win32') return false
  const { path, args } = loginItemOptions()
  app.setLoginItemSettings({
    openAtLogin: enabled,
    enabled,
    path,
    args
  })
  return isAutoStartEnabled()
}
