import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * Trạng thái khóa bền vững dùng chung giữa tiến trình chính và tiến trình canh gác (guardian).
 *
 * - `lock-state.json`: được ghi mỗi khi app khóa / mở khóa. Nếu tồn tại khi app khởi động,
 *   nghĩa là lần chạy trước bị tắt ngang trong lúc đang khóa → app vào thẳng màn hình khóa.
 * - `update.lock`: cờ tạm thời do trình cài đặt / trình gỡ cài đặt tạo ra (qua biến môi trường
 *   `PRIVACY_GUARD_MAINTENANCE`) để guardian tạm ngừng canh gác trong lúc nâng cấp hoặc gỡ cài đặt.
 *   Cờ này KHÔNG mở khóa màn hình và tự hết hiệu lực sau một thời gian ngắn.
 */

export interface LockState {
  locked: boolean
  lockedAt: string
  pid: number
  tamper?: 'console' | 'killed' | null
  tamperAt?: string | null
}

const UPDATE_LOCK_TTL_MS = 30 * 60 * 1000

export class LockStateStore {
  readonly statePath: string
  readonly updateLockPath: string

  constructor(directory: string) {
    this.statePath = join(directory, 'lock-state.json')
    this.updateLockPath = join(directory, 'update.lock')
  }

  read(): LockState | null {
    try {
      if (!existsSync(this.statePath)) return null
      const parsed = JSON.parse(readFileSync(this.statePath, 'utf8')) as Partial<LockState>
      if (typeof parsed?.locked !== 'boolean') return null
      return {
        locked: parsed.locked,
        lockedAt: typeof parsed.lockedAt === 'string' ? parsed.lockedAt : '',
        pid: typeof parsed.pid === 'number' ? parsed.pid : 0,
        tamper: parsed.tamper === 'console' || parsed.tamper === 'killed' ? parsed.tamper : null,
        tamperAt: typeof parsed.tamperAt === 'string' ? parsed.tamperAt : null
      }
    } catch {
      return null
    }
  }

  isLockedNow(): boolean {
    return this.read()?.locked === true
  }

  private write(state: LockState): void {
    try {
      mkdirSync(dirname(this.statePath), { recursive: true })
      // Ghi trực tiếp một lần để guardian đọc được ngay, không để lại file tạm.
      writeFileSync(this.statePath, `${JSON.stringify(state, null, 2)}\n`, 'utf8')
    } catch {
      // Không ghi được file trạng thái không được làm hỏng luồng khóa.
    }
  }

  setLocked(locked: boolean): void {
    this.write({ locked, lockedAt: locked ? new Date().toISOString() : '', pid: process.pid, tamper: null, tamperAt: null })
  }

  markTamper(kind: 'console' | 'killed'): void {
    const current = this.read()
    this.write({
      locked: true,
      lockedAt: current?.lockedAt || new Date().toISOString(),
      pid: current?.pid ?? process.pid,
      tamper: kind,
      tamperAt: new Date().toISOString()
    })
  }

  clearTamper(): void {
    const current = this.read()
    if (!current || !current.tamper) return
    this.write({ ...current, tamper: null, tamperAt: null })
  }

  beginMaintenance(reason: string): void {
    try {
      mkdirSync(dirname(this.updateLockPath), { recursive: true })
      // Kèm pid tiến trình bảo trì (trình cài đặt/gỡ cài đặt) để chỉ tiến trình đang chạy cờ mới
      // được phép nhường đường trong đúng vòng đời của nó (không thể lạm dụng cờ cũ để mở khóa).
      writeFileSync(this.updateLockPath, JSON.stringify({ reason, pid: process.pid, at: new Date().toISOString() }), 'utf8')
    } catch {
      // bỏ qua
    }
  }

  /**
   * Cờ bảo trì chỉ có hiệu lực khi còn mới VÀ tiến trình tạo cờ (nếu ghi kèm pid) vẫn đang chạy.
   * Cờ do người dùng tự tạo (không có pid hợp lệ) không được tính.
   */
  isMaintenanceActive(now = Date.now()): boolean {
    try {
      if (!existsSync(this.updateLockPath)) return false
      const stat = statSync(this.updateLockPath)
      if (now - stat.mtimeMs > UPDATE_LOCK_TTL_MS) {
        this.clearMaintenance()
        return false
      }
      const raw = readFileSync(this.updateLockPath, 'utf8')
      const parsed = JSON.parse(raw) as { pid?: unknown }
      const pid = typeof parsed?.pid === 'number' ? parsed.pid : 0
      if (!Number.isInteger(pid) || pid <= 1) return false
      try {
        process.kill(pid, 0)
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code !== 'EPERM') {
          this.clearMaintenance()
          return false
        }
      }
      return true
    } catch {
      return false
    }
  }

  clearMaintenance(): void {
    try {
      if (existsSync(this.updateLockPath)) unlinkSync(this.updateLockPath)
    } catch {
      // bỏ qua
    }
  }
}
