import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import type { ProcessInfo } from './iocMatcher'
import { parseJsonOutput, runPowerShellFile, type PowerShellResult } from '../utils/powershell'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toProcessInfo(value: unknown): ProcessInfo | null {
  if (!isRecord(value)) return null
  const pid = typeof value.pid === 'number' ? value.pid : Number(value.pid)
  if (!Number.isInteger(pid) || pid <= 0) return null
  if (typeof value.name !== 'string' || !value.name.trim()) return null
  const name = value.name.trim().toLowerCase()
  const filePath = typeof value.path === 'string' && value.path.trim() ? value.path.trim() : null
  return { pid, name, path: filePath }
}

/** Parse JSON từ list-processes.ps1; chấp nhận cả mảng hoặc một object đơn lẻ. */
export function parseProcessListOutput(stdout: string): ProcessInfo[] {
  const parsed = parseJsonOutput<unknown>(stdout)
  if (parsed === null) return []
  const items = Array.isArray(parsed) ? parsed : [parsed]
  const seen = new Set<number>()
  const result: ProcessInfo[] = []
  for (const item of items) {
    const info = toProcessInfo(item)
    if (!info || seen.has(info.pid)) continue
    seen.add(info.pid)
    result.push(info)
  }
  return result
}

export type PowerShellRunner = (scriptPath: string, options?: { input?: string; timeoutMs?: number }) => Promise<PowerShellResult>

/** Tạo hàm liệt kê tiến trình từ helper PowerShell cố định trong resources. */
export function createProcessCollector(scriptPath: string, runner: PowerShellRunner = runPowerShellFile): () => Promise<ProcessInfo[]> {
  return async () => {
    const result = await runner(scriptPath, { timeoutMs: 25_000 })
    if (!result.ok) throw new Error(result.error || result.stderr || 'Không chạy được helper liệt kê tiến trình.')
    const parsed = parseJsonOutput<unknown>(result.stdout)
    if (parsed === null) throw new Error('Helper liệt kê tiến trình trả dữ liệu không hợp lệ.')
    return parseProcessListOutput(result.stdout)
  }
}

/** Tính SHA-256 của file theo luồng để tránh nạp cả file lớn vào bộ nhớ. */
export function hashFileSha256(filePath: string): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      const hash = createHash('sha256')
      const stream = createReadStream(filePath)
      stream.on('data', (chunk) => hash.update(chunk))
      stream.on('error', () => resolve(null))
      stream.on('end', () => resolve(hash.digest('hex')))
    } catch {
      resolve(null)
    }
  })
}
