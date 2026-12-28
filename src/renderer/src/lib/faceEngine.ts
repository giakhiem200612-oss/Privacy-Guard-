import * as faceapi from '@vladmandic/face-api'

/** Model cục bộ đóng gói trong ứng dụng; không có request nào tới server AI. */
export const FACE_MODEL_ID = 'vladmandic-face-api@1.7.15/tiny_face_detector+face_landmark_68+face_recognition'
const MODELS_URL = new URL('./models/', document.baseURI).href
let modelPromise: Promise<void> | null = null

type WeightMap = Awaited<ReturnType<typeof faceapi.tf.io.loadWeights>>

/**
 * Nạp manifest + trọng số của một model bằng URL chuẩn.
 * Không dùng net.loadFromUri vì hàm đó chỉ nhận diện scheme http(s): với URL app://bundle/models/
 * của bản build, face-api biến nó thành app:/bundle/models/... (mất host) và request trả 404.
 */
async function loadModelWeights(modelName: string): Promise<WeightMap> {
  const manifestUrl = new URL(`${modelName}-weights_manifest.json`, MODELS_URL)
  const response = await fetch(manifestUrl)
  if (!response.ok) throw new Error(`Không tải được manifest model ${modelName} (HTTP ${response.status}).`)
  const manifest = (await response.json()) as Parameters<typeof faceapi.tf.io.loadWeights>[0]
  return faceapi.tf.io.loadWeights(manifest, MODELS_URL.replace(/\/+$/, ''))
}

function applyWeights(
  net: { isLoaded: boolean; loadFromWeightMap: (weights: WeightMap) => void },
  weights: WeightMap
): void {
  if (!net.isLoaded) net.loadFromWeightMap(weights)
}

export function loadFaceModels(): Promise<void> {
  if (!modelPromise) {
    modelPromise = (async () => {
      const [detectorWeights, landmarkWeights, recognitionWeights] = await Promise.all([
        loadModelWeights('tiny_face_detector_model'),
        loadModelWeights('face_landmark_68_model'),
        loadModelWeights('face_recognition_model')
      ])
      applyWeights(faceapi.nets.tinyFaceDetector, detectorWeights)
      applyWeights(faceapi.nets.faceLandmark68Net, landmarkWeights)
      applyWeights(faceapi.nets.faceRecognitionNet, recognitionWeights)
    })().catch((error) => {
      modelPromise = null
      throw error
    })
  }
  return modelPromise
}

export async function openCamera(video: HTMLVideoElement): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Trình duyệt không hỗ trợ truy cập camera.')
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }
  })
  video.srcObject = stream
  video.muted = true
  video.playsInline = true
  await video.play()
  // Đợi frame đầu tiên có kích thước thực để tránh detect trên video 0x0.
  await new Promise<void>((resolve) => {
    if (video.videoWidth > 0 && video.videoHeight > 0) return resolve()
    const done = (): void => resolve()
    video.addEventListener('loadeddata', done, { once: true })
    setTimeout(done, 2500)
  })
  return stream
}

export function stopCamera(video: HTMLVideoElement | null, stream: MediaStream | null): void {
  if (stream) {
    for (const track of stream.getTracks()) {
      try {
        track.stop()
      } catch {
        // bỏ qua
      }
    }
  }
  if (video) {
    try {
      video.pause()
    } catch {
      // bỏ qua
    }
    video.srcObject = null
  }
}

export function describeCameraError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : error instanceof Error ? error.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Quyền truy cập camera bị từ chối.'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Không tìm thấy camera trên thiết bị.'
  if (name === 'NotReadableError' || name === 'AbortError') return 'Camera đang được ứng dụng khác sử dụng hoặc gặp lỗi.'
  return 'Không thể mở camera.'
}

/**
 * Nhận diện một khuôn mặt và trả về descriptor 128 chiều.
 * inputSize nhỏ (224–320) cho quét nhanh; enrollment dùng 320 để chính xác hơn.
 */
export async function detectDescriptor(
  video: HTMLVideoElement,
  options: { inputSize?: number; scoreThreshold?: number } = {}
): Promise<number[] | null> {
  if (video.readyState < 2 || video.videoWidth === 0) return null
  const detector = new faceapi.TinyFaceDetectorOptions({
    inputSize: options.inputSize ?? 224,
    scoreThreshold: options.scoreThreshold ?? 0.5
  })
  const result = await faceapi.detectSingleFace(video, detector).withFaceLandmarks().withFaceDescriptor()
  if (!result?.descriptor) return null
  return Array.from(result.descriptor)
}

export interface EnrollmentSample {
  ok: boolean
  descriptor?: number[]
  hint?: string
}

/** Chụp một mẫu đăng ký kèm kiểm tra bố cục cơ bản (khuôn mặt đủ lớn, gần giữa khung hình). */
export async function captureEnrollmentSample(video: HTMLVideoElement): Promise<EnrollmentSample> {
  if (video.readyState < 2 || video.videoWidth === 0) return { ok: false, hint: 'Camera chưa sẵn sàng.' }
  const detector = new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.55 })
  const result = await faceapi.detectSingleFace(video, detector).withFaceLandmarks().withFaceDescriptor()
  if (!result?.descriptor) return { ok: false, hint: 'Chưa thấy khuôn mặt rõ ràng. Hãy nhìn thẳng vào camera.' }
  const box = result.detection.box
  const ratio = box.width / video.videoWidth
  const centerX = (box.x + box.width / 2) / video.videoWidth
  if (ratio < 0.16) return { ok: false, hint: 'Khuôn mặt còn nhỏ trong khung hình. Hãy lại gần camera hơn.' }
  if (Math.abs(centerX - 0.5) > 0.22) return { ok: false, hint: 'Hãy đưa khuôn mặt vào chính giữa khung hình.' }
  return { ok: true, descriptor: Array.from(result.descriptor) }
}

/** Trạng thái nạp model dùng chung cho các trang. */
export function isFaceModelLoaded(): boolean {
  return Boolean(faceapi.nets.tinyFaceDetector.isLoaded && faceapi.nets.faceLandmark68Net.isLoaded && faceapi.nets.faceRecognitionNet.isLoaded)
}


