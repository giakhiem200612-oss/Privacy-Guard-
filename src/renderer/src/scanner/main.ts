import { describeCameraError, detectDescriptor, loadFaceModels, openCamera, stopCamera } from '../lib/faceEngine'
import type { PresenceScanRequest, PresenceScanResult } from '../../../shared/types'

const api = window.privacyGuard
const video = document.createElement('video')
let chain: Promise<void> = Promise.resolve()
let latestSeq = 0
let cancelledThrough = 0

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const report = (result: PresenceScanResult): void => api.sendScannerResult(result)

// Đăng ký lắng nghe trước khi báo ready; nạp model sớm để lần quét đầu nhanh.
api.onScannerRequest((request) => {
  latestSeq += 1
  const seq = latestSeq
  chain = chain.then(() => runScan(request, seq)).catch(() => undefined)
})
api.onScannerCancel(() => {
  cancelledThrough = latestSeq
})
api.sendScannerReady()
void loadFaceModels().catch(() => undefined)

async function loadModelsOrReport(id: string, isCancelled: () => boolean): Promise<boolean> {
  try {
    await loadFaceModels()
  } catch {
    report({ id, matched: false, reason: 'model-error', message: 'Không tải được model nhận diện khuôn mặt.' })
    return false
  }
  if (isCancelled()) {
    report({ id, matched: false, reason: 'cancelled' })
    return false
  }
  return true
}

async function runScan(request: PresenceScanRequest, seq: number): Promise<void> {
  const { id, timeoutMs } = request
  const isCancelled = (): boolean => seq <= cancelledThrough
  if (!(await loadModelsOrReport(id, isCancelled))) return

  let stream: MediaStream
  try {
    stream = await openCamera(video)
  } catch (error) {
    report({ id, matched: false, reason: 'no-camera', message: describeCameraError(error) })
    return
  }

  try {
    const deadline = Date.now() + Math.max(500, timeoutMs)
    while (Date.now() < deadline) {
      if (isCancelled()) {
        report({ id, matched: false, reason: 'cancelled' })
        return
      }
      const descriptor = await detectDescriptor(video, { inputSize: 224, scoreThreshold: 0.5 })
      if (isCancelled()) {
        report({ id, matched: false, reason: 'cancelled' })
        return
      }
      if (descriptor) {
        const result = await api.scannerCheckFace({ descriptor })
        if (result.matched) {
          report({ id, matched: true, reason: 'matched' })
          return
        }
      }
      await delay(240)
    }
    report({ id, matched: false, reason: 'timeout' })
  } catch {
    report({ id, matched: false, reason: 'error', message: 'Lỗi khi quét khuôn mặt.' })
  } finally {
    stopCamera(video, stream)
  }
}
