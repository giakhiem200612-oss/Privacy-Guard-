import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  applySettingsPatch,
  createDefaultSettings,
  isAppWhitelisted,
  normalizeAppName,
  sanitizeSettings
} from '../src/shared/settings'
import { ActivityLog } from '../src/main/services/activityLog'
import { AuthService, hashAppPassword, validateNewAppPassword, verifyAppPassword } from '../src/main/services/authService'
import {
  FACE_ENROLL_MAX_SAMPLE_DISTANCE,
  FaceService,
  averageDescriptors,
  euclideanDistance,
  isValidFaceDescriptor,
  matchFaceDescriptor
} from '../src/main/services/faceService'
import { SecretsVault, VaultError, type SecretProtector, type StoredFace } from '../src/main/services/secretsVault'
import { SettingsStore } from '../src/main/services/settingsStore'

/** Protector giả lập cho test: mã hoá bằng AES với khoá cố định, mô phỏng DPAPI. */
function fakeProtector(options: { available?: boolean } = {}): SecretProtector {
  const available = options.available ?? true
  const key = Buffer.alloc(32, 7)
  return {
    isAvailable: () => available,
    encryptString: (plain) => {
      if (!available) throw new Error('unavailable')
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
      return Buffer.concat([iv, cipher.getAuthTag(), encrypted])
    },
    decryptString: (encrypted) => {
      if (!available) throw new Error('unavailable')
      const iv = encrypted.subarray(0, 12)
      const tag = encrypted.subarray(12, 28)
      const body = encrypted.subarray(28)
      const decipher = createDecipheriv('aes-256-gcm', key, iv)
      decipher.setAuthTag(tag)
      return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8')
    }
  }
}

const cleanupDirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pg-test-'))
  cleanupDirs.push(dir)
  return dir
}
afterEach(() => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop()
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function descriptor(seed: number, offset = 0): number[] {
  const values = new Array<number>(128).fill(0)
  values[0] = seed
  values[1] = offset
  return values
}

describe('settings & whitelist', () => {
  it('tạo mặc định đúng yêu cầu (idle 3 phút, đóng app nhạy cảm TẮT, VT TẮT, Face TẮT)', () => {
    const settings = createDefaultSettings()
    expect(settings.idleSeconds).toBe(180)
    expect(settings.lock.closeSensitiveOnFailEnabled).toBe(false)
    expect(settings.security.virusTotalEnabled).toBe(false)
    expect(settings.face.enabled).toBe(false)
    expect(settings.security.processScanIntervalSeconds).toBe(20)
    expect(settings.whitelist).toEqual([])
  })

  it('chuẩn hoá tên ứng dụng', () => {
    expect(normalizeAppName('  Chrome  ')).toBe('chrome.exe')
    expect(normalizeAppName('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe')).toBe('chrome.exe')
    expect(normalizeAppName('Microsoft.WindowsCamera_8wekyb3d8bbwe')).toBe('microsoft.windowscamera_8wekyb3d8bbwe')
    expect(normalizeAppName('')).toBe('')
    expect(normalizeAppName('bad/name')).toBe('name.exe')
    expect(normalizeAppName('a'.repeat(200))).toBe('')
    expect(normalizeAppName('bad<script>')).toBe('')
  })

  it('làm sạch cấu hình và whitelist, không cho đánh dấu nhạy cảm tiến trình hệ thống', () => {
    const settings = sanitizeSettings({
      idleSeconds: 1,
      face: { enabled: true, threshold: 9, presenceTimeoutMs: 999999 },
      security: { processScanIntervalSeconds: 100, cameraMicIntervalSeconds: 0 },
      lock: { closeSensitiveOnFailEnabled: true, failedAttemptsThreshold: 1 },
      whitelist: [
        { name: 'Chrome', sensitive: true, addedAt: '2026-01-01T00:00:00.000Z' },
        { name: 'chrome.exe', sensitive: false },
        { name: 'explorer.exe', sensitive: true },
        { name: '~invalid~' }
      ]
    })
    expect(settings.idleSeconds).toBe(5)
    expect(settings.face.threshold).toBe(0.65)
    expect(settings.face.presenceTimeoutMs).toBe(15000)
    expect(settings.security.processScanIntervalSeconds).toBe(30)
    expect(settings.security.cameraMicIntervalSeconds).toBe(3)
    expect(settings.lock.failedAttemptsThreshold).toBe(3)
    expect(settings.whitelist).toHaveLength(2)
    expect(settings.whitelist[0]).toMatchObject({ name: 'chrome.exe', sensitive: true })
    expect(settings.whitelist[1]).toMatchObject({ name: 'explorer.exe', sensitive: false })
  })

  it('patch không thể sửa whitelist và giữ nguyên giá trị không gửi lên', () => {
    const base = sanitizeSettings({
      idleSeconds: 300,
      whitelist: [{ name: 'chrome.exe', sensitive: true, addedAt: '2026-01-01T00:00:00.000Z' }]
    })
    const next = applySettingsPatch(base, {
      idleSeconds: 120,
      face: { enabled: true },
      whitelist: [{ name: 'explorer.exe', sensitive: true }]
    })
    expect(next.idleSeconds).toBe(120)
    expect(next.face.enabled).toBe(true)
    expect(next.face.threshold).toBe(base.face.threshold)
    expect(next.whitelist).toEqual(base.whitelist)
  })

  it('khớp whitelist theo tên file và tên gói', () => {
    const whitelist = [{ name: 'chrome.exe' }, { name: 'microsoft.windowscamera_8wekyb3d8bbwe' }]
    expect(isAppWhitelisted('Chrome.EXE', whitelist)).toBe(true)
    expect(isAppWhitelisted('microsoft.windowscamera_8wekyb3d8bbwe', whitelist, true)).toBe(true)
    expect(isAppWhitelisted('microsoft.windowsoundrecorder_8wekyb3d8bbwe', whitelist, true)).toBe(false)
    expect(isAppWhitelisted('zoom.exe', whitelist)).toBe(false)
  })
})

describe('SecretsVault', () => {
  it('lưu và mã hoá dữ liệu, đọc lại được sau khi khởi tạo lại', () => {
    const dir = tempDir()
    const vault = new SecretsVault(dir, fakeProtector())
    vault.load()
    expect(vault.getFace()).toBeNull()
    expect(vault.getPassword()).toBeNull()

    const face: StoredFace = {
      template: descriptor(0.25, 0.1),
      sampleCount: 3,
      enrolledAt: '2026-12-26T00:00:00.000Z',
      model: 'test-model'
    }
    vault.setFace(face)
    vault.setVirusTotalApiKey('vt-secret-key-12345')
    vault.setPassword(hashAppPassword('matkhau-manh-123'))

    const rawData = readFileSync(join(dir, 'vault.dat'), 'utf8')
    expect(rawData).not.toContain('vt-secret-key-12345')
    expect(rawData).not.toContain('"template"')
    expect(existsSync(join(dir, 'vault.key'))).toBe(true)

    const reopened = new SecretsVault(dir, fakeProtector())
    reopened.load()
    expect(reopened.getFace()).toEqual(face)
    expect(reopened.getVirusTotalApiKey()).toBe('vt-secret-key-12345')
    expect(verifyAppPassword('matkhau-manh-123', reopened.getPassword())).toBe(true)

    reopened.clearFace()
    reopened.clearVirusTotalApiKey()
    const third = new SecretsVault(dir, fakeProtector())
    third.load()
    expect(third.getFace()).toBeNull()
    expect(third.getVirusTotalApiKey()).toBeNull()
    expect(verifyAppPassword('matkhau-manh-123', third.getPassword())).toBe(true)
  })

  it('phát hiện dữ liệu bị chỉnh sửa và thiếu file khoá', () => {
    const dir = tempDir()
    const vault = new SecretsVault(dir, fakeProtector())
    vault.load()
    vault.setVirusTotalApiKey('secret-key')
    const dataPath = join(dir, 'vault.dat')
    const envelope = JSON.parse(readFileSync(dataPath, 'utf8')) as { data: string }
    const bytes = Buffer.from(envelope.data, 'hex')
    bytes[0] ^= 0xff
    envelope.data = bytes.toString('hex')
    writeFileSync(dataPath, JSON.stringify(envelope))

    const reopened = new SecretsVault(dir, fakeProtector())
    expect(() => reopened.load()).toThrowError(VaultError)
    try {
      reopened.load()
    } catch (error) {
      expect((error as VaultError).code).toBe('CORRUPT')
    }

    rmSync(join(dir, 'vault.key'))
    expect(() => new SecretsVault(dir, fakeProtector()).load()).toThrowError(/Thiếu file khoá/)
  })

  it('không ghi đè dữ liệu khi dịch vụ mã hoá hệ điều hành không khả dụng', () => {
    const dir = tempDir()
    const vault = new SecretsVault(dir, fakeProtector({ available: false }))
    vault.load()
    expect(() => vault.setVirusTotalApiKey('abc')).toThrowError(/không khả dụng/i)
    expect(readdirSync(dir)).toHaveLength(0)
  })
})

describe('AuthService', () => {
  it('băm mật khẩu bằng scrypt với salt và kiểm tra đúng/sai', () => {
    const record = hashAppPassword('MatKhau@123')
    expect(record.hash).not.toContain('MatKhau@123')
    expect(record.salt).toHaveLength(32)
    expect(record.hash).toHaveLength(128)
    expect(verifyAppPassword('MatKhau@123', record)).toBe(true)
    expect(verifyAppPassword('MatKhau@124', record)).toBe(false)
    expect(verifyAppPassword('', record)).toBe(false)
    expect(hashAppPassword('MatKhau@123').salt).not.toBe(record.salt)
    expect(validateNewAppPassword('123')).toMatch(/ít nhất/)
    expect(validateNewAppPassword('x'.repeat(129))).toMatch(/dài quá/)
    expect(validateNewAppPassword('123456')).toBeNull()
  })

  it('chỉ dùng mật khẩu ứng dụng: đổi/xoá cần mật khẩu hiện tại, từ chối chế độ lạ', async () => {
    const dir = tempDir()
    const vault = new SecretsVault(dir, fakeProtector())
    vault.load()
    const auth = new AuthService(vault)

    expect(auth.hasAppPassword()).toBe(false)
    await auth.setAppPassword(undefined, 'app-pass-1')
    expect(auth.hasAppPassword()).toBe(true)

    expect(await auth.verifyCredential('app', 'app-pass-1')).toEqual({ ok: true })
    expect(await auth.verifyCredential('app', 'win-secret')).toEqual({ ok: false, error: 'invalid' })
    // Không còn phương thức xác thực nào khác ngoài mật khẩu ứng dụng.
    expect(await auth.verifyCredential('windows', 'app-pass-1')).toEqual({ ok: false, error: 'invalid' })
    expect(await auth.verifyOwner('win-secret')).toEqual({ ok: false, error: 'invalid' })

    await expect(auth.setAppPassword('wrong', 'app-pass-2')).rejects.toThrow(/hiện tại không đúng/)
    await expect(auth.setAppPassword('win-secret', 'app-pass-2')).rejects.toThrow(/hiện tại không đúng/)
    await auth.setAppPassword('app-pass-1', 'app-pass-2')
    expect(await auth.verifyCredential('app', 'app-pass-2')).toEqual({ ok: true })
    expect(await auth.verifyCredential('app', 'app-pass-1')).toEqual({ ok: false, error: 'invalid' })

    await expect(auth.removeAppPassword('nope')).rejects.toThrow(/hiện tại không đúng/)
    await auth.removeAppPassword('app-pass-2')
    expect(auth.hasAppPassword()).toBe(false)
  })
})

describe('FaceService', () => {
  it('tính khoảng cách, trung bình và kiểm tra descriptor', () => {
    const a = descriptor(0.3, 0)
    const b = descriptor(0.3, 0.001)
    expect(isValidFaceDescriptor(a)).toBe(true)
    expect(isValidFaceDescriptor([1, 2, 3])).toBe(false)
    expect(isValidFaceDescriptor(new Array(128).fill(Number.NaN))).toBe(false)
    expect(euclideanDistance(descriptor(0, 0), descriptor(0.5, 0))).toBeCloseTo(0.5, 8)
    const avg = averageDescriptors([a, b])
    expect(avg).toHaveLength(128)
    expect(() => averageDescriptors([])).toThrow()
  })

  it('đăng ký mẫu, xác thực trong/ngoài ngưỡng và xoá', () => {
    const dir = tempDir()
    const vault = new SecretsVault(dir, fakeProtector())
    vault.load()
    const faces = new FaceService(vault)
    expect(faces.getInfo().enrolled).toBe(false)

    const samples = [descriptor(0.2, 0), descriptor(0.2, 0.01), descriptor(0.2, -0.01)]
    faces.enroll(samples, 'test-model')
    expect(faces.getInfo()).toMatchObject({ enrolled: true, sampleCount: 3, model: 'test-model' })
    expect(vault.getFace()?.template).toHaveLength(128)

    const near = faces.verify(descriptor(0.2, 0.02), 0.52)
    expect(near.matched).toBe(true)
    expect(near.distance).toBeLessThan(FACE_ENROLL_MAX_SAMPLE_DISTANCE)
    const far = faces.verify(descriptor(0.9, 0), 0.52)
    expect(far.matched).toBe(false)
    expect(faces.verify([1, 2], 0.52)).toEqual({ matched: false })
    expect(matchFaceDescriptor(descriptor(0.2, 0.02), vault.getFace() as StoredFace, 0.01).matched).toBe(false)

    faces.remove()
    expect(faces.getInfo().enrolled).toBe(false)
    expect(faces.verify(descriptor(0.2, 0), 0.52).matched).toBe(false)
  })

  it('từ chối đăng ký khi mẫu không nhất quán hoặc sai số lượng', () => {
    const dir = tempDir()
    const vault = new SecretsVault(dir, fakeProtector())
    vault.load()
    const faces = new FaceService(vault)
    expect(() => faces.enroll([descriptor(0.2, 0), descriptor(0.2, 0.01)], 'm')).toThrow(/3 mẫu/)
    expect(() => faces.enroll([descriptor(0.2, 0), descriptor(0.2, 0.01), descriptor(0.9, 0)], 'm')).toThrow(
      /không nhất quán/
    )
    expect(() => faces.enroll(['x', 1, 2], 'm')).toThrow(/không hợp lệ/)
  })

  it('không còn helper xác thực mật khẩu Windows (đã loại bỏ theo yêu cầu)', () => {
    expect(existsSync(join(process.cwd(), 'src/main/services/windowsAuth.ts'))).toBe(false)
    expect(existsSync(join(process.cwd(), 'resources/scripts/verify-windows-password.ps1'))).toBe(false)
  })
})

describe('SettingsStore & ActivityLog', () => {
  it('lưu cấu hình, tự tạo mặc định và giữ bản sao file lỗi', () => {
    const dir = tempDir()
    const file = join(dir, 'settings.json')
    const store = new SettingsStore(file)
    expect(store.load().idleSeconds).toBe(180)
    store.updatePatch({ idleSeconds: 600, face: { enabled: true } })
    const reopened = new SettingsStore(file)
    expect(reopened.load().idleSeconds).toBe(600)
    expect(reopened.load().face.enabled).toBe(true)

    writeFileSync(file, '{broken json')
    const recovered = new SettingsStore(file)
    expect(recovered.load().idleSeconds).toBe(180)
    expect(readdirSync(dir).some((name) => name.startsWith('settings.json.corrupt-'))).toBe(true)
  })

  it('ghi nhật ký, giới hạn số lượng, trả mục mới nhất trước và bền vững qua lần mở lại', () => {
    const dir = tempDir()
    const file = join(dir, 'activity.json')
    const log = new ActivityLog(file)
    log.load()
    for (let i = 0; i < 510; i += 1) {
      log.append({ type: 'system', level: 'info', title: `Mục ${i}`, detail: 'Chi tiết' })
    }
    expect(log.list(1000)).toHaveLength(500)
    expect(log.list(5)[0].title).toBe('Mục 509')
    const reopened = new ActivityLog(file)
    reopened.load()
    expect(reopened.list(1)[0].title).toBe('Mục 509')
    reopened.clear()
    expect(reopened.list()).toEqual([])
    writeFileSync(file, '{"bad":true}')
    reopened.load()
    expect(reopened.list()).toEqual([])
  })
})
