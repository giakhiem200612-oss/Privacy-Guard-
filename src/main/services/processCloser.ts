import { spawn } from 'node:child_process'
import { isProtectedAppName } from '../../shared/settings'
import type { WhitelistEntry } from '../../shared/types'
import type { ProcessInfo } from './iocMatcher'

export interface CloseSensitiveDeps {
  listProcesses: () => Promise<ProcessInfo[]>
  /** Gửi yêu cầu đóng mềm (WM_CLOSE), trả về true nếu taskkill thành công. */
  taskkill: (imageName: string) => Promise<boolean>
}

export interface CloseSensitiveResult {
  attempted: string[]
  closed: string[]
  error?: string
}

/**
 * Đóng mềm các ứng dụng NHẠY CẢM do chính người dùng thêm vào whitelist.
 * - Chỉ xét entry có sensitive=true; bỏ qua mọi tiến trình hệ thống / của Privacy Guard.
 * - Không dùng /F (không cưỡng chế kill) để hạn chế mất dữ liệu.
 * - Không bao giờ được gọi cho mục đích nào khác ngoài cơ chế sau N lần nhập sai mật khẩu.
 */
export async function closeSensitiveWhitelistedApps(
  entries: ReadonlyArray<WhitelistEntry>,
  deps: CloseSensitiveDeps
): Promise<CloseSensitiveResult> {
  const targets = entries.filter((entry) => entry.sensitive && !isProtectedAppName(entry.name))
  if (targets.length === 0) return { attempted: [], closed: [] }

  let processes: ProcessInfo[]
  try {
    processes = await deps.listProcesses()
  } catch {
    return { attempted: [], closed: [], error: 'Không đọc được danh sách tiến trình.' }
  }

  const runningNames = new Set(processes.map((process) => process.name.toLowerCase()))
  const attempted: string[] = []
  const closed: string[] = []
  for (const target of targets) {
    if (!runningNames.has(target.name)) continue
    attempted.push(target.name)
    try {
      if (await deps.taskkill(target.name)) closed.push(target.name)
    } catch {
      // Không đóng được thì ghi nhận là không thành công, không thử cưỡng chế.
    }
  }
  return { attempted, closed }
}

/** Gửi tín hiệu đóng cửa sổ bình thường tới tiến trình theo tên ảnh (không /F). */
export function runTaskkillGraceful(imageName: string): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false)
  const root = process.env.SystemRoot || 'C:\\Windows'
  const taskkill = `${root}\\System32\\taskkill.exe`
  return new Promise((resolve) => {
    let settled = false
    const done = (value: boolean): void => {
      if (settled) return
      settled = true
      resolve(value)
    }
    try {
      const child = spawn(taskkill, ['/IM', imageName, '/T'], {
        windowsHide: true,
        stdio: 'ignore'
      })
      const timer = setTimeout(() => {
        try {
          child.kill()
        } catch {
          // bỏ qua
        }
        done(false)
      }, 6000)
      child.on('error', () => {
        clearTimeout(timer)
        done(false)
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        done(code === 0)
      })
    } catch {
      done(false)
    }
  })
}
