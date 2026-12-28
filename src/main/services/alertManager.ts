import type { ActivityLog } from './activityLog'
import type { Finding } from '../../shared/types'
import type { FindingDraft } from './iocMatcher'

export interface AlertManagerOptions {
  onChange?: () => void
  onNewFinding?: (finding: Finding) => void
  now?: () => Date
}

/**
 * Trung tâm quản lý cảnh báo đang hoạt động:
 * - Gộp cảnh báo trùng id, giữ firstSeenAt và cập nhật lastSeenAt.
 * - "Bỏ qua" chỉ có hiệu lực trong phiên chạy hiện tại (không đóng tiến trình nào).
 * - Ghi nhật ký hoạt động cho mỗi cảnh báo mới.
 */
export class AlertManager {
  private readonly active = new Map<string, Finding>()
  private readonly dismissed = new Set<string>()
  private readonly now: () => Date
  private readonly onChange?: () => void
  private readonly onNewFinding?: (finding: Finding) => void

  constructor(
    private readonly activityLog: ActivityLog,
    options: AlertManagerOptions = {}
  ) {
    this.now = options.now ?? (() => new Date())
    this.onChange = options.onChange
    this.onNewFinding = options.onNewFinding
  }

  report(draft: FindingDraft): Finding | null {
    if (this.dismissed.has(draft.id)) return null
    const timestamp = this.now().toISOString()
    const existing = this.active.get(draft.id)
    if (existing) {
      existing.lastSeenAt = timestamp
      existing.severity = draft.severity
      existing.title = draft.title
      existing.detail = draft.detail
      existing.pid = draft.pid
      existing.pids = draft.pids
      existing.path = draft.path
      return existing
    }

    const finding: Finding = {
      ...draft,
      firstSeenAt: timestamp,
      lastSeenAt: timestamp
    }
    this.active.set(finding.id, finding)
    this.activityLog.append({
      type: finding.source === 'camera' || finding.source === 'microphone' ? 'privacy' : 'security',
      level: finding.severity === 'critical' ? 'critical' : 'warning',
      title: finding.title,
      detail: finding.detail,
      timestamp
    })
    this.onChange?.()
    this.onNewFinding?.({ ...finding })
    return { ...finding }
  }

  resolve(id: string): boolean {
    const removed = this.active.delete(id)
    if (removed) this.onChange?.()
    return removed
  }

  /** Gỡ các cảnh báo có tiền tố chỉ định nhưng không còn xuất hiện trong tập activeIds. */
  resolveMissing(prefixes: ReadonlyArray<string>, activeIds: ReadonlySet<string>): void {
    let changed = false
    for (const id of [...this.active.keys()]) {
      if (prefixes.some((prefix) => id.startsWith(prefix)) && !activeIds.has(id)) {
        this.active.delete(id)
        changed = true
      }
    }
    if (changed) this.onChange?.()
  }

  removeByProcessName(processName: string): void {
    const target = processName.trim().toLowerCase()
    if (!target) return
    let changed = false
    for (const [id, finding] of this.active) {
      if (finding.processName?.toLowerCase() === target) {
        this.active.delete(id)
        changed = true
      }
    }
    if (changed) this.onChange?.()
  }

  dismiss(id: string): Finding | null {
    const finding = this.active.get(id)
    if (!finding) return null
    this.active.delete(id)
    this.dismissed.add(id)
    this.activityLog.append({
      type: 'system',
      level: 'info',
      title: 'Bỏ qua cảnh báo',
      detail: `${finding.title} (chỉ bỏ qua trong phiên làm việc này; không can thiệp tiến trình).`
    })
    this.onChange?.()
    return { ...finding }
  }

  isDismissed(id: string): boolean {
    return this.dismissed.has(id)
  }

  /** Xoá các cảnh báo theo tiền tố id (dùng khi tắt tính năng quét tương ứng). */
  clearByPrefix(prefixes: ReadonlyArray<string>): void {
    let changed = false
    for (const id of [...this.active.keys()]) {
      if (prefixes.some((prefix) => id.startsWith(prefix))) {
        this.active.delete(id)
        changed = true
      }
    }
    if (changed) this.onChange?.()
  }

  clear(): void {
    if (this.active.size === 0) return
    this.active.clear()
    this.onChange?.()
  }

  list(): Finding[] {
    return [...this.active.values()]
      .sort((a, b) => (a.lastSeenAt < b.lastSeenAt ? 1 : a.lastSeenAt > b.lastSeenAt ? -1 : 0))
      .map((finding) => ({
        ...finding,
        pids: finding.pids ? [...finding.pids] : undefined
      }))
  }
}
