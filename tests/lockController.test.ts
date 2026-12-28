import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LockController, type LockUiPort, type PresenceScannerPort } from '../src/main/lockController'
import { ActivityLog } from '../src/main/services/activityLog'
import { AuthService } from '../src/main/services/authService'
import { FaceService } from '../src/main/services/faceService'
import { SecretsVault, type SecretProtector } from '../src/main/services/secretsVault'
import { SettingsStore } from '../src/main/services/settingsStore'
import type { PresenceScanResult } from '../src/shared/types'

const cleanupDirs: string[] = []
const running: LockController[] = []
afterEach(() => {
  while (running.length > 0) running.pop()?.stop()
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pg-lock-'))
  cleanupDirs.push(dir)
  return dir
}

function fakeProtector(): SecretProtector {
  const key = Buffer.alloc(32, 3)
  return {
    isAvailable: () => true,
    encryptString: (plain) => {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
      return Buffer.concat([iv, cipher.getAuthTag(), body])
    },
    decryptString: (encrypted) => {
      const decipher = createDecipheriv('aes-256-gcm', key, encrypted.subarray(0, 12))
      decipher.setAuthTag(encrypted.subarray(12, 28))
      return Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString('utf8')
    }
  }
}

function descriptor(seed: number, offset = 0): number[] {
  const values = new Array<number>(128).fill(0)
  values[0] = seed
  values[1] = offset
  return values
}

class FakeUi implements LockUiPort {
  opens = 0
  closes = 0
  focuses = 0
  failNextOpen = false
  open(): void {
    if (this.failNextOpen) {
      this.failNextOpen = false
      throw new Error('open failed')
    }
    this.opens += 1
  }
  close(): void {
    this.closes += 1
  }
  focus(): void {
    this.focuses += 1
  }
  isOpen(): boolean {
    return this.opens > this.closes
  }
}

class FakeScanner implements PresenceScannerPort {
  scanCalls = 0
  cancelCount = 0
  timeouts: number[] = []
  private pending: Array<(result: PresenceScanResult) => void> = []

  scan(timeoutMs: number): Promise<PresenceScanResult> {
    this.scanCalls += 1
    this.timeouts.push(timeoutMs)
    return new Promise((resolve) => {
      this.pending.push(resolve)
    })
  }
  cancel(): void {
    this.cancelCount += 1
    const pending = this.pending.shift()
    pending?.({ id: 'scan', matched: false, reason: 'cancelled' })
  }
  resolveNext(result: Omit<PresenceScanResult, 'id'>): void {
    const pending = this.pending.shift()
    if (!pending) throw new Error('Không có scan nào đang chờ')
    pending({ id: 'scan', ...result })
  }
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await Promise.resolve()
}

function setup(options: { withPassword?: boolean } = {}) {
  const dir = tempDir()
  const store = new SettingsStore(join(dir, 'settings.json'))
  store.load()
  store.updatePatch({ idleSeconds: 5 })
  const vault = new SecretsVault(join(dir, 'vault'), fakeProtector())
  vault.load()
  const auth = new AuthService(vault)
  if (options.withPassword !== false) {
    // Mặc định đặt sẵn mật khẩu ứng dụng để tự động khóa / Khóa ngay hoạt động.
    void auth.setAppPassword(undefined, 'app-pass-1')
  }
  const faces = new FaceService(vault)
  const log = new ActivityLog(join(dir, 'activity.json'))
  log.load()
  const ui = new FakeUi()
  const scanner = new FakeScanner()
  let now = 1_800_000_000_000
  let idle = 0
  const closeSensitive = vi.fn(async () => ({ attempted: ['chrome.exe'], closed: ['chrome.exe'] }))
  let quitCount = 0
  const changes: Array<{ locked: boolean; checking: boolean }> = []
  const state = { locked: false, tamper: null as 'console' | 'killed' | null }
  const tamperEvents: string[] = []

  const controller = new LockController({
    settingsStore: store,
    authService: auth,
    faceService: faces,
    activityLog: log,
    lockUi: ui,
    presenceScanner: scanner,
    closeSensitiveApps: closeSensitive,
    idleProvider: () => idle,
    accountName: 'Tester',
    machineName: 'TEST-PC',
    lockState: {
      isLockedNow: () => state.locked,
      setLocked: (locked) => {
        state.locked = locked
        if (locked) state.tamper = null
      },
      markTamper: (kind) => {
        state.tamper = kind
      }
    },
    onTamperDetected: (kind) => tamperEvents.push(kind),
    onStateChanged: () => changes.push({ locked: controller.isLocked, checking: controller.isCheckingPresence }),
    requestQuit: () => {
      quitCount += 1
    },
    now: () => now,
    presenceHoldMs: 60_000,
    setIntervalFn: (() => {
      throw new Error('test không dùng timer thật')
    }) as unknown as (handler: () => void, ms: number) => NodeJS.Timeout,
    clearIntervalFn: (() => undefined) as unknown as (handle: NodeJS.Timeout) => void
  })
  running.push(controller)

  return {
    store,
    vault,
    auth,
    faces,
    log,
    ui,
    scanner,
    closeSensitive,
    controller,
    changes,
    tamperEvents,
    lockState: state,
    get quitCount() {
      return quitCount
    },
    setIdle(value: number) {
      idle = value
    },
    advance(ms: number) {
      now += ms
      return now
    },
    get now() {
      return now
    },
    tick() {
      controller.tick(now)
    }
  }
}

async function ensurePassword(ctx: ReturnType<typeof setup>): Promise<void> {
  if (!ctx.auth.hasAppPassword()) await ctx.auth.setAppPassword(undefined, 'app-pass-1')
}

async function enrollFace(ctx: ReturnType<typeof setup>): Promise<void> {
  ctx.faces.enroll([descriptor(0.2, 0), descriptor(0.2, 0.01), descriptor(0.2, -0.01)], 'test-model')
  ctx.store.updatePatch({ face: { enabled: true } })
}

describe('LockController - idle & mật khẩu', () => {
  it('chưa khóa khi idle dưới ngưỡng, khóa khi đạt ngưỡng; không khóa lặp lại', () => {
    const ctx = setup()
    ctx.setIdle(4)
    ctx.tick()
    expect(ctx.controller.isLocked).toBe(false)
    expect(ctx.ui.opens).toBe(0)

    ctx.setIdle(5)
    ctx.tick()
    expect(ctx.controller.isLocked).toBe(true)
    expect(ctx.ui.opens).toBe(1)
    expect(ctx.log.list(1)[0].title).toContain('không hoạt động')

    const now = ctx.advance(5000)
    ctx.controller.tick(now)
    expect(ctx.ui.opens).toBe(1)
  })

  it('tôn trọng tạm dừng và tắt tự khóa, nhưng "Khóa ngay" vẫn hoạt động', async () => {
    const ctx = setup()
    await ensurePassword(ctx)
    ctx.store.updatePatch({ paused: true })
    ctx.setIdle(100)
    ctx.tick()
    expect(ctx.controller.isLocked).toBe(false)
    ctx.store.updatePatch({ paused: false, autoLockEnabled: false })
    ctx.tick()
    expect(ctx.controller.isLocked).toBe(false)
    ctx.store.updatePatch({ autoLockEnabled: true, paused: true })

    ctx.controller.lockNow()
    expect(ctx.controller.isLocked).toBe(true)
    expect(ctx.ui.opens).toBe(1)
    expect(await ctx.controller.submitPassword('app-pass-1', 'app', 'unlock')).toEqual({ ok: true })
    expect(ctx.controller.isLocked).toBe(false)
    expect(ctx.ui.closes).toBe(1)
  })

  it('mở khóa bằng mật khẩu đúng; sau khi mở khóa phải có thao tác mới tự khóa lại', async () => {
    const ctx = setup()
    await ensurePassword(ctx)
    ctx.setIdle(5)
    ctx.tick()
    expect(ctx.controller.isLocked).toBe(true)

    const wrong = await ctx.controller.submitPassword('sai-mat-khau', 'app', 'unlock')
    expect(wrong).toMatchObject({ ok: false, error: 'Mật khẩu ứng dụng không đúng.', attempts: 1 })
    expect(await ctx.controller.submitPassword('', 'app', 'unlock')).toMatchObject({ ok: false, error: 'Vui lòng nhập mật khẩu.' })
    expect(ctx.controller.isLocked).toBe(true)

    expect(await ctx.controller.submitPassword('app-pass-1', 'app', 'unlock')).toEqual({ ok: true })
    expect(ctx.controller.isLocked).toBe(false)
    expect(ctx.ui.closes).toBe(1)

    // idle vẫn cao (chưa có input): chưa khóa lại.
    const now = ctx.advance(1000)
    ctx.controller.tick(now)
    expect(ctx.controller.isLocked).toBe(false)

    // Có thao tác (idle nhỏ), sau đó rời đi đủ ngưỡng -> khóa lại.
    ctx.setIdle(1)
    ctx.controller.tick(now)
    ctx.setIdle(5)
    ctx.controller.tick(now + 1000)
    expect(ctx.controller.isLocked).toBe(true)
    expect(ctx.ui.opens).toBe(2)
  })

  it('không dùng mật khẩu Windows: chế độ windows bị từ chối, sai mật khẩu app mới tính là nhập sai', async () => {
    const ctx = setup()
    ctx.controller.lockNow()

    const rejected = await ctx.controller.submitPassword('win-pass', 'windows', 'unlock')
    expect(rejected).toMatchObject({ ok: false, error: 'Phương thức xác thực không hợp lệ.' })
    expect(rejected.attempts).toBeUndefined()
    expect(ctx.controller.isLocked).toBe(true)

    const wrong = await ctx.controller.submitPassword('win-pass', 'app', 'unlock')
    expect(wrong).toMatchObject({ ok: false, error: 'Mật khẩu ứng dụng không đúng.', attempts: 1 })

    expect(await ctx.controller.submitPassword('app-pass-1', 'app', 'unlock')).toEqual({ ok: true })
    expect(ctx.controller.isLocked).toBe(false)
  })

  it('chưa đặt mật khẩu ứng dụng thì Khóa ngay và tự động khóa không chạy', async () => {
    const ctx = setup({ withPassword: false })
    ctx.controller.lockNow()
    expect(ctx.controller.isLocked).toBe(false)
    expect(ctx.ui.opens).toBe(0)

    ctx.setIdle(100)
    ctx.tick()
    expect(ctx.controller.isLocked).toBe(false)
    expect(ctx.ui.opens).toBe(0)

    // Đặt mật khẩu xong mới khóa được.
    await ensurePassword(ctx)
    ctx.controller.lockNow()
    expect(ctx.controller.isLocked).toBe(true)
    expect(ctx.ui.opens).toBe(1)
  })

  it('khôi phục màn hình khóa khi khởi động lại trong lúc lock-state đang khóa', async () => {
    const dir = tempDir()
    const store = new SettingsStore(join(dir, 'settings.json'))
    store.load()
    store.updatePatch({ idleSeconds: 5 })
    const vault = new SecretsVault(join(dir, 'vault'), fakeProtector())
    vault.load()
    const auth = new AuthService(vault)
    void auth.setAppPassword(undefined, 'app-pass-1')
    const faces = new FaceService(vault)
    const log = new ActivityLog(join(dir, 'activity.json'))
    log.load()
    const ui = new FakeUi()
    const scanner = new FakeScanner()
    const tamperEvents: string[] = []
    const state = { locked: true, tamper: 'console' as 'console' | 'killed' | null }
    const controller = new LockController({
      settingsStore: store,
      authService: auth,
      faceService: faces,
      activityLog: log,
      lockUi: ui,
      presenceScanner: scanner,
      idleProvider: () => 0,
      accountName: 'Tester',
      machineName: 'TEST-PC',
      lockState: {
        isLockedNow: () => state.locked,
        setLocked: (locked) => {
          state.locked = locked
        },
        markTamper: (kind) => {
          state.tamper = kind
        }
      },
      onTamperDetected: (kind) => tamperEvents.push(kind),
      now: () => 1_800_000_000_000,
      setIntervalFn: (() => ({ unref: () => undefined }) as unknown as NodeJS.Timeout) as unknown as (handler: () => void, ms: number) => NodeJS.Timeout,
      clearIntervalFn: (() => undefined) as unknown as (handle: NodeJS.Timeout) => void
    })
    running.push(controller)
    controller.start()
    controller.stop()
    expect(controller.isLocked).toBe(true)
    expect(ui.opens).toBe(1)
    expect(tamperEvents).toEqual(['killed'])
    expect(log.list(1)[0].title).toContain('khôi phục màn hình khóa')
    expect(await controller.submitPassword('app-pass-1', 'app', 'unlock')).toEqual({ ok: true })
    expect(state.locked).toBe(false)
  })

  it('ghi nhận can thiệp từ bên ngoài (cố tắt/mở khóa) mà không tự mở khóa', () => {
    const ctx = setup()
    ctx.controller.lockNow()
    ctx.controller.flagExternalTamper('console')
    expect(ctx.lockState.tamper).toBe('console')
    expect(ctx.tamperEvents).toEqual(['console'])
    expect(ctx.controller.isLocked).toBe(true)
    expect(ctx.lockState.locked).toBe(true)
  })

  it('thoát ứng dụng sau khi xác thực đúng (intent=exit) và gọi requestQuit', async () => {
    const ctx = setup()
    await ensurePassword(ctx)
    ctx.controller.lockNow()
    const before = ctx.quitCount
    const result = await ctx.controller.submitPassword('app-pass-1', 'app', 'exit')
    expect(result).toEqual({ ok: true })
    expect(ctx.controller.isLocked).toBe(false)
    expect(ctx.ui.closes).toBe(1)
    expect(ctx.quitCount).toBe(before + 1)
    expect(ctx.log.list(1)[0].title).toContain('thoát Privacy Guard')
  })

  it('không xác thực khi không ở trạng thái khóa', async () => {
    const ctx = setup()
    expect(await ctx.controller.submitPassword('x', 'app', 'unlock')).toMatchObject({ ok: false })
  })
})

describe('LockController - Face Lock', () => {
  it('kiểm tra hiện diện khi đủ idle: nhận diện đúng thì không khóa, giữ chỗ 60 giây', async () => {
    const ctx = setup()
    await enrollFace(ctx)
    ctx.setIdle(5)
    ctx.tick()
    expect(ctx.controller.isCheckingPresence).toBe(true)
    expect(ctx.ui.opens).toBe(0)
    await flush()
    expect(ctx.scanner.scanCalls).toBe(1)
    expect(ctx.scanner.timeouts).toEqual([4500])

    ctx.scanner.resolveNext({ matched: true, reason: 'matched' })
    await flush()
    expect(ctx.controller.isCheckingPresence).toBe(false)
    expect(ctx.controller.isLocked).toBe(false)
    expect(ctx.ui.opens).toBe(0)

    // Trong 60 giây giữ chỗ: không quét lại, không khóa.
    ctx.controller.tick(ctx.advance(30_000))
    expect(ctx.scanner.scanCalls).toBe(1)
    expect(ctx.controller.isLocked).toBe(false)

    // Hết 60 giây, vẫn idle: quét lại; lần này không nhận diện -> khóa.
    ctx.controller.tick(ctx.advance(31_000))
    expect(ctx.controller.isCheckingPresence).toBe(true)
    await flush()
    expect(ctx.scanner.scanCalls).toBe(2)
    ctx.scanner.resolveNext({ matched: false, reason: 'timeout' })
    await flush()
    expect(ctx.controller.isLocked).toBe(true)
    expect(ctx.ui.opens).toBe(1)
    expect(ctx.log.list(1)[0].detail).toContain('Không nhận diện được chủ máy')
  })

  it('người dùng quay lại khi đang kiểm tra hiện diện: huỷ quét, không khóa', async () => {
    const ctx = setup()
    await enrollFace(ctx)
    ctx.setIdle(5)
    ctx.tick()
    await flush()
    expect(ctx.scanner.scanCalls).toBe(1)
    const cancelBefore = ctx.scanner.cancelCount

    ctx.setIdle(1)
    ctx.tick()
    expect(ctx.scanner.cancelCount).toBe(cancelBefore + 1)
    expect(ctx.controller.isCheckingPresence).toBe(false)
    // Kết quả đến muộn cũng bị bỏ qua.
    await flush()
    expect(ctx.controller.isLocked).toBe(false)
    expect(ctx.ui.opens).toBe(0)
  })

  it('camera lỗi hoặc hết giờ khi kiểm tra hiện diện: khóa màn hình với lý do rõ ràng', async () => {
    const ctx = setup()
    await enrollFace(ctx)
    ctx.setIdle(5)
    ctx.tick()
    await flush()
    ctx.scanner.resolveNext({ matched: false, reason: 'no-camera' })
    await flush()
    expect(ctx.controller.isLocked).toBe(true)
    expect(ctx.log.list(1)[0].detail).toContain('Không truy cập được camera')
  })

  it('mở khóa bằng khuôn mặt đúng, từ chối khuôn mặt sai và không tính là nhập sai mật khẩu', async () => {
    const ctx = setup()
    await enrollFace(ctx)
    await ensurePassword(ctx)
    ctx.store.updatePatch({ lock: { closeSensitiveOnFailEnabled: true, failedAttemptsThreshold: 3 } })
    ctx.controller.lockNow()
    expect(ctx.controller.isLocked).toBe(true)

    expect(ctx.controller.verifyFaceFromLock(descriptor(0.9, 0))).toMatchObject({ matched: false })
    expect(ctx.controller.isLocked).toBe(true)
    expect(ctx.controller.verifyFaceFromLock([1, 2, 3])).toEqual({ matched: false })
    expect(ctx.closeSensitive).not.toHaveBeenCalled()

    const good = ctx.controller.verifyFaceFromLock(descriptor(0.2, 0.01))
    expect(good.matched).toBe(true)
    expect(ctx.controller.isLocked).toBe(false)
    expect(ctx.ui.closes).toBe(1)
    expect(ctx.log.list(1)[0].title).toBe('Đã mở khóa bằng khuôn mặt')
  })

  it('tắt Face Lock khi đang kiểm tra hiện diện sẽ huỷ quét; tick sau tự khóa bằng mật khẩu', async () => {
    const ctx = setup()
    await enrollFace(ctx)
    ctx.setIdle(5)
    ctx.tick()
    await flush()
    ctx.store.updatePatch({ face: { enabled: false } })
    ctx.controller.notifySettingsChanged()
    expect(ctx.controller.isCheckingPresence).toBe(false)
    expect(ctx.controller.isLocked).toBe(false)
    ctx.tick()
    expect(ctx.controller.isLocked).toBe(true)
    expect(ctx.ui.opens).toBe(1)
  })

  it('không kiểm tra hiện diện khi chưa đăng ký khuôn mặt dù bật Face Lock', () => {
    const ctx = setup()
    ctx.store.updatePatch({ face: { enabled: true } })
    ctx.setIdle(5)
    ctx.tick()
    expect(ctx.scanner.scanCalls).toBe(0)
    expect(ctx.controller.isLocked).toBe(true)
  })
})

describe('LockController - đóng ứng dụng nhạy cảm sau N lần nhập sai', () => {
  it('mặc định TẮT: nhập sai nhiều lần không đóng ứng dụng nào', async () => {
    const ctx = setup()
    await ensurePassword(ctx)
    ctx.store.updatePatch({ lock: { failedAttemptsThreshold: 3 } })
    ctx.controller.lockNow()
    for (let i = 0; i < 5; i += 1) {
      const result = await ctx.controller.submitPassword('wrong', 'app', 'unlock')
      expect(result.remainingBeforeClose).toBeNull()
    }
    expect(ctx.closeSensitive).not.toHaveBeenCalled()
    expect(ctx.controller.isLocked).toBe(true)
  })

  it('khi bật: chỉ kích hoạt đúng một lần tại ngưỡng, trả về danh sách đã đóng và thông báo', async () => {
    const ctx = setup()
    await ensurePassword(ctx)
    ctx.store.updatePatch({ lock: { closeSensitiveOnFailEnabled: true, failedAttemptsThreshold: 3 } })
    ctx.controller.lockNow()

    const first = await ctx.controller.submitPassword('wrong', 'app', 'unlock')
    expect(first).toMatchObject({ ok: false, attempts: 1, remainingBeforeClose: 2, closedApps: undefined })
    const second = await ctx.controller.submitPassword('wrong', 'app', 'unlock')
    expect(second).toMatchObject({ attempts: 2, remainingBeforeClose: 1 })
    expect(ctx.closeSensitive).not.toHaveBeenCalled()

    const third = await ctx.controller.submitPassword('wrong', 'app', 'unlock')
    expect(third).toMatchObject({ ok: false, attempts: 3, remainingBeforeClose: null, closedApps: ['chrome.exe'] })
    expect(third.notice).toContain('chrome.exe')
    expect(ctx.closeSensitive).toHaveBeenCalledTimes(1)

    const fourth = await ctx.controller.submitPassword('wrong', 'app', 'unlock')
    expect(fourth.remainingBeforeClose).toBeNull()
    expect(fourth.closedApps).toBeUndefined()
    expect(ctx.closeSensitive).toHaveBeenCalledTimes(1)
    expect(ctx.log.list().some((entry) => entry.title.includes('Kích hoạt đóng ứng dụng nhạy cảm'))).toBe(true)

    // Mở khóa rồi khóa lại: bộ đếm và cờ kích hoạt được đặt lại.
    await ctx.controller.submitPassword('app-pass-1', 'app', 'unlock')
    ctx.controller.lockNow()
    for (let i = 0; i < 2; i += 1) await ctx.controller.submitPassword('wrong', 'app', 'unlock')
    expect(ctx.closeSensitive).toHaveBeenCalledTimes(1)
    await ctx.controller.submitPassword('wrong', 'app', 'unlock')
    expect(ctx.closeSensitive).toHaveBeenCalledTimes(2)
  })
})

describe('LockController - lối thoát khẩn cấp & lỗi mở overlay', () => {
  it('không có mật khẩu ứng dụng và không Face Lock thì lối thoát khẩn cấp vẫn mở (không bao giờ tự khoá vĩnh viễn)', async () => {
    // Dù bình thường không thể khóa khi chưa có mật khẩu, trạng thái khóa vẫn có thể tới từ
    // lock-state.json cũ (ví dụ nâng cấp từ phiên bản trước) → vẫn phải có lối thoát khẩn cấp.
    const ctx = setup({ withPassword: false })
    ctx.setIdle(5)
    ctx.tick()
    expect(ctx.controller.isLocked).toBe(false)

    // Mô phỏng khởi động lại với lock-state đang khóa.
    const dir = tempDir()
    const store = new SettingsStore(join(dir, 'settings.json'))
    store.load()
    const vault = new SecretsVault(join(dir, 'vault'), fakeProtector())
    vault.load()
    const ui = new FakeUi()
    const log = new ActivityLog(join(dir, 'activity.json'))
    log.load()
    let quit = 0
    const controller = new LockController({
      settingsStore: store,
      authService: new AuthService(vault),
      faceService: new FaceService(vault),
      activityLog: log,
      lockUi: ui,
      presenceScanner: new FakeScanner(),
      idleProvider: () => 0,
      accountName: 'Tester',
      machineName: 'TEST-PC',
      lockState: { isLockedNow: () => true, setLocked: () => undefined },
      requestQuit: () => {
        quit += 1
      },
      setIntervalFn: (() => ({}) as unknown as NodeJS.Timeout) as unknown as (handler: () => void, ms: number) => NodeJS.Timeout,
      clearIntervalFn: (() => undefined) as unknown as (handle: NodeJS.Timeout) => void
    })
    running.push(controller)
    controller.start()
    controller.stop()
    expect(controller.isLocked).toBe(true)
    expect(controller.getLockInfo(true).emergencyExitWithoutAuth).toBe(true)
    expect(controller.getLockInfo(true).appPasswordAvailable).toBe(false)
    expect(controller.emergencyExitWithoutAuth()).toBe(true)
    expect(controller.isLocked).toBe(false)
    expect(quit).toBe(1)
  })

  it('overlay mở lỗi: không kẹt ở trạng thái khóa ảo và thử lại ở tick sau', () => {
    const ctx = setup()
    ctx.ui.failNextOpen = true
    ctx.setIdle(5)
    ctx.tick()
    expect(ctx.controller.isLocked).toBe(false)
    expect(ctx.log.list(1)[0].title).toContain('Không mở được lớp khóa')
    ctx.tick()
    expect(ctx.controller.isLocked).toBe(true)
    expect(ctx.ui.opens).toBe(1)
  })

  it('start/stop dùng timer và huỷ scanner an toàn', () => {
    const ctx = setup()
    let handler: (() => void) | null = null
    let cleared = 0
    // Controller trong setup dùng setInterval giả; tạo controller riêng với timer giả.
    const controller = new LockController({
      settingsStore: ctx.store,
      authService: ctx.auth,
      faceService: ctx.faces,
      activityLog: ctx.log,
      lockUi: ctx.ui,
      presenceScanner: ctx.scanner,
      idleProvider: () => 0,
      accountName: 'T',
      machineName: 'M',
      setIntervalFn: ((fn: () => void) => {
        handler = fn
        return { fake: true } as unknown as NodeJS.Timeout
      }) as unknown as (handler: () => void, ms: number) => NodeJS.Timeout,
      clearIntervalFn: (() => {
        cleared += 1
      }) as unknown as (handle: NodeJS.Timeout) => void
    })
    running.push(controller)
    controller.start()
    controller.start() // idempotent
    expect(typeof handler).toBe('function')
    controller.stop()
    expect(cleared).toBe(1)
    expect(ctx.scanner.cancelCount).toBeGreaterThanOrEqual(1)
  })
})
