import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { ACTIVITY_LIMIT } from '../../shared/settings'
import type { ActivityEntry, ActivityLevel, ActivityType } from '../../shared/types'
import { writeJsonAtomic } from '../utils/atomicFile'

const TYPES: ReadonlySet<string> = new Set(['lock', 'unlock', 'face', 'security', 'privacy', 'settings', 'system'])
const LEVELS: ReadonlySet<string> = new Set(['info', 'success', 'warning', 'critical'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseStoredEntries(raw: unknown): ActivityEntry[] {
  if (!Array.isArray(raw)) return []
  const entries: ActivityEntry[] = []
  for (const item of raw) {
    if (!isRecord(item)) continue
    if (
      typeof item.id !== 'string' ||
      typeof item.timestamp !== 'string' ||
      typeof item.type !== 'string' ||
      !TYPES.has(item.type) ||
      typeof item.level !== 'string' ||
      !LEVELS.has(item.level) ||
      typeof item.title !== 'string' ||
      typeof item.detail !== 'string'
    ) {
      continue
    }
    entries.push({
      id: item.id,
      timestamp: item.timestamp,
      type: item.type as ActivityType,
      level: item.level as ActivityLevel,
      title: item.title.slice(0, 160),
      detail: item.detail.slice(0, 600)
    })
  }
  return entries.slice(-ACTIVITY_LIMIT)
}

/**
 * Nhật ký hoạt động cục bộ (tối đa 500 mục gần nhất) để người dùng đối chiếu minh bạch.
 * Không bao giờ ghi mật khẩu, descriptor khuôn mặt hay nội dung API key.
 */
export class ActivityLog {
  private entries: ActivityEntry[] = []
  private listener: ((entry: ActivityEntry) => void) | null = null

  constructor(private readonly filePath: string) {}

  /** Đăng ký nhận sự kiện mỗi khi có mục nhật ký mới (dùng để đẩy sang Dashboard). */
  setListener(listener: ((entry: ActivityEntry) => void) | null): void {
    this.listener = listener
  }

  load(): void {
    if (!existsSync(this.filePath)) {
      this.entries = []
      return
    }
    try {
      const raw: unknown = JSON.parse(readFileSync(this.filePath, 'utf8'))
      this.entries = parseStoredEntries(raw)
    } catch {
      this.entries = []
    }
  }

  append(input: {
    type: ActivityType
    level: ActivityLevel
    title: string
    detail: string
    timestamp?: string
  }): ActivityEntry {
    const entry: ActivityEntry = {
      id: randomUUID(),
      timestamp: input.timestamp ?? new Date().toISOString(),
      type: input.type,
      level: input.level,
      title: input.title.slice(0, 160),
      detail: input.detail.slice(0, 600)
    }
    this.entries.push(entry)
    if (this.entries.length > ACTIVITY_LIMIT) this.entries = this.entries.slice(-ACTIVITY_LIMIT)
    this.persist()
    try {
      this.listener?.({ ...entry })
    } catch {
      // Lỗi khi đẩy sự kiện không được làm hỏng thao tác ghi nhật ký.
    }
    return { ...entry }
  }

  /** Trả về mục mới nhất trước. */
  list(limit = 100): ActivityEntry[] {
    const safeLimit = Math.min(ACTIVITY_LIMIT, Math.max(1, Math.floor(limit)))
    return this.entries
      .slice(-safeLimit)
      .reverse()
      .map((entry) => ({ ...entry }))
  }

  clear(): void {
    this.entries = []
    this.persist()
  }

  private persist(): void {
    try {
      writeJsonAtomic(this.filePath, this.entries)
    } catch {
      // Ghi log thất bại không được làm sập các tính năng bảo vệ.
    }
  }
}
