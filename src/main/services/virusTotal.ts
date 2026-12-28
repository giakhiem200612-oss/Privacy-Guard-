export interface VtStats {
  malicious: number
  suspicious: number
  harmless: number
  undetected: number
  total: number
}

export type VtLookupResult =
  | { status: 'found'; stats: VtStats }
  | { status: 'unknown' }
  | { status: 'error'; error: 'auth' | 'rate-limit' | 'network' | 'bad-response' }

export interface VtHttpResponse {
  status: number
  json(): Promise<unknown>
  headers?: { get(name: string): string | null }
}

export type VtFetch = (
  url: string,
  init: { headers: Record<string, string>; signal?: AbortSignal }
) => Promise<VtHttpResponse>

export interface VirusTotalClientOptions {
  fetchFn?: VtFetch
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** Khoảng cách tối thiểu giữa 2 request thật (giới hạn public API: 4 request/phút). */
  spacingMs?: number
  /** Thời gian cache kết quả tìm thấy / không tìm thấy. */
  foundTtlMs?: number
  unknownTtlMs?: number
  authBackoffMs?: number
}

const VT_API_BASE = 'https://www.virustotal.com/api/v3/files/'

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0
}

/**
 * Client VirusTotal tối giản:
 * - Chỉ gửi SHA-256 hash, tuyệt đối không gửi file.
 * - Xếp hàng tuần tự, giới hạn 4 request/phút theo public API.
 * - Cache kết quả trong bộ nhớ; không ghi hash ra đĩa.
 */
export class VirusTotalClient {
  private readonly fetchFn: VtFetch
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly spacingMs: number
  private readonly foundTtlMs: number
  private readonly unknownTtlMs: number
  private readonly authBackoffMs: number

  private readonly cache = new Map<string, { result: VtLookupResult; expiresAt: number }>()
  private readonly authBlockedUntil = new Map<string, number>()
  private chain: Promise<void> = Promise.resolve()
  private nextRequestAt = 0

  constructor(options: VirusTotalClientOptions = {}) {
    this.fetchFn =
      options.fetchFn ??
      ((url, init) => {
        return fetch(url, init) as unknown as Promise<VtHttpResponse>
      })
    this.now = options.now ?? (() => Date.now())
    this.sleep = options.sleep ?? defaultSleep
    this.spacingMs = options.spacingMs ?? 15_000
    this.foundTtlMs = options.foundTtlMs ?? 6 * 60 * 60 * 1000
    this.unknownTtlMs = options.unknownTtlMs ?? 60 * 60 * 1000
    this.authBackoffMs = options.authBackoffMs ?? 5 * 60 * 1000
  }

  /** Kết quả đã cache (nếu còn hạn), dùng để hiển thị lại cảnh báo mà không gọi mạng. */
  getCached(hash: string): VtLookupResult | null {
    const key = hash.toLowerCase()
    const entry = this.cache.get(key)
    if (!entry) return null
    if (entry.expiresAt <= this.now()) {
      this.cache.delete(key)
      return null
    }
    return entry.result
  }

  /** Xoá cache và trạng thái chặn xác thực (gọi khi đổi/xoá API key). */
  reset(): void {
    this.cache.clear()
    this.authBlockedUntil.clear()
  }

  async lookup(hash: string, apiKey: string): Promise<VtLookupResult> {
    const key = hash.toLowerCase()
    if (!/^[0-9a-f]{64}$/.test(key) || !apiKey) return { status: 'error', error: 'bad-response' }
    const cached = this.getCached(key)
    if (cached) return cached
    if ((this.authBlockedUntil.get(apiKey) ?? 0) > this.now()) {
      return { status: 'error', error: 'auth' }
    }

    // Nối vào chuỗi tuần tự để đảm bảo giãn cách giữa các request.
    const task = this.chain.then(
      () => this.performLookup(key, apiKey),
      () => this.performLookup(key, apiKey)
    )
    this.chain = task.then(
      () => undefined,
      () => undefined
    )
    return task
  }

  private async performLookup(hash: string, apiKey: string): Promise<VtLookupResult> {
    const blockedUntil = this.authBlockedUntil.get(apiKey) ?? 0
    if (blockedUntil > this.now()) return { status: 'error', error: 'auth' }

    const waitMs = this.nextRequestAt - this.now()
    if (waitMs > 0) await this.sleep(waitMs)

    let response: VtHttpResponse
    try {
      response = await this.fetchFn(`${VT_API_BASE}${hash}`, {
        headers: { accept: 'application/json', 'x-apikey': apiKey },
        signal: AbortSignal.timeout(12_000)
      })
    } catch {
      this.nextRequestAt = this.now() + this.spacingMs
      return { status: 'error', error: 'network' }
    }
    this.nextRequestAt = this.now() + this.spacingMs

    if (response.status === 404) {
      const result: VtLookupResult = { status: 'unknown' }
      this.cache.set(hash, { result, expiresAt: this.now() + this.unknownTtlMs })
      return result
    }
    if (response.status === 401 || response.status === 403) {
      this.authBlockedUntil.set(apiKey, this.now() + this.authBackoffMs)
      return { status: 'error', error: 'auth' }
    }
    if (response.status === 429) return { status: 'error', error: 'rate-limit' }
    if (response.status !== 200) return { status: 'error', error: 'bad-response' }

    try {
      const body = await response.json()
      if (!isRecord(body) || !isRecord(body.data)) return { status: 'error', error: 'bad-response' }
      const attributes = body.data.attributes
      if (!isRecord(attributes) || !isRecord(attributes.last_analysis_stats)) {
        return { status: 'error', error: 'bad-response' }
      }
      const raw = attributes.last_analysis_stats
      const stats: VtStats = {
        malicious: toCount(raw.malicious),
        suspicious: toCount(raw.suspicious),
        harmless: toCount(raw.harmless),
        undetected: toCount(raw.undetected),
        total: 0
      }
      stats.total = stats.malicious + stats.suspicious + stats.harmless + stats.undetected
      const result: VtLookupResult = { status: 'found', stats }
      this.cache.set(hash, { result, expiresAt: this.now() + this.foundTtlMs })
      return result
    } catch {
      return { status: 'error', error: 'bad-response' }
    }
  }
}

/** Ngưỡng cảnh báo: có ít nhất 1 engine gắn cờ độc hại, hoặc >= 3 engine đáng ngờ. */
export function isVtDetection(stats: VtStats): boolean {
  return stats.malicious >= 1 || stats.suspicious >= 3
}

export function vtSeverity(stats: VtStats): 'warning' | 'critical' {
  return stats.malicious >= 3 ? 'critical' : 'warning'
}
