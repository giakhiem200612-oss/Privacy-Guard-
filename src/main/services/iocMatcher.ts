import { normalizeAppName } from '../../shared/settings'
import type { Finding, FindingSeverity, LocalIocFile, LocalIocHash, LocalIocProcess, WhitelistEntry } from '../../shared/types'

export interface ProcessInfo {
  pid: number
  name: string
  path: string | null
}

export type FindingDraft = Pick<Finding, 'id' | 'source' | 'severity' | 'title' | 'detail'> &
  Partial<Pick<Finding, 'processName' | 'pid' | 'pids' | 'path'>>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function cleanText(value: unknown, fallback: string, maxLength = 300): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, maxLength) : fallback
}

function severityOf(value: unknown): FindingSeverity {
  return value === 'critical' ? 'critical' : 'warning'
}

/** Kiểm tra và chuẩn hoá file IOC cục bộ (processNames + sha256). */
export function parseIocFile(raw: unknown): LocalIocFile {
  const source = isRecord(raw) ? raw : {}
  const processNames: LocalIocProcess[] = []
  const hashes: LocalIocHash[] = []
  const seenNames = new Set<string>()
  const seenHashes = new Set<string>()

  if (Array.isArray(source.processNames)) {
    for (const item of source.processNames) {
      if (!isRecord(item) || typeof item.name !== 'string') continue
      const name = normalizeAppName(item.name)
      if (!name || seenNames.has(name)) continue
      seenNames.add(name)
      processNames.push({
        name,
        category: cleanText(item.category, 'Tiến trình đáng ngờ', 80),
        description: cleanText(item.description, 'Tên tiến trình trùng với danh sách IOC cục bộ.', 280),
        severity: severityOf(item.severity)
      })
    }
  }

  if (Array.isArray(source.sha256)) {
    for (const item of source.sha256) {
      if (!isRecord(item) || typeof item.sha256 !== 'string') continue
      const sha256 = item.sha256.trim().toLowerCase()
      if (!/^[0-9a-f]{64}$/.test(sha256) || seenHashes.has(sha256)) continue
      seenHashes.add(sha256)
      hashes.push({
        sha256,
        category: cleanText(item.category, 'Mã độc đã biết', 80),
        description: cleanText(item.description, 'Hash SHA-256 trùng với danh sách IOC cục bộ.', 280),
        severity: severityOf(item.severity)
      })
    }
  }

  return {
    version: typeof source.version === 'number' ? source.version : 1,
    updatedAt: cleanText(source.updatedAt, 'không rõ', 40),
    processNames,
    sha256: hashes
  }
}

export function createEmptyIocFile(): LocalIocFile {
  return { version: 1, updatedAt: 'không rõ', processNames: [], sha256: [] }
}

function isWhitelistedProcess(name: string, whitelist: ReadonlyArray<Pick<WhitelistEntry, 'name'>>): boolean {
  const lower = name.toLowerCase()
  return whitelist.some((entry) => entry.name === lower)
}

/**
 * So khớp tên tiến trình với IOC. Chỉ tạo cảnh báo, không bao giờ tự đóng/kill.
 * Mỗi tên IOC được gom thành một finding (kèm danh sách PID) để tránh spam.
 */
export function matchNameIocs(
  processes: ReadonlyArray<ProcessInfo>,
  iocs: ReadonlyArray<LocalIocProcess>,
  whitelist: ReadonlyArray<Pick<WhitelistEntry, 'name'>>
): FindingDraft[] {
  const drafts: FindingDraft[] = []
  for (const ioc of iocs) {
    const matches = processes.filter((p) => p.name.toLowerCase() === ioc.name && !isWhitelistedProcess(p.name, whitelist))
    if (matches.length === 0) continue
    const pids = matches.map((p) => p.pid)
    const firstPath = matches.find((p) => p.path)?.path ?? undefined
    drafts.push({
      id: `ioc:${ioc.name}`,
      source: 'process-ioc',
      severity: ioc.severity ?? 'warning',
      title: `Tiến trình trùng IOC: ${ioc.name}`,
      detail: `${ioc.category} — ${ioc.description} PID: ${pids.join(', ')}.`,
      processName: ioc.name,
      pid: pids[0],
      pids,
      path: firstPath
    })
  }
  return drafts
}

/** Các tiến trình đủ điều kiện để băm file (có đường dẫn, không whitelist, không trùng lặp). */
export function uniqueHashCandidates(
  processes: ReadonlyArray<ProcessInfo>,
  whitelist: ReadonlyArray<Pick<WhitelistEntry, 'name'>>
): ProcessInfo[] {
  const seen = new Set<string>()
  const result: ProcessInfo[] = []
  for (const process of processes) {
    if (!process.path) continue
    if (isWhitelistedProcess(process.name, whitelist)) continue
    const key = process.path.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    result.push(process)
  }
  return result
}
