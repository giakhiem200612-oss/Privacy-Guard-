import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/**
 * Ghi file nguyên tử: ghi file tạm cùng thư mục rồi đổi tên.
 * Giúp tránh file cấu hình/vault bị ghi dở nếu tiến trình bị tắt đột ngột.
 */
export function writeFileAtomic(filePath: string, data: Buffer | string): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  writeFileSync(tmpPath, data)
  try {
    renameSync(tmpPath, filePath)
  } catch (error) {
    // Một số trình antivirus tạm khoá file đích; thử ghi trực tiếp một lần.
    try {
      writeFileSync(filePath, data)
    } catch {
      throw error
    }
  }
}

export function readJsonFile<T>(filePath: string): T | null {
  if (!existsSync(filePath)) return null
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as T
  } catch {
    return null
  }
}

export function writeJsonAtomic(filePath: string, value: unknown): void {
  writeFileAtomic(filePath, `${JSON.stringify(value, null, 2)}\n`)
}
