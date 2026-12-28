import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { APP_PASSWORD_MAX_LENGTH, APP_PASSWORD_MIN_LENGTH } from '../../shared/settings'
import type { SecretsVault, StoredPassword } from './secretsVault'

export interface CredentialResult {
  ok: boolean
  error?: 'invalid' | 'unavailable'
}

const SCRYPT_N = 16384
const SCRYPT_R = 8
const SCRYPT_P = 1
const SCRYPT_KEYLEN = 64
const SCRYPT_MAXMEM = 64 * 1024 * 1024

export function validateNewAppPassword(password: unknown): string | null {
  if (typeof password !== 'string') return 'Mật khẩu ứng dụng không hợp lệ.'
  if (password.length < APP_PASSWORD_MIN_LENGTH) {
    return `Mật khẩu ứng dụng phải có ít nhất ${APP_PASSWORD_MIN_LENGTH} ký tự.`
  }
  if (password.length > APP_PASSWORD_MAX_LENGTH) {
    return `Mật khẩu ứng dụng không được dài quá ${APP_PASSWORD_MAX_LENGTH} ký tự.`
  }
  return null
}

/** Tạo bản ghi hash scrypt có salt ngẫu nhiên; không bao giờ lưu mật khẩu gốc. */
export function hashAppPassword(password: string, nowIso = new Date().toISOString()): StoredPassword {
  const salt = randomBytes(16)
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: SCRYPT_MAXMEM
  })
  return {
    algo: 'scrypt',
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    salt: salt.toString('hex'),
    hash: hash.toString('hex'),
    createdAt: nowIso
  }
}

export function verifyAppPassword(password: string, record: StoredPassword | null): boolean {
  if (!record || typeof password !== 'string' || password.length === 0) return false
  try {
    if (record.algo !== 'scrypt') return false
    if (!Number.isInteger(record.N) || !Number.isInteger(record.r) || !Number.isInteger(record.p)) return false
    if (record.N < 1024 || record.N > 1_048_576 || record.r < 1 || record.r > 32 || record.p < 1 || record.p > 16) {
      return false
    }
    const salt = Buffer.from(record.salt, 'hex')
    const expected = Buffer.from(record.hash, 'hex')
    if (salt.length < 8 || expected.length !== SCRYPT_KEYLEN) return false
    const actual = scryptSync(password, salt, expected.length, {
      N: record.N,
      r: record.r,
      p: record.p,
      maxmem: SCRYPT_MAXMEM
    })
    return timingSafeEqual(actual, expected)
  } catch {
    return false
  }
}

/**
 * Quản lý xác thực bằng mật khẩu ứng dụng: hash scrypt lưu trong vault mã hoá cục bộ.
 * Ứng dụng chỉ dùng mật khẩu ứng dụng (và khuôn mặt nếu bật Face Lock); không dùng
 * mật khẩu tài khoản Windows.
 */
export class AuthService {
  constructor(private readonly vault: SecretsVault) {}

  hasAppPassword(): boolean {
    return this.vault.getPassword() !== null
  }

  /** Xác thực bằng mật khẩu ứng dụng. */
  async verifyCredential(mode: string, password: string): Promise<CredentialResult> {
    if (mode !== 'app') return { ok: false, error: 'invalid' }
    return verifyAppPassword(password, this.vault.getPassword()) ? { ok: true } : { ok: false, error: 'invalid' }
  }

  /**
   * Kiểm tra mật khẩu ứng dụng hiện tại khi đổi/xoá mật khẩu.
   * Không có đường khôi phục bằng mật khẩu Windows.
   */
  async verifyOwner(currentPassword: string): Promise<CredentialResult> {
    if (!currentPassword) return { ok: false, error: 'invalid' }
    return verifyAppPassword(currentPassword, this.vault.getPassword()) ? { ok: true } : { ok: false, error: 'invalid' }
  }

  async setAppPassword(currentPassword: string | undefined, newPassword: string): Promise<void> {
    const validationError = validateNewAppPassword(newPassword)
    if (validationError) throw new Error(validationError)

    if (this.hasAppPassword()) {
      const owner = await this.verifyOwner(currentPassword ?? '')
      if (!owner.ok) throw new Error('Mật khẩu ứng dụng hiện tại không đúng.')
    }
    this.vault.setPassword(hashAppPassword(newPassword))
  }

  async removeAppPassword(currentPassword: string): Promise<void> {
    if (!this.hasAppPassword()) return
    const owner = await this.verifyOwner(currentPassword)
    if (!owner.ok) throw new Error('Mật khẩu ứng dụng hiện tại không đúng.')
    this.vault.clearPassword()
  }
}
