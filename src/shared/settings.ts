import type { Settings, WhitelistEntry } from './types'

export const SETTING_LIMITS = {
  idleSeconds: { min: 5, max: 7200, fallback: 180 },
  faceThreshold: { min: 0.4, max: 0.65, fallback: 0.52 },
  presenceTimeoutMs: { min: 2000, max: 15000, fallback: 4500 },
  processScanIntervalSeconds: { min: 5, max: 30, fallback: 20 },
  cameraMicIntervalSeconds: { min: 3, max: 60, fallback: 8 },
  failedAttemptsThreshold: { min: 3, max: 10, fallback: 5 }
} as const

export const APP_PASSWORD_MIN_LENGTH = 6
export const APP_PASSWORD_MAX_LENGTH = 128
export const FACE_EMBEDDING_LENGTH = 128
export const FACE_SAMPLE_COUNT = 3
export const ACTIVITY_LIMIT = 500
export const ACTIVITY_PAGE_DEFAULT = 100

/**
 * Các tiến trình hệ thống / của chính ứng dụng không bao giờ được phép đóng
 * bởi cơ chế "đóng ứng dụng nhạy cảm" kể cả khi người dùng cố thêm vào whitelist.
 */
export const PROTECTED_APP_NAMES: ReadonlySet<string> = new Set([
  'privacy guard.exe',
  'privacyguard.exe',
  'electron.exe',
  'explorer.exe',
  'winlogon.exe',
  'logonui.exe',
  'csrss.exe',
  'wininit.exe',
  'services.exe',
  'lsass.exe',
  'smss.exe',
  'svchost.exe',
  'system',
  'system.exe',
  'registry',
  'memory compression',
  'secure system',
  'dwm.exe',
  'taskmgr.exe',
  'cmd.exe',
  'powershell.exe',
  'pwsh.exe',
  'conhost.exe',
  'fontdrvhost.exe',
  'lsaiso.exe',
  'msmpeng.exe',
  'nissrv.exe',
  'securityhealthservice.exe',
  'securityhealthsystray.exe',
  'wscsvc.exe'
])

/**
 * Chuẩn hoá tên ứng dụng người dùng nhập:
 * - Chấp nhận cả đường dẫn đầy đủ (chỉ lấy tên file cuối).
 * - Chữ thường, bỏ khoảng trắng thừa.
 * - Tên không có dấu chấm/underscore được hiểu là tên file exe (chrome -> chrome.exe).
 * Trả về chuỗi rỗng nếu không hợp lệ.
 */
export function normalizeAppName(input: string): string {
  if (typeof input !== 'string') return ''
  let value = input.trim().toLowerCase()
  if (!value) return ''
  // Nếu người dùng dán đường dẫn, chỉ lấy thành phần cuối.
  const parts = value.split(/[\\/]/)
  value = parts[parts.length - 1].trim()
  if (!value.includes('.') && !value.includes('_')) value = `${value}.exe`
  if (value.length < 2 || value.length > 128) return ''
  if (!/^[a-z0-9][a-z0-9 ._+\-]*[a-z0-9_+\-]$/.test(value)) return ''
  return value
}

export function isProtectedAppName(name: string): boolean {
  return PROTECTED_APP_NAMES.has(name.trim().toLowerCase())
}

export function isSensitiveAllowed(name: string): boolean {
  return !isProtectedAppName(name)
}

/**
 * Ứng dụng `appId` có nằm trong whitelist không.
 * Với ứng dụng đóng gói (package family name dạng Ten_8wekyb3d8bbwe),
 * chấp nhận khớp chính xác hoặc khớp phần tên gói trước dấu `_`.
 */
export function isAppWhitelisted(
  appId: string,
  whitelist: ReadonlyArray<Pick<WhitelistEntry, 'name'>>,
  packaged = false
): boolean {
  const id = appId.trim().toLowerCase()
  if (!id) return false
  const packageBase = packaged && id.includes('_') ? id.split('_')[0] : ''
  return whitelist.some((entry) => entry.name === id || (packageBase !== '' && entry.name === packageBase))
}

/** Các thành phần vỏ hệ thống Windows thường xuyên truy cập mic/camera một cách nội bộ. */
export const DEFAULT_IGNORED_CAPABILITY_APPS: ReadonlySet<string> = new Set([
  'privacy guard.exe',
  'privacyguard.exe',
  'electron.exe',
  'searchhost.exe',
  'searchapp.exe',
  'searchui.exe',
  'startmenuexperiencehost.exe',
  'shellexperiencehost.exe',
  'lockapp.exe',
  'systemsettings.exe',
  'applicationframehost.exe',
  'textinputhost.exe',
  'windowscamera.exe',
  'microsoft.windowscamera_8wekyb3d8bbwe',
  'microsoft.windows.search_cw5n1h2txyewy',
  'microsoft.windows.shellexperiencehost_cw5n1h2txyewy',
  'microsoft.windows.startmenuexperiencehost_cw5n1h2txyewy',
  'microsoftwindows.client.cbs_cw5n1h2txyewy'
])

export function createDefaultSettings(): Settings {
  return {
    version: 1,
    paused: false,
    autoLockEnabled: true,
    idleSeconds: SETTING_LIMITS.idleSeconds.fallback,
    face: {
      enabled: false,
      threshold: SETTING_LIMITS.faceThreshold.fallback,
      presenceTimeoutMs: SETTING_LIMITS.presenceTimeoutMs.fallback
    },
    security: {
      processScanEnabled: true,
      processScanIntervalSeconds: SETTING_LIMITS.processScanIntervalSeconds.fallback,
      cameraMicWatchEnabled: true,
      cameraMicIntervalSeconds: SETTING_LIMITS.cameraMicIntervalSeconds.fallback,
      virusTotalEnabled: false
    },
    lock: {
      closeSensitiveOnFailEnabled: false,
      failedAttemptsThreshold: SETTING_LIMITS.failedAttemptsThreshold.fallback
    },
    whitelist: []
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asBool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

function asNumber(
  value: unknown,
  limits: { min: number; max: number; fallback: number },
  fractionDigits = 0
): number {
  const raw = typeof value === 'number' && Number.isFinite(value) ? value : limits.fallback
  const clamped = Math.min(limits.max, Math.max(limits.min, raw))
  const factor = 10 ** fractionDigits
  return Math.round(clamped * factor) / factor
}

export function sanitizeWhitelist(raw: unknown, fallback: WhitelistEntry[], nowIso: string): WhitelistEntry[] {
  if (!Array.isArray(raw)) return fallback.map((entry) => ({ ...entry }))
  const seen = new Set<string>()
  const result: WhitelistEntry[] = []
  for (const item of raw) {
    if (!isRecord(item) || typeof item.name !== 'string') continue
    const name = normalizeAppName(item.name)
    if (!name || seen.has(name)) continue
    seen.add(name)
    const sensitive = asBool(item.sensitive, false) && isSensitiveAllowed(name)
    const addedAt =
      typeof item.addedAt === 'string' && !Number.isNaN(Date.parse(item.addedAt)) ? item.addedAt : nowIso
    result.push({ name, sensitive, addedAt })
  }
  return result.slice(0, 200)
}

/**
 * Làm sạch cấu hình từ file hoặc từ patch người dùng gửi lên.
 * Mọi giá trị đều được kiểm tra kiểu, giới hạn và chuẩn hoá tại main process.
 */
export function sanitizeSettings(raw: unknown, base?: Settings, nowIso = new Date().toISOString()): Settings {
  const defaults = base ?? createDefaultSettings()
  const source = isRecord(raw) ? raw : {}
  const face = isRecord(source.face) ? source.face : {}
  const security = isRecord(source.security) ? source.security : {}
  const lock = isRecord(source.lock) ? source.lock : {}

  return {
    version: 1,
    paused: asBool(source.paused, defaults.paused),
    autoLockEnabled: asBool(source.autoLockEnabled, defaults.autoLockEnabled),
    idleSeconds: asNumber(source.idleSeconds, SETTING_LIMITS.idleSeconds),
    face: {
      enabled: asBool(face.enabled, defaults.face.enabled),
      threshold: asNumber(face.threshold, SETTING_LIMITS.faceThreshold, 2),
      presenceTimeoutMs: asNumber(face.presenceTimeoutMs, SETTING_LIMITS.presenceTimeoutMs)
    },
    security: {
      processScanEnabled: asBool(security.processScanEnabled, defaults.security.processScanEnabled),
      processScanIntervalSeconds: asNumber(
        security.processScanIntervalSeconds,
        SETTING_LIMITS.processScanIntervalSeconds
      ),
      cameraMicWatchEnabled: asBool(security.cameraMicWatchEnabled, defaults.security.cameraMicWatchEnabled),
      cameraMicIntervalSeconds: asNumber(security.cameraMicIntervalSeconds, SETTING_LIMITS.cameraMicIntervalSeconds),
      virusTotalEnabled: asBool(security.virusTotalEnabled, defaults.security.virusTotalEnabled)
    },
    lock: {
      closeSensitiveOnFailEnabled: asBool(
        lock.closeSensitiveOnFailEnabled,
        defaults.lock.closeSensitiveOnFailEnabled
      ),
      failedAttemptsThreshold: asNumber(lock.failedAttemptsThreshold, SETTING_LIMITS.failedAttemptsThreshold)
    },
    whitelist: sanitizeWhitelist(source.whitelist, defaults.whitelist, nowIso)
  }
}

/**
 * Áp dụng patch cấu hình (không bao gồm whitelist). Whitelist chỉ thay đổi qua
 * các hàm chuyên biệt để luôn kiểm tra tên và cờ sensitive.
 */
export function applySettingsPatch(current: Settings, patch: unknown, nowIso = new Date().toISOString()): Settings {
  const safePatch = isRecord(patch) ? patch : {}
  const merged: Record<string, unknown> = { ...current }

  if (typeof safePatch.paused === 'boolean') merged.paused = safePatch.paused
  if (typeof safePatch.autoLockEnabled === 'boolean') merged.autoLockEnabled = safePatch.autoLockEnabled
  if (typeof safePatch.idleSeconds === 'number') merged.idleSeconds = safePatch.idleSeconds
  if (isRecord(safePatch.face)) merged.face = { ...current.face, ...safePatch.face }
  if (isRecord(safePatch.security)) merged.security = { ...current.security, ...safePatch.security }
  if (isRecord(safePatch.lock)) merged.lock = { ...current.lock, ...safePatch.lock }

  return sanitizeSettings(merged, current, nowIso)
}
