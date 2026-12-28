import type { ActiveCapabilityApp } from '../../shared/types'
import { parseJsonOutput, runPowerShellFile, type PowerShellResult } from '../utils/powershell'
import { ActivityLog } from './activityLog'
import { AlertManager } from './alertManager'
import {
  capabilityFindingDraft,
  findUnknownCapabilityApps,
  parseCapabilityOutput
} from './capabilityAccess'
import { SettingsStore } from './settingsStore'

const PREFIXES = ['camera:', 'microphone:'] as const

export type CapabilityPowerShellRunner = (
  scriptPath: string,
  options?: { timeoutMs?: number }
) => Promise<PowerShellResult>

/** Tạo hàm đọc registry CapabilityAccessManager qua helper PowerShell cố định. */
export function createCapabilityLister(
  scriptPath: string,
  runner: CapabilityPowerShellRunner = runPowerShellFile
): () => Promise<ActiveCapabilityApp[]> {
  return async () => {
    const result = await runner(scriptPath, { timeoutMs: 20_000 })
    if (!result.ok) throw new Error(result.error || result.stderr || 'Không chạy được helper camera/mic.')
    if (parseJsonOutput<unknown>(result.stdout) === null) {
      throw new Error('Helper camera/mic trả dữ liệu không hợp lệ.')
    }
    return parseCapabilityOutput(result.stdout)
  }
}

export interface CameraMicWatcherDeps {
  settingsStore: SettingsStore
  activityLog: ActivityLog
  alerts: AlertManager
  listActive: () => Promise<ActiveCapabilityApp[]>
  onStateChanged?: () => void
  now?: () => Date
}

/**
 * Theo dõi ứng dụng đang truy cập camera/micro (chỉ đọc registry, chỉ cảnh báo).
 * Không chặn, không đóng, không can thiệp bất kỳ ứng dụng nào.
 */
export class CameraMicWatcher {
  private timer: NodeJS.Timeout | null = null
  private scanning = false
  private generation = 0
  private lastErrorLogMs = 0
  private stopped = false

  lastScanAt: string | null = null

  constructor(private readonly deps: CameraMicWatcherDeps) {}

  get isScanning(): boolean {
    return this.scanning
  }

  /** Lên lịch lại theo cấu hình hiện tại. immediate=true: quét sớm (ví dụ sau khi đổi whitelist). */
  refreshSchedule(immediate = false): void {
    this.generation += 1
    this.clearTimer()
    if (this.stopped) return
    const settings = this.deps.settingsStore.get()
    if (!settings.security.cameraMicWatchEnabled) {
      this.deps.alerts.clearByPrefix(PREFIXES)
      this.deps.onStateChanged?.()
      return
    }
    if (settings.paused) {
      this.deps.onStateChanged?.()
      return
    }
    const delay = immediate ? 350 : settings.security.cameraMicIntervalSeconds * 1000
    this.scheduleNext(delay)
    this.deps.onStateChanged?.()
  }

  /** Quét ngay (nút "Quét ngay" hoặc timer). Không chạy chồng lên nhau. */
  async scanNow(): Promise<void> {
    if (this.scanning || this.stopped) return
    const settingsAtStart = this.deps.settingsStore.get()
    if (!settingsAtStart.security.cameraMicWatchEnabled) return

    this.clearTimer()
    const generation = this.generation
    this.scanning = true
    this.deps.onStateChanged?.()
    try {
      let active: ActiveCapabilityApp[]
      try {
        active = await this.deps.listActive()
      } catch {
        this.logErrorThrottled('Không đọc được trạng thái truy cập camera/micro từ Windows.')
        return
      }
      if (generation !== this.generation) return

      const settings = this.deps.settingsStore.get()
      if (!settings.security.cameraMicWatchEnabled) {
        this.deps.alerts.clearByPrefix(PREFIXES)
        return
      }
      this.lastScanAt = (this.deps.now?.() ?? new Date()).toISOString()

      const unknown = findUnknownCapabilityApps(active, settings.whitelist)
      const activeIds = new Set<string>()
      for (const app of unknown) {
        const draft = capabilityFindingDraft(app)
        activeIds.add(draft.id)
        this.deps.alerts.report(draft)
      }
      this.deps.alerts.resolveMissing(PREFIXES, activeIds)
    } finally {
      this.scanning = false
      this.deps.onStateChanged?.()
      if (generation === this.generation) this.scheduleFromSettings()
    }
  }

  stop(): void {
    this.stopped = true
    this.generation += 1
    this.clearTimer()
  }

  private scheduleFromSettings(): void {
    if (this.stopped) return
    const settings = this.deps.settingsStore.get()
    if (!settings.security.cameraMicWatchEnabled || settings.paused) return
    this.scheduleNext(settings.security.cameraMicIntervalSeconds * 1000)
  }

  private scheduleNext(delayMs: number): void {
    this.clearTimer()
    this.timer = setTimeout(() => {
      this.timer = null
      void this.scanNow()
    }, Math.max(100, delayMs))
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  private logErrorThrottled(detail: string): void {
    const now = Date.now()
    if (now - this.lastErrorLogMs < 5 * 60 * 1000) return
    this.lastErrorLogMs = now
    this.deps.activityLog.append({
      type: 'privacy',
      level: 'warning',
      title: 'Không quét được camera/micro',
      detail
    })
  }
}
