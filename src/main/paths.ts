import { app } from 'electron'
import { join } from 'node:path'

/** Đường dẫn tới thư mục resources đi kèm (dev: <project>/resources, packaged: resources/resources). */
export function resourcePath(...segments: string[]): string {
  const base = app.isPackaged ? join(process.resourcesPath, 'resources') : join(app.getAppPath(), 'resources')
  return join(base, ...segments)
}

export function userDataPath(...segments: string[]): string {
  return join(app.getPath('userData'), ...segments)
}

export const APP_DISPLAY_NAME = 'Privacy Guard'
export const APP_USER_MODEL_ID = 'com.privacyguard.app'
