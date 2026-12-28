import {
  DEFAULT_IGNORED_CAPABILITY_APPS,
  isAppWhitelisted,
  normalizeAppName
} from '../../shared/settings'
import type { ActiveCapabilityApp, CapabilityRegistryEntry, WhitelistEntry } from '../../shared/types'
import type { FindingDraft } from './iocMatcher'
import { parseJsonOutput } from '../utils/powershell'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toSafeId(raw: string, packaged: boolean): string {
  const lower = raw.trim().toLowerCase()
  if (!lower) return ''
  if (packaged) return lower
  return normalizeAppName(lower) || lower
}

/**
 * Chuyển output JSON của capability-access.ps1 thành danh sách ứng dụng đang thực sự truy cập.
 * Chỉ coi là đang hoạt động khi LastUsedTimeStart > 0 và LastUsedTimeStop == 0.
 */
export function parseCapabilityOutput(stdout: string): ActiveCapabilityApp[] {
  const parsed = parseJsonOutput<unknown>(stdout)
  if (parsed === null) return []
  const items = Array.isArray(parsed) ? parsed : [parsed]
  const seen = new Set<string>()
  const result: ActiveCapabilityApp[] = []

  for (const item of items) {
    if (!isRecord(item)) continue
    const entry = item as Partial<CapabilityRegistryEntry>
    if (entry.device !== 'camera' && entry.device !== 'microphone') continue
    const packaged = entry.packaged === true
    const rawId = typeof entry.id === 'string' ? entry.id : ''
    const id = toSafeId(rawId, packaged)
    if (!id) continue
    const start = typeof entry.start === 'number' ? entry.start : 0
    const stop = typeof entry.stop === 'number' ? entry.stop : 0
    if (start <= 0 || stop !== 0) continue
    const key = `${entry.device}:${packaged ? 'p' : 'd'}:${id}`
    if (seen.has(key)) continue
    seen.add(key)
    const path = typeof entry.path === 'string' && entry.path.trim() ? entry.path.trim() : null
    const displayName =
      typeof entry.displayName === 'string' && entry.displayName.trim()
        ? entry.displayName.trim().slice(0, 160)
        : id
    result.push({ device: entry.device, id, displayName, path, packaged })
  }
  return result
}

export function capabilityFriendlyName(app: ActiveCapabilityApp): string {
  if (!app.packaged) return app.displayName || app.id
  return app.id.split('_')[0] || app.id
}

export function isCapabilityAppIgnored(
  app: ActiveCapabilityApp,
  ignored: ReadonlySet<string> = DEFAULT_IGNORED_CAPABILITY_APPS
): boolean {
  const id = app.id.toLowerCase()
  if (ignored.has(id)) return true
  if (app.packaged && id.includes('_')) {
    const base = id.split('_')[0]
    if (ignored.has(base)) return true
  }
  return false
}

/** Ứng dụng đang truy cập camera/mic nhưng không nằm trong whitelist và không phải thành phần hệ thống đã biết. */
export function findUnknownCapabilityApps(
  active: ReadonlyArray<ActiveCapabilityApp>,
  whitelist: ReadonlyArray<Pick<WhitelistEntry, 'name'>>,
  ignored: ReadonlySet<string> = DEFAULT_IGNORED_CAPABILITY_APPS
): ActiveCapabilityApp[] {
  return active.filter(
    (app) =>
      !isCapabilityAppIgnored(app, ignored) && !isAppWhitelisted(app.id, whitelist, app.packaged)
  )
}

export function capabilityFindingDraft(app: ActiveCapabilityApp): FindingDraft {
  const label = app.device === 'camera' ? 'camera' : 'microphone'
  const friendly = capabilityFriendlyName(app)
  return {
    id: `${app.device}:${app.id}`,
    source: app.device,
    severity: 'warning',
    title: `Ứng dụng lạ đang dùng ${label}: ${friendly}`,
    detail:
      `${app.displayName}${app.path ? ` (${app.path})` : ''} đang truy cập ${label} nhưng chưa có trong whitelist. ` +
      'Privacy Guard chỉ cảnh báo, không chặn và không đóng ứng dụng.',
    processName: app.id,
    path: app.path ?? undefined
  }
}
