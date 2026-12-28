import { existsSync, readFileSync, renameSync } from 'node:fs'
import { applySettingsPatch, createDefaultSettings, sanitizeSettings } from '../../shared/settings'
import type { Settings, WhitelistEntry } from '../../shared/types'
import { writeJsonAtomic } from '../utils/atomicFile'

/** Lưu cấu hình người dùng trong userData/settings.json (không chứa bí mật). */
export class SettingsStore {
  private data: Settings

  constructor(private readonly filePath: string) {
    this.data = createDefaultSettings()
  }

  load(nowIso = new Date().toISOString()): Settings {
    if (!existsSync(this.filePath)) {
      this.data = createDefaultSettings()
      this.persist()
      return this.get()
    }
    try {
      const raw: unknown = JSON.parse(readFileSync(this.filePath, 'utf8'))
      this.data = sanitizeSettings(raw, undefined, nowIso)
    } catch {
      // Giữ lại file lỗi để người dùng có thể kiểm tra, không âm thầm ghi đè mất dữ liệu.
      try {
        renameSync(this.filePath, `${this.filePath}.corrupt-${Date.now()}`)
      } catch {
        // bỏ qua
      }
      this.data = createDefaultSettings()
    }
    this.persist()
    return this.get()
  }

  get(): Settings {
    return JSON.parse(JSON.stringify(this.data)) as Settings
  }

  updatePatch(patch: unknown, nowIso = new Date().toISOString()): Settings {
    this.data = applySettingsPatch(this.data, patch, nowIso)
    this.persist()
    return this.get()
  }

  setWhitelist(whitelist: WhitelistEntry[]): Settings {
    this.data = sanitizeSettings({ ...this.data, whitelist }, this.data)
    this.persist()
    return this.get()
  }

  private persist(): void {
    writeJsonAtomic(this.filePath, this.data)
  }
}
