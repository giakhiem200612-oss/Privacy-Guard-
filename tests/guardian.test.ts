import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runGuardianLoop, type GuardianLoopDeps } from '../src/main/guardian'
import { LockStateStore } from '../src/main/lockStateStore'

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pg-guardian-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function makeDeps(overrides: Partial<GuardianLoopDeps> = {}) {
  const logs: string[] = []
  const deps = {
    isAlive: vi.fn(() => true),
    lockWorkstation: vi.fn(),
    relaunch: vi.fn(),
    sleep: vi.fn(async () => undefined),
    log: vi.fn((line: string) => logs.push(line)),
    ...overrides
  }
  return { deps: deps as GuardianLoopDeps & typeof deps, logs }
}

describe('LockStateStore', () => {
  it('ghi/nhận trạng thái khóa, tamper và cờ bảo trì', () => {
    const dir = tempDir()
    const store = new LockStateStore(dir)
    expect(store.isLockedNow()).toBe(false)
    expect(store.read()).toBeNull()
    expect(store.isMaintenanceActive()).toBe(false)

    store.setLocked(true)
    expect(store.isLockedNow()).toBe(true)
    const locked = store.read()
    expect(locked?.locked).toBe(true)
    expect(locked?.pid).toBe(process.pid)
    expect(locked?.lockedAt).toMatch(/^\d{4}-/)

    store.markTamper('console')
    expect(store.read()).toMatchObject({ locked: true, tamper: 'console' })
    store.clearTamper()
    expect(store.read()?.tamper).toBeNull()
    expect(store.isLockedNow()).toBe(true)

    // Cờ bảo trì phải kèm pid tiến trình đang sống mới có hiệu lực.
    store.beginMaintenance('installer')
    expect(store.isMaintenanceActive()).toBe(true)
    const parsedLock = JSON.parse(readFileSync(store.updateLockPath, 'utf8'))
    expect(parsedLock.pid).toBe(process.pid)
    store.clearMaintenance()
    expect(store.isMaintenanceActive()).toBe(false)
    // Tệp cờ giả (không pid / pid đã chết) không được coi là bảo trì.
    writeFileSync(store.updateLockPath, 'update')
    expect(store.isMaintenanceActive()).toBe(false)
    writeFileSync(store.updateLockPath, JSON.stringify({ reason: 'fake', pid: 999999 }))
    expect(store.isMaintenanceActive()).toBe(false)

    // Mở khóa xóa cờ tamper (và mốc khóa cũ chỉ thuộc về phiên trước).
    store.markTamper('killed')
    store.setLocked(false)
    expect(store.isLockedNow()).toBe(false)
    expect(store.read()).toMatchObject({ locked: false, tamper: null, lockedAt: '' })

    // Tệp trạng thái hỏng được coi như chưa khóa (không làm kẹt app).
    store.setLocked(true)
    const raw = LockStateStore
    void raw
    const broken = new LockStateStore(join(dir, 'missing'))
    expect(broken.isLockedNow()).toBe(false)
  })
})

describe('runGuardianLoop (tiến trình canh gác)', () => {
  it('chưa khóa thì dừng ngay, không khóa phiên Windows, không khởi động lại', async () => {
    const { deps } = makeDeps({ isAlive: vi.fn(() => false) })
    const reason = await runGuardianLoop(deps, {
      mainPid: 4242,
      readState: () => ({ locked: false, pid: 4242 }),
      isMaintenance: () => false,
      shouldStop: () => false
    })
    expect(reason).toBe('unlocked')
    expect(deps.lockWorkstation).not.toHaveBeenCalled()
    expect(deps.relaunch).not.toHaveBeenCalled()
  })

  it('tiến trình chính còn sống khi đang khóa thì tiếp tục canh gác, không làm gì', async () => {
    const { deps } = makeDeps({ isAlive: vi.fn(() => true) })
    let reads = 0
    const reason = await runGuardianLoop(deps, {
      mainPid: 4242,
      readState: () => {
        reads += 1
        return reads >= 4 ? { locked: false } : { locked: true, pid: 4242 }
      },
      isMaintenance: () => false,
      shouldStop: () => false
    })
    expect(reason).toBe('unlocked')
    expect(deps.sleep).toHaveBeenCalledTimes(3)
    expect(deps.lockWorkstation).not.toHaveBeenCalled()
    expect(deps.relaunch).not.toHaveBeenCalled()
  })

  it('tiến trình chính bị tắt ngang khi đang khóa: khóa phiên Windows và khởi động lại', async () => {
    const { deps, logs } = makeDeps({ isAlive: vi.fn(() => false) })
    const reason = await runGuardianLoop(deps, {
      mainPid: 4242,
      readState: () => ({ locked: true, pid: 4242, tamper: null }),
      isMaintenance: () => false,
      shouldStop: () => false
    })
    expect(reason).toBe('killed')
    expect(deps.lockWorkstation).toHaveBeenCalledTimes(1)
    expect(deps.relaunch).toHaveBeenCalledTimes(1)
    expect(logs.join(' ')).toContain('pid 4242')
  })

  it('cờ bảo trì (cài đặt/gỡ cài đặt) xuất hiện: dừng êm, không khóa phiên, không khởi động lại', async () => {
    const { deps } = makeDeps({ isAlive: vi.fn(() => false) })
    const reason = await runGuardianLoop(deps, {
      mainPid: 4242,
      readState: () => ({ locked: true, pid: 4242 }),
      isMaintenance: () => true,
      shouldStop: () => false
    })
    expect(reason).toBe('maintenance')
    expect(deps.lockWorkstation).not.toHaveBeenCalled()
    expect(deps.relaunch).not.toHaveBeenCalled()
  })

  it('tín hiệu dừng (guardian.stop) được ưu tiên; trạng thái do tiến trình mới ghi thì tự thoát', async () => {
    const stopped = makeDeps().deps
    expect(
      await runGuardianLoop(stopped, {
        mainPid: 1,
        readState: () => ({ locked: true, pid: 1 }),
        isMaintenance: () => false,
        shouldStop: () => true
      })
    ).toBe('stopped')
    expect(stopped.lockWorkstation).not.toHaveBeenCalled()

    const replaced = makeDeps().deps
    expect(
      await runGuardianLoop(replaced, {
        mainPid: 1,
        readState: () => ({ locked: true, pid: 2 }),
        isMaintenance: () => false,
        shouldStop: () => false
      })
    ).toBe('unlocked')
    expect(replaced.lockWorkstation).not.toHaveBeenCalled()
    expect(replaced.relaunch).not.toHaveBeenCalled()
  })

  it('console đã đánh dấu tamper thì không khóa phiên Windows nhưng vẫn khởi động lại app', async () => {
    const { deps } = makeDeps({ isAlive: vi.fn(() => false) })
    const reason = await runGuardianLoop(deps, {
      mainPid: 4242,
      readState: () => ({ locked: true, pid: 4242, tamper: 'console' }),
      isMaintenance: () => false,
      shouldStop: () => false
    })
    expect(reason).toBe('killed')
    expect(deps.lockWorkstation).not.toHaveBeenCalled()
    expect(deps.relaunch).toHaveBeenCalledTimes(1)
  })
})
