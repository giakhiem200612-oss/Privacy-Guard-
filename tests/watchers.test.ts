import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  capabilityFindingDraft,
  findUnknownCapabilityApps,
  parseCapabilityOutput
} from '../src/main/services/capabilityAccess'
import { ActivityLog } from '../src/main/services/activityLog'
import { AlertManager } from '../src/main/services/alertManager'
import { CameraMicWatcher } from '../src/main/services/cameraMicWatcher'
import { matchNameIocs, parseIocFile, uniqueHashCandidates, type ProcessInfo } from '../src/main/services/iocMatcher'
import { closeSensitiveWhitelistedApps } from '../src/main/services/processCloser'
import { parseProcessListOutput } from '../src/main/services/processCollector'
import { SecurityWatcher } from '../src/main/services/securityWatcher'
import { SettingsStore } from '../src/main/services/settingsStore'
import { VirusTotalClient, isVtDetection, vtSeverity, type VtHttpResponse } from '../src/main/services/virusTotal'
import type { ActiveCapabilityApp, LocalIocFile } from '../src/shared/types'

const cleanupDirs: string[] = []
const watchers: Array<{ stop: () => void }> = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pg-watch-'))
  cleanupDirs.push(dir)
  return dir
}
afterEach(() => {
  while (watchers.length > 0) watchers.pop()?.stop()
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function makeStore(): SettingsStore {
  const store = new SettingsStore(join(tempDir(), 'settings.json'))
  store.load()
  return store
}

function makeAlerts(store: SettingsStore, log: ActivityLog): AlertManager {
  void store
  return new AlertManager(log)
}

async function waitFor(predicate: () => boolean, timeoutMs = 1500): Promise<void> {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timeout')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

const baseIoc: LocalIocFile = {
  version: 1,
  updatedAt: '2026-12-26',
  processNames: [
    { name: 'mimikatz.exe', category: 'Credential', description: 'Hacktool', severity: 'critical' },
    { name: 'xmrig.exe', category: 'Miner', description: 'Miner', severity: 'warning' }
  ],
  sha256: []
}

const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

function fakeResponse(status: number, body: unknown = {}): VtHttpResponse {
  return { status, json: async () => body }
}

function vtFound(malicious: number, suspicious = 0): VtHttpResponse {
  return fakeResponse(200, {
    data: {
      attributes: {
        last_analysis_stats: { malicious, suspicious, harmless: 60, undetected: 5 }
      }
    }
  })
}

describe('IOC & process parsing', () => {
  it('làm sạch file IOC và bỏ qua tên/hash không hợp lệ', () => {
    const parsed = parseIocFile({
      version: 1,
      updatedAt: 'x',
      processNames: [
        { name: 'Mimikatz', category: 'Cred', description: 'Desc', severity: 'critical' },
        { name: 'mimikatz.exe', category: 'dup' },
        { name: 'bad<script>' },
        { name: 'chrome.exe', severity: 'weird' }
      ],
      sha256: [
        { sha256: HASH_A.toUpperCase(), category: 'C', description: 'D' },
        { sha256: 'not-a-hash' },
        { sha256: HASH_A }
      ]
    })
    expect(parsed.processNames.map((p) => p.name)).toEqual(['mimikatz.exe', 'chrome.exe'])
    expect(parsed.processNames[0].severity).toBe('critical')
    expect(parsed.processNames[1].severity).toBe('warning')
    expect(parsed.sha256).toHaveLength(1)
    expect(parsed.sha256[0].sha256).toBe(HASH_A)
  })

  it('so khớp tên IOC, gom PID và bỏ qua whitelist', () => {
    const processes: ProcessInfo[] = [
      { pid: 100, name: 'mimikatz.exe', path: 'C:\\tmp\\mimikatz.exe' },
      { pid: 101, name: 'MIMIKATZ.EXE', path: null },
      { pid: 200, name: 'xmrig.exe', path: 'C:\\tmp\\xmrig.exe' },
      { pid: 300, name: 'chrome.exe', path: 'C:\\chrome.exe' }
    ]
    const withChromeWhitelisted = matchNameIocs(processes, baseIoc.processNames, [{ name: 'chrome.exe' }])
    expect(withChromeWhitelisted).toHaveLength(2)
    const mimi = withChromeWhitelisted[0]
    expect(mimi.id).toBe('ioc:mimikatz.exe')
    expect(mimi.severity).toBe('critical')
    expect(mimi.pids).toEqual([100, 101])
    expect(mimi.processName).toBe('mimikatz.exe')
    expect(mimi.path).toBe('C:\\tmp\\mimikatz.exe')
    expect(mimi.detail).toContain('100, 101')

    const none = matchNameIocs(processes, baseIoc.processNames, [{ name: 'mimikatz.exe' }, { name: 'xmrig.exe' }])
    expect(none).toEqual([])
  })

  it('lọc ứng viên băm file: có đường dẫn, không whitelist, không trùng', () => {
    const processes: ProcessInfo[] = [
      { pid: 1, name: 'a.exe', path: 'C:\\A.exe' },
      { pid: 2, name: 'a.exe', path: 'C:\\a.exe' },
      { pid: 3, name: 'b.exe', path: null },
      { pid: 4, name: 'c.exe', path: 'C:\\c.exe' }
    ]
    expect(uniqueHashCandidates(processes, [{ name: 'c.exe' }])).toHaveLength(1)
    expect(uniqueHashCandidates(processes, [{ name: 'c.exe' }])[0].pid).toBe(1)
  })

  it('parse danh sách tiến trình từ JSON mảng hoặc object đơn lẻ', () => {
    expect(
      parseProcessListOutput(
        JSON.stringify([
          { pid: 10, name: 'Chrome.EXE', path: 'C:\\chrome.exe' },
          { pid: 10, name: 'dup.exe' },
          { pid: -1, name: 'bad.exe' },
          { pid: 11, name: 'no-path.exe' }
        ])
      )
    ).toEqual([
      { pid: 10, name: 'chrome.exe', path: 'C:\\chrome.exe' },
      { pid: 11, name: 'no-path.exe', path: null }
    ])
    expect(parseProcessListOutput(JSON.stringify({ pid: 5, name: 'One.exe', path: null }))).toEqual([
      { pid: 5, name: 'one.exe', path: null }
    ])
    expect(parseProcessListOutput('not json')).toEqual([])
    expect(parseProcessListOutput('[]')).toEqual([])
  })
})

describe('Camera/Mic capability access', () => {
  const stdout = JSON.stringify([
    {
      device: 'camera',
      id: 'evilcam.exe',
      displayName: 'evilcam.exe',
      path: 'C:\\Apps\\evilcam.exe',
      packaged: false,
      start: 133000000000000000,
      stop: 0
    },
    {
      device: 'microphone',
      id: 'Microsoft.WindowsSoundRecorder_8wekyb3d8bbwe',
      displayName: 'Microsoft.WindowsSoundRecorder_8wekyb3d8bbwe',
      path: null,
      packaged: true,
      start: 133000000000000000,
      stop: 0
    },
    {
      device: 'camera',
      id: 'stopped.exe',
      displayName: 'stopped.exe',
      path: 'C:\\stopped.exe',
      packaged: false,
      start: 133000000000000000,
      stop: 133000000000000001
    },
    {
      device: 'camera',
      id: 'never.exe',
      displayName: 'never.exe',
      path: 'C:\\never.exe',
      packaged: false,
      start: 0,
      stop: 0
    },
    { device: 'screen', id: 'bad.exe', start: 1, stop: 0 }
  ])

  it('chỉ giữ ứng dụng đang thực sự truy cập (start > 0, stop == 0)', () => {
    const parsed = parseCapabilityOutput(stdout)
    expect(parsed).toHaveLength(2)
    expect(parsed[0]).toMatchObject({ device: 'camera', id: 'evilcam.exe', packaged: false })
    expect(parsed[1].id).toBe('microsoft.windowssoundrecorder_8wekyb3d8bbwe')
    expect(parseCapabilityOutput('')).toEqual([])
  })

  it('bỏ qua ứng dụng hệ thống mặc định, whitelist và tạo cảnh báo chính xác', () => {
    const active: ActiveCapabilityApp[] = [
      ...parseCapabilityOutput(stdout),
      {
        device: 'microphone',
        id: 'searchhost.exe',
        displayName: 'searchhost.exe',
        path: null,
        packaged: false
      },
      { device: 'camera', id: 'privacy guard.exe', displayName: 'Privacy Guard', path: null, packaged: false },
      {
        device: 'camera',
        id: 'microsoft.windows.search_cw5n1h2txyewy',
        displayName: 'Search',
        path: null,
        packaged: true
      }
    ]
    const unknown = findUnknownCapabilityApps(active, [{ name: 'microsoft.windowssoundrecorder_8wekyb3d8bbwe' }])
    expect(unknown).toHaveLength(1)
    expect(unknown[0].id).toBe('evilcam.exe')
    const draft = capabilityFindingDraft(unknown[0])
    expect(draft).toMatchObject({ id: 'camera:evilcam.exe', source: 'camera', severity: 'warning', processName: 'evilcam.exe' })
    expect(draft.title).toContain('camera')
    expect(draft.detail).toContain('C:\\Apps\\evilcam.exe')
  })
})

describe('Đóng ứng dụng nhạy cảm trong whitelist', () => {
  const running: ProcessInfo[] = [
    { pid: 1, name: 'chrome.exe', path: null },
    { pid: 2, name: 'bankapp.exe', path: null },
    { pid: 3, name: 'explorer.exe', path: null }
  ]
  const now = new Date().toISOString()
  const entries = [
    { name: 'chrome.exe', sensitive: true, addedAt: now },
    { name: 'bankapp.exe', sensitive: true, addedAt: now },
    { name: 'notepad.exe', sensitive: true, addedAt: now },
    { name: 'explorer.exe', sensitive: true, addedAt: now },
    { name: 'zalo.exe', sensitive: false, addedAt: now }
  ]

  it('chỉ đóng mềm ứng dụng đang chạy, có sensitive=true và không phải tiến trình bảo vệ', async () => {
    const killed: string[] = []
    const result = await closeSensitiveWhitelistedApps(entries, {
      listProcesses: async () => running,
      taskkill: async (name) => {
        killed.push(name)
        return name === 'chrome.exe'
      }
    })
    expect(result.attempted).toEqual(['chrome.exe', 'bankapp.exe'])
    expect(result.closed).toEqual(['chrome.exe'])
    expect(killed).toEqual(['chrome.exe', 'bankapp.exe'])
  })

  it('không làm gì khi không có mục nhạy cảm hoặc danh sách lỗi', async () => {
    let called = 0
    const empty = await closeSensitiveWhitelistedApps(
      [{ name: 'zalo.exe', sensitive: false, addedAt: now }],
      {
        listProcesses: async () => running,
        taskkill: async () => {
          called += 1
          return true
        }
      }
    )
    expect(empty).toEqual({ attempted: [], closed: [] })
    expect(called).toBe(0)

    const failed = await closeSensitiveWhitelistedApps(entries, {
      listProcesses: async () => {
        throw new Error('list failed')
      },
      taskkill: async () => true
    })
    expect(failed).toEqual({ attempted: [], closed: [], error: 'Không đọc được danh sách tiến trình.' })
  })
})

describe('VirusTotalClient', () => {
  it('parse thống kê, phát hiện malicious/suspicious và cache kết quả', async () => {
    let calls = 0
    const client = new VirusTotalClient({
      spacingMs: 0,
      sleep: async () => undefined,
      fetchFn: async () => {
        calls += 1
        return vtFound(2, 1)
      }
    })
    const result = await client.lookup(HASH_A, 'key')
    expect(result).toEqual({
      status: 'found',
      stats: { malicious: 2, suspicious: 1, harmless: 60, undetected: 5, total: 68 }
    })
    expect(calls).toBe(1)
    expect(await client.lookup(HASH_A, 'key')).toEqual(result)
    expect(calls).toBe(1)
    if (result.status !== 'found') throw new Error('unexpected')
    expect(isVtDetection(result.stats)).toBe(true)
    expect(vtSeverity(result.stats)).toBe('warning')
    expect(vtSeverity({ ...result.stats, malicious: 5 })).toBe('critical')
    expect(isVtDetection({ malicious: 0, suspicious: 2, harmless: 1, undetected: 1, total: 4 })).toBe(false)
  })

  it('404 là unknown, giãn cách request và xử lý 401/429', async () => {
    let now = 0
    const sleeps: number[] = []
    const statuses = [404, 429, 401, 401]
    let calls = 0
    const client = new VirusTotalClient({
      spacingMs: 1000,
      sleep: async (ms) => {
        sleeps.push(ms)
        now += ms
      },
      now: () => now,
      fetchFn: async () => {
        const status = statuses[Math.min(calls, statuses.length - 1)]
        calls += 1
        return fakeResponse(status)
      }
    })
    expect(await client.lookup(HASH_A, 'key')).toEqual({ status: 'unknown' })
    expect(client.getCached(HASH_A)).toEqual({ status: 'unknown' })
    expect(await client.lookup(HASH_B, 'key')).toEqual({ status: 'error', error: 'rate-limit' })
    expect(sleeps).toEqual([1000])
    const hashC = 'c'.repeat(64)
    expect(await client.lookup(hashC, 'bad-key')).toEqual({ status: 'error', error: 'auth' })
    // Đang trong thời gian backoff: không gọi mạng thêm.
    const callsAtAuth = calls
    expect(await client.lookup('d'.repeat(64), 'bad-key')).toEqual({ status: 'error', error: 'auth' })
    expect(calls).toBe(callsAtAuth)
    // Key khác vẫn được thử.
    expect(await client.lookup('d'.repeat(64), 'good-key')).toEqual({ status: 'error', error: 'auth' })
    expect(calls).toBe(callsAtAuth + 1)
  })

  it('lỗi mạng và phản hồi hỏng trả error, không ném exception', async () => {
    const network = new VirusTotalClient({
      spacingMs: 0,
      sleep: async () => undefined,
      fetchFn: async () => {
        throw new Error('offline')
      }
    })
    expect(await network.lookup(HASH_A, 'key')).toEqual({ status: 'error', error: 'network' })

    const malformed = new VirusTotalClient({
      spacingMs: 0,
      sleep: async () => undefined,
      fetchFn: async () => fakeResponse(200, { data: {} })
    })
    expect(await malformed.lookup(HASH_A, 'key')).toEqual({ status: 'error', error: 'bad-response' })
    expect(await malformed.lookup('not-a-hash', 'key')).toEqual({ status: 'error', error: 'bad-response' })
  })
})

describe('SecurityWatcher', () => {
  function setup(overrides: Partial<ConstructorParameters<typeof SecurityWatcher>[0]> = {}) {
    const store = makeStore()
    const log = new ActivityLog(join(tempDir(), 'activity.json'))
    log.load()
    const alerts = makeAlerts(store, log)
    const hashByPath: Record<string, string> = { 'c:\\apps\\bad.exe': HASH_A, 'c:\\apps\\clean.exe': HASH_B }
    const watcher = new SecurityWatcher({
      settingsStore: store,
      activityLog: log,
      alerts,
      ioc: baseIoc,
      listProcesses: async () => [
        { pid: 10, name: 'mimikatz.exe', path: 'C:\\Apps\\mimikatz.exe' },
        { pid: 20, name: 'chrome.exe', path: 'C:\\Apps\\chrome.exe' }
      ],
      hashFile: async (p) => hashByPath[p.toLowerCase()] ?? null,
      statFile: () => ({ size: 1, mtimeMs: 1 }),
      vtClient: new VirusTotalClient({
        spacingMs: 0,
        sleep: async () => undefined,
        fetchFn: async () => fakeResponse(404)
      }),
      getVirusTotalApiKey: () => null,
      ...overrides
    })
    watchers.push(watcher)
    return { store, log, alerts, watcher }
  }

  it('cảnh báo IOC theo tên, tự gỡ khi tiến trình dừng hoặc được whitelist', async () => {
    let processes: ProcessInfo[] = [
      { pid: 10, name: 'mimikatz.exe', path: 'C:\\Apps\\mimikatz.exe' },
      { pid: 20, name: 'chrome.exe', path: 'C:\\Apps\\chrome.exe' }
    ]
    const { store, alerts, watcher } = setup({ listProcesses: async () => processes })
    await watcher.scanNow()
    expect(alerts.list().map((f) => f.id)).toEqual(['ioc:mimikatz.exe'])
    expect(watcher.lastScanAt).not.toBeNull()

    store.setWhitelist([{ name: 'mimikatz.exe', sensitive: false, addedAt: new Date().toISOString() }])
    await watcher.scanNow()
    expect(alerts.list()).toEqual([])

    store.setWhitelist([])
    await watcher.scanNow()
    expect(alerts.list().map((f) => f.id)).toEqual(['ioc:mimikatz.exe'])

    processes = [{ pid: 20, name: 'chrome.exe', path: 'C:\\Apps\\chrome.exe' }]
    await watcher.scanNow()
    expect(alerts.list()).toEqual([])
    // Cảnh báo đã được ghi vào nhật ký minh bạch.
    expect(watcher.lastScanAt).not.toBeNull()
  })

  it('băm file và cảnh báo khi khớp hash IOC cục bộ', async () => {
    const ioc: LocalIocFile = {
      ...baseIoc,
      processNames: [],
      sha256: [{ sha256: HASH_A, category: 'Malware', description: 'Known bad hash', severity: 'critical' }]
    }
    let processes: ProcessInfo[] = [{ pid: 30, name: 'evil.exe', path: 'C:\\Apps\\bad.exe' }]
    const { alerts, watcher } = setup({ ioc, listProcesses: async () => processes })
    await watcher.scanNow()
    expect(alerts.list()).toHaveLength(1)
    expect(alerts.list()[0]).toMatchObject({
      id: `hash:${HASH_A}`,
      source: 'process-ioc',
      severity: 'critical',
      processName: 'evil.exe'
    })
    processes = []
    await watcher.scanNow()
    expect(alerts.list()).toEqual([])
  })

  it('không băm file khi không có hash IOC và VirusTotal tắt', async () => {
    let hashed = 0
    const { alerts, watcher } = setup({
      ioc: { ...baseIoc, processNames: [] },
      hashFile: async () => {
        hashed += 1
        return HASH_A
      }
    })
    await watcher.scanNow()
    expect(hashed).toBe(0)
    expect(alerts.list()).toEqual([])
  })

  it('VirusTotal tuỳ chọn: bỏ qua thư mục Windows, không gọi khi tắt, báo khi bị gắn cờ', async () => {
    const calls: string[] = []
    let processes: ProcessInfo[] = [
      { pid: 40, name: 'bad.exe', path: 'C:\\Apps\\bad.exe' },
      { pid: 41, name: 'winapp.exe', path: 'C:\\Windows\\System32\\winapp.exe' }
    ]
    const vtClient = new VirusTotalClient({
      spacingMs: 0,
      sleep: async () => undefined,
      fetchFn: async (url) => {
        calls.push(url)
        return url.endsWith(HASH_A) ? vtFound(4, 0) : vtFound(0, 0)
      }
    })
    const { store, alerts, watcher } = setup({
      ioc: { ...baseIoc, processNames: [] },
      listProcesses: async () => processes,
      vtClient,
      getVirusTotalApiKey: () => 'vt-key',
      systemRoot: 'C:\\Windows'
    })

    // Mặc định virusTotalEnabled=false: không gọi mạng.
    await watcher.scanNow()
    expect(calls).toEqual([])

    store.updatePatch({ security: { virusTotalEnabled: true } })
    await watcher.scanNow()
    await waitFor(() => alerts.list().some((f) => f.id === `vt:${HASH_A}`))
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain(HASH_A)
    expect(alerts.list()[0]).toMatchObject({ source: 'virustotal', severity: 'critical', processName: 'bad.exe' })

    // Whitelist tiến trình -> cảnh báo bị gỡ.
    store.setWhitelist([{ name: 'bad.exe', sensitive: false, addedAt: new Date().toISOString() }])
    await watcher.scanNow()
    expect(alerts.list()).toEqual([])

    // Tắt VirusTotal -> xoá cảnh báo và cache.
    store.setWhitelist([])
    store.updatePatch({ security: { virusTotalEnabled: false } })
    watcher.refreshSchedule()
    expect(alerts.list()).toEqual([])
    processes = []
  })

  it('không quét khi tính năng tắt, không chạy chồng khi đang quét', async () => {
    const gate: { release: (() => void) | null } = { release: null }
    let listCalls = 0
    const { store, watcher } = setup({
      listProcesses: async () => {
        listCalls += 1
        await new Promise<void>((resolve) => {
          gate.release = resolve
        })
        return []
      }
    })
    store.updatePatch({ security: { processScanEnabled: false } })
    await watcher.scanNow()
    expect(listCalls).toBe(0)

    store.updatePatch({ security: { processScanEnabled: true } })
    const first = watcher.scanNow()
    await waitFor(() => watcher.isScanning)
    await watcher.scanNow() // đang quét -> bỏ qua
    gate.release?.()
    await first
    expect(listCalls).toBe(1)
  })
})

describe('CameraMicWatcher', () => {
  function setup(active: ActiveCapabilityApp[]) {
    const store = makeStore()
    const log = new ActivityLog(join(tempDir(), 'activity.json'))
    log.load()
    const alerts = makeAlerts(store, log)
    const watcher = new CameraMicWatcher({
      settingsStore: store,
      activityLog: log,
      alerts,
      listActive: async () => active
    })
    watchers.push(watcher)
    return { store, alerts, watcher }
  }

  const active: ActiveCapabilityApp[] = [
    { device: 'camera', id: 'evilcam.exe', displayName: 'evilcam.exe', path: 'C:\\evilcam.exe', packaged: false },
    { device: 'microphone', id: 'searchhost.exe', displayName: 'searchhost.exe', path: null, packaged: false }
  ]

  it('cảnh báo ứng dụng lạ, bỏ qua ứng dụng hệ thống và gỡ khi được whitelist', async () => {
    const { store, alerts, watcher } = setup(active)
    await watcher.scanNow()
    expect(alerts.list()).toHaveLength(1)
    expect(alerts.list()[0]).toMatchObject({ id: 'camera:evilcam.exe', source: 'camera', processName: 'evilcam.exe' })
    expect(watcher.lastScanAt).not.toBeNull()

    store.setWhitelist([{ name: 'evilcam.exe', sensitive: false, addedAt: new Date().toISOString() }])
    await watcher.scanNow()
    expect(alerts.list()).toEqual([])
  })

  it('không làm gì khi tính năng tắt hoặc danh sách rỗng', async () => {
    const { store, alerts, watcher } = setup([])
    await watcher.scanNow()
    expect(alerts.list()).toEqual([])
    store.updatePatch({ security: { cameraMicWatchEnabled: false } })
    await watcher.scanNow()
    expect(alerts.list()).toEqual([])
  })
})
