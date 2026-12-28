import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../utils/atomicFile'

/**
 * Lớp bảo vệ khoá chính. Trong app thật đây là Electron safeStorage (DPAPI trên Windows).
 * Tách interface để unit test có thể dùng protector giả lập, không phụ thuộc Electron.
 */
export interface SecretProtector {
  isAvailable(): boolean
  encryptString(plainText: string): Buffer
  decryptString(encrypted: Buffer): string
}

export interface StoredPassword {
  algo: 'scrypt'
  N: number
  r: number
  p: number
  salt: string
  hash: string
  createdAt: string
}

export interface StoredFace {
  template: number[]
  sampleCount: number
  enrolledAt: string
  model: string
}

export interface VaultData {
  version: 1
  password: StoredPassword | null
  face: StoredFace | null
  virusTotalApiKey: string | null
}

export type VaultErrorCode = 'UNAVAILABLE' | 'CORRUPT' | 'IO'

export class VaultError extends Error {
  readonly code: VaultErrorCode

  constructor(code: VaultErrorCode, message: string) {
    super(message)
    this.name = 'VaultError'
    this.code = code
  }
}

interface VaultEnvelope {
  version: 1
  iv: string
  tag: string
  data: string
}

const AAD = Buffer.from('privacy-guard-vault-v1', 'utf8')
const KEY_FILE = 'vault.key'
const DATA_FILE = 'vault.dat'

function emptyVault(): VaultData {
  return { version: 1, password: null, face: null, virusTotalApiKey: null }
}

function cloneVault(data: VaultData): VaultData {
  return JSON.parse(JSON.stringify(data)) as VaultData
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseVaultData(raw: unknown): VaultData {
  if (!isRecord(raw) || raw.version !== 1) throw new VaultError('CORRUPT', 'Dữ liệu kho bí mật không đúng phiên bản.')

  let password: StoredPassword | null = null
  if (raw.password !== null && raw.password !== undefined) {
    const p = raw.password
    if (
      !isRecord(p) ||
      p.algo !== 'scrypt' ||
      typeof p.N !== 'number' ||
      typeof p.r !== 'number' ||
      typeof p.p !== 'number' ||
      typeof p.salt !== 'string' ||
      typeof p.hash !== 'string' ||
      typeof p.createdAt !== 'string'
    ) {
      throw new VaultError('CORRUPT', 'Bản ghi mật khẩu trong kho bí mật không hợp lệ.')
    }
    password = { algo: 'scrypt', N: p.N, r: p.r, p: p.p, salt: p.salt, hash: p.hash, createdAt: p.createdAt }
  }

  let face: StoredFace | null = null
  if (raw.face !== null && raw.face !== undefined) {
    const f = raw.face
    if (
      !isRecord(f) ||
      !Array.isArray(f.template) ||
      f.template.length !== 128 ||
      !f.template.every((n) => typeof n === 'number' && Number.isFinite(n)) ||
      typeof f.sampleCount !== 'number' ||
      typeof f.enrolledAt !== 'string' ||
      typeof f.model !== 'string'
    ) {
      throw new VaultError('CORRUPT', 'Bản ghi khuôn mặt trong kho bí mật không hợp lệ.')
    }
    face = {
      template: [...(f.template as number[])],
      sampleCount: f.sampleCount,
      enrolledAt: f.enrolledAt,
      model: f.model
    }
  }

  const virusTotalApiKey =
    typeof raw.virusTotalApiKey === 'string' && raw.virusTotalApiKey.length > 0 ? raw.virusTotalApiKey : null

  return { version: 1, password, face, virusTotalApiKey }
}

/**
 * Kho bí mật cục bộ:
 * - Dữ liệu (mẫu khuôn mặt, hash mật khẩu ứng dụng, API key VirusTotal) được mã hoá AES-256-GCM.
 * - Khoá chính 32 byte ngẫu nhiên được bọc bởi protector (DPAPI/safeStorage) và lưu trong vault.key.
 * - Không có bất kỳ dữ liệu nào rời khỏi máy.
 */
export class SecretsVault {
  private readonly keyPath: string
  private readonly dataPath: string
  private masterKey: Buffer | null = null
  private loaded = false
  private data: VaultData = emptyVault()

  constructor(
    private readonly directory: string,
    private readonly protector: SecretProtector
  ) {
    this.keyPath = join(directory, KEY_FILE)
    this.dataPath = join(directory, DATA_FILE)
  }

  /** Đọc kho bí mật từ đĩa. Ném VaultError nếu dữ liệu hỏng hoặc không thể giải mã. */
  load(): void {
    const hasKey = existsSync(this.keyPath)
    const hasData = existsSync(this.dataPath)

    if (!hasKey && !hasData) {
      this.data = emptyVault()
      this.masterKey = null
      this.loaded = true
      return
    }
    if (hasData && !hasKey) {
      throw new VaultError('CORRUPT', 'Thiếu file khoá bí mật (vault.key); không thể giải mã dữ liệu đã lưu.')
    }
    if (!this.protector.isAvailable()) {
      throw new VaultError('UNAVAILABLE', 'Không thể truy cập dịch vụ mã hoá an toàn của hệ điều hành.')
    }

    let key: Buffer
    try {
      const unwrapped = this.protector.decryptString(readFileSync(this.keyPath))
      if (!/^[0-9a-f]{64}$/i.test(unwrapped)) throw new Error('invalid key format')
      key = Buffer.from(unwrapped, 'hex')
    } catch {
      throw new VaultError('CORRUPT', 'Không thể giải mã khoá chính của kho bí mật.')
    }
    this.masterKey = key

    if (!hasData) {
      this.data = emptyVault()
      this.loaded = true
      return
    }

    try {
      const envelope = JSON.parse(readFileSync(this.dataPath, 'utf8')) as VaultEnvelope
      if (
        !isRecord(envelope) ||
        envelope.version !== 1 ||
        typeof envelope.iv !== 'string' ||
        typeof envelope.tag !== 'string' ||
        typeof envelope.data !== 'string'
      ) {
        throw new Error('invalid envelope')
      }
      const iv = Buffer.from(envelope.iv, 'hex')
      const tag = Buffer.from(envelope.tag, 'hex')
      const ciphertext = Buffer.from(envelope.data, 'hex')
      if (iv.length !== 12 || tag.length !== 16) throw new Error('invalid iv/tag')
      const decipher = createDecipheriv('aes-256-gcm', key, iv)
      decipher.setAAD(AAD)
      decipher.setAuthTag(tag)
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
      this.data = parseVaultData(JSON.parse(plaintext))
    } catch (error) {
      if (error instanceof VaultError) throw error
      throw new VaultError('CORRUPT', 'Dữ liệu kho bí mật bị hỏng hoặc đã bị chỉnh sửa.')
    }
    this.loaded = true
  }

  private assertLoaded(): void {
    if (!this.loaded) throw new VaultError('IO', 'Kho bí mật chưa được khởi tạo.')
  }

  private persist(): void {
    this.assertLoaded()
    if (!this.protector.isAvailable()) {
      throw new VaultError('UNAVAILABLE', 'Dịch vụ mã hoá an toàn của hệ điều hành không khả dụng.')
    }
    try {
      mkdirSync(this.directory, { recursive: true })
      if (!this.masterKey) {
        const key = randomBytes(32)
        const wrapped = this.protector.encryptString(key.toString('hex'))
        writeFileAtomic(this.keyPath, wrapped)
        this.masterKey = key
      }
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', this.masterKey, iv)
      cipher.setAAD(AAD)
      const ciphertext = Buffer.concat([cipher.update(JSON.stringify(this.data), 'utf8'), cipher.final()])
      const tag = cipher.getAuthTag()
      const envelope: VaultEnvelope = {
        version: 1,
        iv: iv.toString('hex'),
        tag: tag.toString('hex'),
        data: ciphertext.toString('hex')
      }
      writeFileAtomic(this.dataPath, JSON.stringify(envelope))
    } catch (error) {
      if (error instanceof VaultError) throw error
      throw new VaultError('IO', 'Không thể ghi kho bí mật xuống đĩa.')
    }
  }

  private mutate(updater: (draft: VaultData) => void): void {
    this.assertLoaded()
    const draft = cloneVault(this.data)
    updater(draft)
    // Kiểm tra lại cấu trúc trước khi mã hoá để tránh ghi dữ liệu sai vào đĩa.
    const validated = parseVaultData(draft)
    const previous = this.data
    this.data = validated
    try {
      this.persist()
    } catch (error) {
      this.data = previous
      throw error
    }
  }

  // ----- Mật khẩu ứng dụng -----
  getPassword(): StoredPassword | null {
    this.assertLoaded()
    return this.data.password ? { ...this.data.password } : null
  }

  setPassword(record: StoredPassword): void {
    this.mutate((draft) => {
      draft.password = { ...record }
    })
  }

  clearPassword(): void {
    this.mutate((draft) => {
      draft.password = null
    })
  }

  // ----- Khuôn mặt -----
  getFace(): StoredFace | null {
    this.assertLoaded()
    return this.data.face
      ? { ...this.data.face, template: [...this.data.face.template] }
      : null
  }

  setFace(record: StoredFace): void {
    this.mutate((draft) => {
      draft.face = { ...record, template: [...record.template] }
    })
  }

  clearFace(): void {
    this.mutate((draft) => {
      draft.face = null
    })
  }

  // ----- VirusTotal API key -----
  getVirusTotalApiKey(): string | null {
    this.assertLoaded()
    return this.data.virusTotalApiKey
  }

  setVirusTotalApiKey(key: string): void {
    const trimmed = key.trim()
    if (!trimmed) throw new VaultError('IO', 'API key rỗng.')
    this.mutate((draft) => {
      draft.virusTotalApiKey = trimmed
    })
  }

  clearVirusTotalApiKey(): void {
    this.mutate((draft) => {
      draft.virusTotalApiKey = null
    })
  }
}

/** Protector dùng Electron safeStorage (DPAPI trên Windows). Chỉ import electron khi chạy trong app. */
export function createElectronProtector(safeStorage: {
  isEncryptionAvailable(): boolean
  encryptString(plainText: string): Buffer
  decryptString(encrypted: Buffer): string
}): SecretProtector {
  return {
    isAvailable: () => {
      try {
        return safeStorage.isEncryptionAvailable()
      } catch {
        return false
      }
    },
    encryptString: (plainText) => safeStorage.encryptString(plainText),
    decryptString: (encrypted) => safeStorage.decryptString(encrypted)
  }
}
