import { FACE_EMBEDDING_LENGTH, FACE_SAMPLE_COUNT } from '../../shared/settings'
import type { FaceInfo, FaceVerifyResult } from '../../shared/types'
import type { SecretsVault, StoredFace } from './secretsVault'

export const FACE_MODEL_ID = 'vladmandic-face-api@1.7.15/tiny_face_detector+face_landmark_68+face_recognition'
export const FACE_RECOMMENDED_THRESHOLD = 0.52
/** Khoảng cách tối đa cho phép giữa các mẫu khi đăng ký để tránh gộp nhiều người/khuôn mặt nhiễu. */
export const FACE_ENROLL_MAX_SAMPLE_DISTANCE = 0.62

export function isValidFaceDescriptor(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === FACE_EMBEDDING_LENGTH &&
    value.every((n) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) < 50)
  )
}

export function euclideanDistance(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length) throw new Error('Descriptor lengths differ')
  let sum = 0
  for (let i = 0; i < a.length; i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0)
    sum += diff * diff
  }
  return Math.sqrt(sum)
}

/** Trung bình cộng các descriptor đã được kiểm tra hợp lệ. */
export function averageDescriptors(descriptors: ReadonlyArray<readonly number[]>): number[] {
  if (descriptors.length === 0) throw new Error('Cần ít nhất một mẫu khuôn mặt.')
  for (const descriptor of descriptors) {
    if (!isValidFaceDescriptor(descriptor)) throw new Error('Mẫu khuôn mặt không hợp lệ.')
  }
  const total = new Array<number>(FACE_EMBEDDING_LENGTH).fill(0)
  for (const descriptor of descriptors) {
    for (let i = 0; i < FACE_EMBEDDING_LENGTH; i += 1) total[i] += descriptor[i]
  }
  return total.map((value) => value / descriptors.length)
}

export function matchFaceDescriptor(
  descriptor: readonly number[],
  stored: StoredFace,
  threshold: number
): FaceVerifyResult {
  if (!isValidFaceDescriptor(descriptor) || !isValidFaceDescriptor(stored.template)) {
    return { matched: false }
  }
  const distance = euclideanDistance(descriptor, stored.template)
  // Làm tròn 4 chữ số để hiển thị/log ổn định, không ảnh hưởng quyết định.
  const rounded = Math.round(distance * 10_000) / 10_000
  return { matched: distance <= threshold, distance: rounded }
}

export class FaceService {
  constructor(private readonly vault: SecretsVault) {}

  getInfo(): FaceInfo {
    const face = this.vault.getFace()
    if (!face) return { enrolled: false, sampleCount: 0, enrolledAt: null, model: null }
    return { enrolled: true, sampleCount: face.sampleCount, enrolledAt: face.enrolledAt, model: face.model }
  }

  /**
   * Đăng ký khuôn mặt từ 3 mẫu (hoặc 3–5 mẫu) chất lượng tốt.
   * Chỉ lưu vector đặc trưng đã mã hoá, không lưu ảnh.
   */
  enroll(descriptors: unknown, model: unknown, nowIso = new Date().toISOString()): void {
    if (!Array.isArray(descriptors)) throw new Error('Dữ liệu khuôn mặt không hợp lệ.')
    if (descriptors.length < FACE_SAMPLE_COUNT || descriptors.length > 5) {
      throw new Error(`Cần đúng ${FACE_SAMPLE_COUNT} mẫu khuôn mặt để đăng ký.`)
    }
    for (const descriptor of descriptors) {
      if (!isValidFaceDescriptor(descriptor)) throw new Error('Mẫu khuôn mặt không hợp lệ.')
    }
    if (typeof model !== 'string' || !model.trim() || model.length > 160) {
      throw new Error('Thông tin model khuôn mặt không hợp lệ.')
    }
    for (let i = 0; i < descriptors.length; i += 1) {
      for (let j = i + 1; j < descriptors.length; j += 1) {
        if (euclideanDistance(descriptors[i], descriptors[j]) > FACE_ENROLL_MAX_SAMPLE_DISTANCE) {
          throw new Error('Các mẫu khuôn mặt không nhất quán. Hãy đăng ký lại ở nơi đủ sáng và giữ yên khuôn mặt.')
        }
      }
    }
    const template = averageDescriptors(descriptors)
    this.vault.setFace({
      template,
      sampleCount: descriptors.length,
      enrolledAt: nowIso,
      model: model.trim()
    })
  }

  verify(descriptor: unknown, threshold: number): FaceVerifyResult {
    if (!isValidFaceDescriptor(descriptor)) return { matched: false }
    const face = this.vault.getFace()
    if (!face) return { matched: false }
    return matchFaceDescriptor(descriptor, face, threshold)
  }

  remove(): void {
    this.vault.clearFace()
  }
}
