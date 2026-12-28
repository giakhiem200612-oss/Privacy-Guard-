import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { LockStateStore } from './lockStateStore'

export interface TamperGuardOptions {
  /** Đường dẫn tới guardian.js đã build (out/main/guardian.js). */
  guardianScript: string
  /** Tệp thực thi để chạy guardian (dev: electron.exe, packaged: Privacy Guard.exe). */
  execPath: string
  /** Tham số khởi động lại app khi guardian phát hiện tiến trình chính bị tắt ngang. */
  relaunchArgs: string[]
  /** Chạy khóa phiên Windows khi phát hiện tắt ngang (tắt trong kiểm thử tự động ở bản dev). */
  allowSessionLock: boolean
  userDataDir: string
  lockState: LockStateStore
  /** Gọi khi phát hiện cờ bảo trì (trình cài đặt/gỡ cài đặt đang chạy). */
  onMaintenance: () => void
  log?: (line: string) => void
}

/**
 * Phía tiến trình chính của cơ chế canh gác:
 * - Sinh tiến trình guardian (Node mode của chính Privacy Guard) mỗi khi màn hình khóa.
 * - Nếu guardian bị tắt ngang trong lúc vẫn đang khóa → tự sinh lại (trừ khi đang bảo trì/mở khóa).
 * - Khi thấy cờ `update.lock` do trình cài đặt/gỡ cài đặt tạo → dừng canh gác và báo để app thoát êm.
 */
export class TamperGuard {
  private child: ChildProcess | null = null
  private pollTimer: NodeJS.Timeout | null = null
  private respawnTimer: NodeJS.Timeout | null = null
  private stopping = false
  private maintenanceNotified = false
  private lastLog = ''

  constructor(private readonly options: TamperGuardOptions) {}

  get isGuardianRunning(): boolean {
    return Boolean(this.child && this.child.exitCode === null && !this.child.killed)
  }

  start(): void {
    if (process.platform !== 'win32') return
    if (this.pollTimer) return
    this.stopping = false
    this.pollTimer = setInterval(() => this.poll(), 500)
    this.poll()
  }

  stop(): void {
    this.stopping = true
    if (this.pollTimer) {
      clearInterval(this.pollTimer)
      this.pollTimer = null
    }
    if (this.respawnTimer) {
      clearTimeout(this.respawnTimer)
      this.respawnTimer = null
    }
    this.killChild()
  }

  private log(line: string): void {
    // Tránh ghi trùng lặp liên tiếp cùng một dòng.
    if (line === this.lastLog) return
    this.lastLog = line
    this.options.log?.(line)
  }

  private poll(): void {
    if (this.stopping) return
    if (this.options.lockState.isMaintenanceActive()) {
      if (!this.maintenanceNotified) {
        this.maintenanceNotified = true
        this.log('Phát hiện cờ bảo trì (cài đặt/gỡ cài đặt) — tạm dừng canh gác.')
        this.killChild()
        try {
          this.options.onMaintenance()
        } catch {
          // bỏ qua
        }
      }
      return
    }
    this.maintenanceNotified = false
    const locked = this.options.lockState.isLockedNow()
    if (locked) {
      if (!this.isGuardianRunning && !this.respawnTimer) this.spawnGuardian()
    } else if (this.isGuardianRunning) {
      // Màn hình đã mở khóa: guardian tự thoát khi đọc lock-state.json; nếu chậm quá thì dừng hẳn.
      this.respawnTimer = setTimeout(() => {
        this.respawnTimer = null
        if (!this.options.lockState.isLockedNow()) this.killChild()
      }, 2500)
    }
  }

  private spawnGuardian(): void {
    if (!existsSync(this.options.guardianScript)) {
      this.log(`Không tìm thấy guardian script: ${this.options.guardianScript}`)
      return
    }
    const payload = {
      userDataDir: this.options.userDataDir,
      mainPid: process.pid,
      execPath: this.options.execPath,
      relaunchArgs: this.options.relaunchArgs,
      noLock: !this.options.allowSessionLock
    }
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      PRIVACY_GUARD_GUARDIAN: JSON.stringify(payload)
    }
    delete env.ELECTRON_RENDERER_URL
    delete env.NODE_OPTIONS
    try {
      const child = spawn(this.options.execPath, [this.options.guardianScript], {
        env,
        stdio: 'ignore',
        windowsHide: true,
        // Tách nhóm tiến trình để guardian sống sót khi tiến trình chính bị tắt ngang (End task/SIGKILL).
        detached: true
      })
      child.unref()
      this.child = child
      child.on('error', (error) => this.log(`Lỗi khởi chạy guardian: ${error.message}`))
      child.on('exit', (code) => {
        if (this.child === child) this.child = null
        // Chỉ sinh lại khi guardian chết bất thường trong lúc màn hình vẫn khóa.
        // Guardian tự dừng có chủ đích (mở khóa / bảo trì / đã khởi động lại app) thì không sinh lại.
        if (this.stopping || this.options.lockState.isMaintenanceActive()) return
        const state = this.options.lockState.read()
        if (!state?.locked) return
        if (state.pid && state.pid !== process.pid) return
        this.log(`Guardian dừng bất thường (mã ${code ?? 'null'}) khi đang khóa — sẽ khởi động lại.`)
        if (!this.respawnTimer) {
          this.respawnTimer = setTimeout(() => {
            this.respawnTimer = null
            const latest = this.options.lockState.read()
            if (!this.stopping && latest?.locked && (!latest.pid || latest.pid === process.pid)) this.spawnGuardian()
          }, 1200)
        }
      })
    } catch (error) {
      this.log(`Không khởi chạy được guardian: ${String(error)}`)
    }
  }

  private killChild(): void {
    const child = this.child
    if (!child) return
    this.child = null
    try {
      if (child.exitCode === null && !child.killed) child.kill()
    } catch {
      // bỏ qua
    }
  }
}
