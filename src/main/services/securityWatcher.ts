import { statSync } from 'node:fs'
import type { FindingSeverity, LocalIocFile, LocalIocHash } from '../../shared/types'
import { ActivityLog } from './activityLog'
import { AlertManager } from './alertManager'
import {
  matchNameIocs,
  uniqueHashCandidates,
  type FindingDraft,
  type ProcessInfo
} from './iocMatcher'
import { SettingsStore } from './settingsStore'
import {
  VirusTotalClient,
  isVtDetection,
  vtSeverity,
  type VtLookupResult,
  type VtStats
} from './virusTotal'

const IOC_PREFIXES = ['ioc:', 'hash:', 'vt:'] as const
const VT_PREFIXES = ['vt:'] as const
const OWN_PROCESS_NAMES: ReadonlySet<string> = new Set([
  'privacy guard.exe',
  'privacyguard.exe',
  'electron.exe'
])

export interface FileSignature {
  size: number
  mtimeMs: number
}

export interface SecurityWatcherDeps {
  settingsStore: SettingsStore
  activityLog: ActivityLog
  alerts: AlertManager
  ioc: LocalIocFile
  listProcesses: () => Promise<ProcessInfo[]>
  hashFile: (path: string) => Promise<string | null>
  vtClient: VirusTotalClient
  getVirusTotalApiKey: () => string | null
  statFile?: (path: string) => FileSignature | null
  systemRoot?: string
  ownProcessNames?: ReadonlySet<string>
  onStateChanged?: () => void
  now?: () => Date
}

interface VtTracking {
  processName: string
  pid?: number
  path?: string | null
}

interface HashCacheEntry {
  size: number
  mtimeMs: number
  sha256: string | null
}

function defaultStatFile(filePath: string): FileSignature | null {
  try {
    const stat = statSync(filePath)
    if (!stat.isFile()) return null
    return { size: stat.size, mtimeMs: stat.mtimeMs }
  } catch {
    return null
  }
}

function isInsideWindowsDirectory(filePath: string, systemRoot: string): boolean {
  const normalized = filePath.replace(/\//g, '\\').toLowerCase()
  const root = systemRoot.replace(/\//g, '\\').toLowerCase().replace(/\\+$/, '')
  return normalized === root || normalized.startsWith(`${root}\\`)
}

function buildVtDraft(
  hash: string,
  stats: VtStats,
  processName: string,
  pid?: number,
  filePath?: string | null
): FindingDraft {
  return {
    id: `vt:${hash}`,
    source: 'virustotal',
    severity: vtSeverity(stats),
    title: `VirusTotal gắn cờ ${processName}: ${stats.malicious} engine độc hại`,
    detail:
      `SHA-256 ${hash} — ${stats.malicious} độc hại, ${stats.suspicious} đáng ngờ trên ${stats.total} engine. ` +
      'Chỉ hash được gửi tới VirusTotal, không gửi file. Đây là cảnh báo tham khảo, có thể có dương tính giả.',
    processName,
    pid,
    path: filePath ?? undefined
  }
}

/**
 * Quét tiến trình định kỳ:
 * - So khớp tên với IOC cục bộ (chỉ cảnh báo).
 * - So khớp SHA-256 với IOC cục bộ (nếu có).
 * - Tra cứu VirusTotal tuỳ chọn: chỉ gửi hash của tiến trình không whitelist,
 *   bỏ qua thư mục Windows và chính Privacy Guard; giới hạn 4 request/phút.
 * Tuyệt đối không kill/đóng tiến trình nào.
 */
export class SecurityWatcher {
  private timer: NodeJS.Timeout | null = null
  private scanning = false
  private generation = 0
  private stopped = false

  private readonly statFile: (path: string) => FileSignature | null
  private readonly systemRoot: string
  private readonly ownProcessNames: ReadonlySet<string>
  private readonly now: () => Date

  private readonly hashCache = new Map<string, HashCacheEntry>()
  private readonly localHashIocs = new Map<string, LocalIocHash>()
  private readonly vtFindings = new Map<string, VtTracking>()
  private readonly vtInFlight = new Set<string>()
  private lastProcesses: ProcessInfo[] = []

  private vtKeyInUse: string | null = null
  private vtEpoch = 0
  private vtAuthErrorEpoch = -1
  private lastVtErrorLogMs = 0
  private lastListErrorMs = 0

  lastScanAt: string | null = null

  constructor(private readonly deps: SecurityWatcherDeps) {
    this.statFile = deps.statFile ?? defaultStatFile
    this.systemRoot = deps.systemRoot ?? process.env.SystemRoot ?? 'C:\\Windows'
    this.ownProcessNames = deps.ownProcessNames ?? OWN_PROCESS_NAMES
    this.now = deps.now ?? (() => new Date())
    for (const hashIoc of deps.ioc.sha256) this.localHashIocs.set(hashIoc.sha256, hashIoc)
  }

  get isScanning(): boolean {
    return this.scanning
  }

  get isVtEnabled(): boolean {
    return this.vtKeyInUse !== null
  }

  /** Lên lịch lại theo cấu hình hiện tại; immediate=true để quét sớm (sau khi đổi cấu hình/whitelist). */
  refreshSchedule(immediate = false): void {
    this.generation += 1
    this.clearTimer()
    if (this.stopped) return
    const settings = this.deps.settingsStore.get()
    this.syncVtConfig()
    if (!settings.security.processScanEnabled) {
      this.vtFindings.clear()
      this.deps.alerts.clearByPrefix(IOC_PREFIXES)
      this.deps.onStateChanged?.()
      return
    }
    if (settings.paused) {
      this.deps.onStateChanged?.()
      return
    }
    const delay = immediate ? 500 : settings.security.processScanIntervalSeconds * 1000
    this.scheduleNext(delay)
    this.deps.onStateChanged?.()
  }

  /** Quét ngay lập tức (nút "Quét ngay" hoặc timer). Bỏ qua nếu đang quét. */
  async scanNow(): Promise<void> {
    if (this.scanning || this.stopped) return
    if (!this.deps.settingsStore.get().security.processScanEnabled) return

    this.clearTimer()
    const generation = this.generation
    this.scanning = true
    this.deps.onStateChanged?.()
    try {
      this.syncVtConfig()
      await this.runScan()
    } catch {
      this.logListErrorThrottled()
    } finally {
      this.scanning = false
      this.deps.onStateChanged?.()
      if (generation === this.generation) this.scheduleFromSettings()
    }
  }

  stop(): void {
    this.stopped = true
    this.generation += 1
    this.vtEpoch += 1
    this.clearTimer()
  }

  private async runScan(): Promise<void> {
    let processes: ProcessInfo[]
    try {
      processes = await this.deps.listProcesses()
    } catch {
      this.logListErrorThrottled()
      return
    }
    this.lastProcesses = processes
    this.lastScanAt = this.now().toISOString()

    const settings = this.deps.settingsStore.get()
    const whitelist = settings.whitelist
    const activeIds = new Set<string>()

    // 1) IOC theo tên tiến trình.
    for (const draft of matchNameIocs(processes, this.deps.ioc.processNames, whitelist)) {
      activeIds.add(draft.id)
      this.deps.alerts.report(draft)
    }

    // 2) IOC theo hash + VirusTotal (chỉ băm khi thực sự cần).
    const needHashes = this.localHashIocs.size > 0 || this.vtKeyInUse !== null
    if (needHashes) {
      const candidates = uniqueHashCandidates(processes, whitelist)
      const hashByPath = new Map<string, string | null>()
      for (const candidate of candidates) {
        if (!candidate.path) continue
        if (this.ownProcessNames.has(candidate.name)) continue
        if (this.stopped) return
        const key = candidate.path.toLowerCase()
        if (!hashByPath.has(key)) hashByPath.set(key, await this.getFileHash(candidate.path))
      }

      for (const candidate of candidates) {
        if (!candidate.path) continue
        if (this.ownProcessNames.has(candidate.name)) continue
        const hash = hashByPath.get(candidate.path.toLowerCase())
        if (!hash) continue

        const localIoc = this.localHashIocs.get(hash)
        if (localIoc) {
          const id = `hash:${hash}`
          activeIds.add(id)
          this.deps.alerts.report({
            id,
            source: 'process-ioc',
            severity: (localIoc.severity ?? 'critical') as FindingSeverity,
            title: `Tệp thực thi khớp hash IOC: ${candidate.name}`,
            detail:
              `${localIoc.category} — ${localIoc.description} SHA-256: ${hash}. ` +
              `Đường dẫn: ${candidate.path}. PID: ${candidate.pid}.`,
            processName: candidate.name,
            pid: candidate.pid,
            path: candidate.path
          })
          continue
        }

        if (this.vtKeyInUse !== null) this.considerVirusTotal(hash, candidate, activeIds)
      }
    }

    // 3) Dọn cảnh báo của tiến trình không còn chạy / đã được whitelist.
    const currentNames = new Set(processes.map((process) => process.name.toLowerCase()))
    const whitelistNames = new Set(whitelist.map((entry) => entry.name.toLowerCase()))
    for (const [id, tracked] of [...this.vtFindings]) {
      const name = tracked.processName.toLowerCase()
      if (!currentNames.has(name) || whitelistNames.has(name) || this.vtKeyInUse === null) {
        this.vtFindings.delete(id)
        continue
      }
      const hash = id.slice('vt:'.length)
      const cached = this.deps.vtClient.getCached(hash)
      if (!cached) {
        // Cache hết hạn và đang tra cứu lại: giữ cảnh báo cũ cho tới khi có kết quả mới.
        activeIds.add(id)
      } else if (cached.status === 'found' && isVtDetection(cached.stats)) {
        activeIds.add(id)
      } else {
        this.vtFindings.delete(id)
      }
    }

    if (this.stopped) return
    this.deps.alerts.resolveMissing(IOC_PREFIXES, activeIds)
  }

  private considerVirusTotal(hash: string, process: ProcessInfo, activeIds: Set<string>): void {
    if (!process.path) return
    if (isInsideWindowsDirectory(process.path, this.systemRoot)) return

    const cached = this.deps.vtClient.getCached(hash)
    if (cached) {
      this.handleVtResult(hash, cached, process, activeIds)
      return
    }
    if (this.vtInFlight.has(hash)) return

    const apiKey = this.vtKeyInUse
    if (!apiKey) return
    const epoch = this.vtEpoch
    this.vtInFlight.add(hash)
    void this.deps.vtClient
      .lookup(hash, apiKey)
      .then((result) => {
        if (this.stopped || epoch !== this.vtEpoch) return
        if (result.status === 'error') {
          this.handleVtError(result.error, epoch)
          return
        }
        if (result.status === 'found' && isVtDetection(result.stats)) {
          const settings = this.deps.settingsStore.get()
          if (!settings.security.virusTotalEnabled) return
          const whitelistNames = new Set(settings.whitelist.map((entry) => entry.name.toLowerCase()))
          if (whitelistNames.has(process.name.toLowerCase())) return
          // Chỉ báo nếu tiến trình với đúng tên + PID vẫn còn trong lần quét gần nhất.
          const stillRunning = this.lastProcesses.some(
            (item) => item.pid === process.pid && item.name.toLowerCase() === process.name.toLowerCase()
          )
          if (!stillRunning) return
          const draft = buildVtDraft(hash, result.stats, process.name, process.pid, process.path)
          this.vtFindings.set(draft.id, { processName: process.name, pid: process.pid, path: process.path })
          this.deps.alerts.report(draft)
          return
        }
        // Kết quả sạch/không rõ: gỡ cảnh báo cũ (nếu có) của hash này.
        const oldId = `vt:${hash}`
        if (this.vtFindings.delete(oldId)) this.deps.alerts.resolve(oldId)
      })
      .catch(() => {
        // Lỗi bất ngờ từ client không được làm sập watcher.
      })
      .finally(() => {
        this.vtInFlight.delete(hash)
      })
  }

  private handleVtResult(
    hash: string,
    result: VtLookupResult,
    process: ProcessInfo,
    activeIds: Set<string>
  ): void {
    if (result.status === 'found' && isVtDetection(result.stats)) {
      const draft = buildVtDraft(hash, result.stats, process.name, process.pid, process.path)
      this.vtFindings.set(draft.id, { processName: process.name, pid: process.pid, path: process.path })
      activeIds.add(draft.id)
      this.deps.alerts.report(draft)
    }
  }

  private handleVtError(error: 'auth' | 'rate-limit' | 'network' | 'bad-response', epoch: number): void {
    if (error === 'auth') {
      if (this.vtAuthErrorEpoch === epoch) return
      this.vtAuthErrorEpoch = epoch
      this.deps.activityLog.append({
        type: 'security',
        level: 'warning',
        title: 'VirusTotal từ chối API key',
        detail: 'API key VirusTotal không hợp lệ hoặc bị từ chối (HTTP 401/403). Kiểm tra lại khoá trong tab Quét bảo mật.'
      })
      return
    }
    const now = Date.now()
    if (now - this.lastVtErrorLogMs < 10 * 60 * 1000) return
    this.lastVtErrorLogMs = now
    this.deps.activityLog.append({
      type: 'security',
      level: 'warning',
      title: 'Không tra cứu được VirusTotal',
      detail:
        error === 'rate-limit'
          ? 'VirusTotal giới hạn tần suất (HTTP 429). Các hash mới sẽ được thử lại ở lần quét sau.'
          : 'Không kết nối được tới VirusTotal hoặc phản hồi không hợp lệ. Các tính năng cục bộ vẫn hoạt động bình thường.'
    })
  }

  /** Đồng bộ trạng thái bật/tắt + API key VirusTotal; đổi khoá thì xoá cache và cảnh báo cũ. */
  private syncVtConfig(): void {
    const settings = this.deps.settingsStore.get()
    const key = settings.security.virusTotalEnabled ? this.deps.getVirusTotalApiKey() : null
    const effective = key && key.trim() ? key : null
    if (effective === this.vtKeyInUse) return
    this.vtKeyInUse = effective
    this.vtEpoch += 1
    this.vtInFlight.clear()
    this.vtFindings.clear()
    this.deps.vtClient.reset()
    this.deps.alerts.clearByPrefix(VT_PREFIXES)
    this.vtAuthErrorEpoch = -1
    this.lastVtErrorLogMs = 0
  }

  private async getFileHash(filePath: string): Promise<string | null> {
    const key = filePath.toLowerCase()
    const signature = this.statFile(filePath)
    if (!signature) return null
    const cached = this.hashCache.get(key)
    if (cached && cached.size === signature.size && cached.mtimeMs === signature.mtimeMs) {
      return cached.sha256
    }
    let sha256: string | null = null
    try {
      sha256 = await this.deps.hashFile(filePath)
    } catch {
      sha256 = null
    }
    if (this.hashCache.size > 1500) this.hashCache.clear()
    this.hashCache.set(key, { size: signature.size, mtimeMs: signature.mtimeMs, sha256 })
    return sha256
  }

  private scheduleFromSettings(): void {
    if (this.stopped) return
    const settings = this.deps.settingsStore.get()
    if (!settings.security.processScanEnabled || settings.paused) return
    this.scheduleNext(settings.security.processScanIntervalSeconds * 1000)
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

  private logListErrorThrottled(): void {
    const now = Date.now()
    if (now - this.lastListErrorMs < 5 * 60 * 1000) return
    this.lastListErrorMs = now
    this.deps.activityLog.append({
      type: 'security',
      level: 'warning',
      title: 'Không quét được danh sách tiến trình',
      detail: 'Helper PowerShell không trả về danh sách tiến trình hợp lệ. Các tính năng khác vẫn hoạt động.'
    })
  }
}
