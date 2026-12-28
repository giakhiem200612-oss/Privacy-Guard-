import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

export interface PowerShellResult {
  ok: boolean
  stdout: string
  stderr: string
  error?: string
  timedOut?: boolean
}

export interface PowerShellOptions {
  input?: string
  timeoutMs?: number
  maxOutputBytes?: number
}

export function getWindowsPowerShellPath(): string {
  const root = process.env.SystemRoot || 'C:\\Windows'
  return `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
}

/**
 * Chạy một file .ps1 có sẵn trong resources (không nhận chuỗi lệnh từ renderer).
 * Input truyền qua stdin dưới dạng UTF-8, output đọc từ stdout.
 */
export function runPowerShellFile(scriptPath: string, options: PowerShellOptions = {}): Promise<PowerShellResult> {
  const { input, timeoutMs = 12_000, maxOutputBytes = 8 * 1024 * 1024 } = options

  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ ok: false, stdout: '', stderr: '', error: 'unsupported-platform' })
      return
    }
    if (!existsSync(scriptPath)) {
      resolve({ ok: false, stdout: '', stderr: '', error: 'script-not-found' })
      return
    }

    let settled = false
    let timedOut = false
    let stdoutBytes = 0
    const stdoutChunks: Buffer[] = []
    const stderrChunks: Buffer[] = []

    const child = spawn(
      getWindowsPowerShellPath(),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
    )

    const finish = (result: PowerShellResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }

    const timer = setTimeout(() => {
      timedOut = true
      try {
        child.kill()
      } catch {
        // bỏ qua
      }
      // Cho tiến trình tối đa 500ms để thoát, sau đó trả kết quả timeout.
      setTimeout(() => finish({ ok: false, stdout: '', stderr: '', error: 'timeout', timedOut: true }), 500)
    }, timeoutMs)

    child.on('error', (error) => {
      finish({ ok: false, stdout: '', stderr: '', error: error.message })
    })

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBytes += chunk.length
      if (stdoutBytes <= maxOutputBytes) stdoutChunks.push(chunk)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrChunks.reduce((sum, part) => sum + part.length, 0) < 64 * 1024) stderrChunks.push(chunk)
    })

    child.on('close', (code) => {
      if (timedOut) return
      const stdout = Buffer.concat(stdoutChunks).toString('utf8').replace(/^\uFEFF/, '')
      const stderr = Buffer.concat(stderrChunks).toString('utf8').replace(/^\uFEFF/, '')
      if (stdoutBytes > maxOutputBytes) {
        finish({ ok: false, stdout: '', stderr, error: 'output-too-large' })
        return
      }
      finish({ ok: code === 0, stdout, stderr, error: code === 0 ? undefined : `exit-${code}` })
    })

    child.stdin.on('error', () => {
      // Có thể xảy ra nếu tiến trình thoát sớm; không làm hỏng promise.
    })
    if (typeof input === 'string') child.stdin.end(input, 'utf8')
    else child.stdin.end()
  })
}

/** Parse JSON từ stdout (bỏ BOM/khoảng trắng), trả null nếu không hợp lệ. */
export function parseJsonOutput<T>(stdout: string): T | null {
  const trimmed = stdout.trim()
  if (!trimmed) return null
  try {
    return JSON.parse(trimmed) as T
  } catch {
    return null
  }
}
