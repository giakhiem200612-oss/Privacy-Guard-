import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * Tiến trình canh gác (guardian) — chạy bằng chính Privacy Guard.exe ở chế độ Node
 * (`ELECTRON_RUN_AS_NODE=1`) và hiển thị công khai trong Task Manager với tên "Privacy Guard".
 *
 * Nhiệm vụ DUY NHẤT: khi màn hình đang khóa, nếu tiến trình chính bị tắt ngang
 * (Task Manager → End task, `taskkill`, …) thì:
 *   1. Khóa ngay phiên Windows hiện tại (LockWorkStation) để không lộ nội dung màn hình.
 *   2. Khởi động lại Privacy Guard — app đọc `lock-state.json` và mở lại màn hình khóa.
 *
 * KHÔNG ẩn tiến trình, KHÔNG chống gỡ cài đặt, KHÔNG leo quyền: guardian dừng ngay khi
 * thấy cờ bảo trì `update.lock` (trình cài đặt/gỡ cài đặt tạo ra) hoặc khi màn hình được
 * mở khóa hợp lệ. Khi chưa khóa, guardian chỉ ngủ và kiểm tra tín hiệu.
 */

export const GUARDIAN_POLL_MS = 250
const UPDATE_LOCK_TTL_MS = 30 * 60 * 1000

export type GuardianEndReason = 'stopped' | 'maintenance' | 'unlocked' | 'killed'

export interface GuardianLoopDeps {
  isAlive(pid: number): boolean
  lockWorkstation(): void
  relaunch(): void
  sleep(ms: number): Promise<void>
  log(line: string): void
}

export interface GuardianLoopOptions {
  mainPid: number
  readState(): { locked: boolean; pid?: number; tamper?: 'console' | 'killed' | null } | null
  isMaintenance(): boolean
  /** Trả về true khi nhận được tín hiệu dừng (tệp guardian.stop, SIGTERM, …). */
  shouldStop(): boolean
  maxDurationMs?: number
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: tiến trình vẫn tồn tại nhưng thuộc ngữ cảnh khác.
    if ((error as NodeJS.ErrnoException)?.code === 'EPERM') return true
  }
  // Trên Windows, process.kill(pid, 0) có thể ném ESRCH với tiến trình không cùng đặc quyền dù nó
  // vẫn sống → xác nhận lại bằng tasklist (công cụ liệt kê tiến trình công khai) trước khi kết luận.
  if (process.platform === 'win32') {
    try {
      const out = execFileSync('tasklist.exe', ['/FI', `PID eq ${pid}`, '/NH', '/FO', 'CSV'], {
        encoding: 'utf8',
        timeout: 4000,
        windowsHide: true
      })
      return out.includes(`"${pid}"`)
    } catch {
      return false
    }
  }
  return false
}

/**
 * Vòng lặp canh gác thuần logic (tách khỏi I/O để kiểm thử).
 * - Màn hình được mở khóa (state.locked=false) → kết thúc 'unlocked'.
 * - Cờ bảo trì (nâng cấp/gỡ cài đặt) xuất hiện → kết thúc 'maintenance', không làm gì thêm.
 * - Tiến trình chính biến mất khi state.locked=true → khóa phiên Windows + khởi động lại.
 */
export async function runGuardianLoop(deps: GuardianLoopDeps, options: GuardianLoopOptions): Promise<GuardianEndReason> {
  const startedAt = Date.now()
  let reacted = false
  while (true) {
    if (options.shouldStop()) return 'stopped'
    if (options.isMaintenance()) return 'maintenance'
    const state = options.readState()
    if (!state || !state.locked) return 'unlocked'
    // Trạng thái do tiến trình khác ghi (app đã khởi động lại) → guardian cũ tự thoát.
    if (typeof state.pid === 'number' && state.pid > 0 && state.pid !== options.mainPid) return 'unlocked'
    if (!reacted && !deps.isAlive(options.mainPid)) {
      reacted = true
      deps.log(`Tiến trình chính (pid ${options.mainPid}) đã dừng khi đang khóa — khóa phiên Windows và khởi động lại.`)
      if (state.tamper !== 'console') {
        try {
          deps.lockWorkstation()
        } catch (error) {
          deps.log(`Không khóa được phiên Windows: ${String(error)}`)
        }
      } else {
        deps.log('Bỏ qua khóa phiên Windows vì màn hình khóa đã được gỡ qua kiểm tra mật khẩu.')
      }
      try {
        deps.relaunch()
      } catch (error) {
        deps.log(`Không khởi động lại được Privacy Guard: ${String(error)}`)
      }
      return 'killed'
    }
    if (options.maxDurationMs && Date.now() - startedAt > options.maxDurationMs) return 'stopped'
    await deps.sleep(GUARDIAN_POLL_MS)
  }
}

// ---------------------------------------------------------------------------
// Phần chạy thật trong tiến trình con (chỉ kích hoạt bởi biến môi trường PRIVACY_GUARD_GUARDIAN).
// ---------------------------------------------------------------------------

interface GuardianLaunch {
  userDataDir: string
  mainPid: number
  execPath: string
  relaunchArgs: string[]
  /** true: bỏ qua LockWorkStation (chỉ dùng cho kiểm thử tự động ở bản dev). */
  noLock?: boolean
}

function readLaunch(): GuardianLaunch | null {
  const raw = process.env.PRIVACY_GUARD_GUARDIAN
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<GuardianLaunch>
    if (!parsed.userDataDir || typeof parsed.mainPid !== 'number') return null
    return {
      userDataDir: parsed.userDataDir,
      mainPid: parsed.mainPid,
      execPath: parsed.execPath || process.execPath,
      relaunchArgs: Array.isArray(parsed.relaunchArgs) ? parsed.relaunchArgs.map(String) : [],
      noLock: parsed.noLock === true
    }
  } catch {
    return null
  }
}

function lockWorkstation(): void {
  const root = process.env.SystemRoot || 'C:\\Windows'
  const rundll32 = join(root, 'System32', 'rundll32.exe')
  if (!existsSync(rundll32)) return
  const child = spawn(rundll32, ['user32.dll,LockWorkStation'], { windowsHide: true, stdio: 'ignore' })
  child.on('error', () => undefined)
}

function relaunchApp(launch: GuardianLaunch): void {
  // Khởi động lại app dạng giao diện (bỏ cờ Node) — giữ nguyên hồ sơ dữ liệu đang dùng.
  const env: NodeJS.ProcessEnv = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.PRIVACY_GUARD_GUARDIAN
  const launcher = ['cmd.exe', '/d', '/c', 'start', '""', launch.execPath, ...launch.relaunchArgs]
  const child = spawn(launcher[0], launcher.slice(1), { env, detached: true, stdio: 'ignore', windowsHide: true })
  child.on('error', (error) => process.stderr.write(`relaunch error: ${error.message}\n`))
  child.unref()
}

function main(): void {
  const launch = readLaunch()
  if (!launch || process.platform !== 'win32') return
  const statePath = join(launch.userDataDir, 'lock-state.json')
  const stopPath = join(launch.userDataDir, 'guardian.stop')
  const updateLockPath = join(launch.userDataDir, 'update.lock')
  const logFile = join(launch.userDataDir, 'guardian.log')
  const log = (line: string): void => {
    try {
      mkdirSync(dirname(logFile), { recursive: true })
      appendFileSync(logFile, `[${new Date().toISOString()}] [guardian ${process.pid}] ${line}\n`, 'utf8')
    } catch {
      // bỏ qua
    }
  }
  log(`Bắt đầu canh gác tiến trình chính pid ${launch.mainPid}.`)

  let stopping = false
  const shouldStop = (): boolean => {
    if (!stopping && existsSync(stopPath)) stopping = true
    return stopping
  }
  const readState = (): { locked: boolean; pid?: number; tamper?: 'console' | 'killed' | null } | null => {
    try {
      if (!existsSync(statePath)) return null
      const parsed = JSON.parse(readFileSync(statePath, 'utf8')) as { locked?: unknown; pid?: unknown; tamper?: unknown }
      if (typeof parsed.locked !== 'boolean') return null
      return {
        locked: parsed.locked,
        pid: typeof parsed.pid === 'number' ? parsed.pid : undefined,
        tamper: parsed.tamper === 'console' || parsed.tamper === 'killed' ? parsed.tamper : null
      }
    } catch {
      return null
    }
  }
  const isMaintenance = (): boolean => {
    try {
      if (!existsSync(updateLockPath)) return false
      if (Date.now() - statSync(updateLockPath).mtimeMs > UPDATE_LOCK_TTL_MS) {
        try {
          unlinkSync(updateLockPath)
        } catch {
          // bỏ qua
        }
        return false
      }
      const parsed = JSON.parse(readFileSync(updateLockPath, 'utf8')) as { pid?: unknown }
      const pid = typeof parsed?.pid === 'number' ? parsed.pid : 0
      if (!Number.isInteger(pid) || pid <= 1) return false
      try {
        process.kill(pid, 0)
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code !== 'EPERM') return false
      }
      return true
    } catch {
      return false
    }
  }

  const onSignal = (): void => {
    stopping = true
  }
  process.on('SIGTERM', onSignal)
  process.on('SIGINT', onSignal)
  process.on('SIGHUP', onSignal)
  process.on('disconnect', onSignal)

  void runGuardianLoop(
    {
      isAlive: isProcessAlive,
      lockWorkstation: () => {
        if (launch.noLock) {
          log('Bỏ qua khóa phiên Windows (chế độ kiểm thử tự động).')
          return
        }
        lockWorkstation()
      },
      relaunch: () => {
        log('Khởi động lại Privacy Guard sau khi tiến trình chính bị tắt ngang.')
        relaunchApp(launch)
      },
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      log
    },
    { mainPid: launch.mainPid, readState, isMaintenance, shouldStop }
  ).then((reason) => {
    log(`Dừng canh gác (${reason}).`)
    process.exit(0)
  })
}

if (process.env.PRIVACY_GUARD_GUARDIAN) main()

// Tiện ích nội bộ dùng cho kiểm thử/ghi file an toàn.
export function writeTextAtomic(path: string, content: string): void {
  try {
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.${process.pid}.tmp`
    writeFileSync(tmp, content, 'utf8')
    renameSync(tmp, path)
  } catch {
    // bỏ qua
  }
}
