import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  BellOff,
  Camera,
  CameraOff,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  ScanFace,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X
} from 'lucide-react'
import {
  APP_PASSWORD_MAX_LENGTH,
  APP_PASSWORD_MIN_LENGTH,
  FACE_SAMPLE_COUNT,
  SETTING_LIMITS
} from '../../../../shared/settings'
import {
  FACE_MODEL_ID,
  captureEnrollmentSample,
  describeCameraError,
  loadFaceModels,
  openCamera,
  stopCamera
} from '../../lib/faceEngine'
import type { TabProps } from '../types'
import { Card, Notice, SectionHeader, Toggle, formatDateTime } from '../ui'

const api = () => window.privacyGuard

const THRESHOLD_OPTIONS = [0.45, 0.5, 0.52, 0.55, 0.6]

function thresholdLabel(value: number): string {
  if (value <= 0.46) return 'Nghiêm ngặt'
  if (value <= 0.51) return 'Chặt'
  if (value <= 0.53) return 'Khuyến nghị'
  if (value <= 0.57) return 'Cân bằng'
  return 'Dễ hơn'
}

interface FaceWarning {
  id: string
  tone: 'warning' | 'danger' | 'info'
  text: string
}

export function FaceTab({ state, run }: TabProps): React.JSX.Element {
  const { settings, face, status } = state
  const threshold = settings.face.threshold
  const faceActive = settings.face.enabled && face.enrolled

  const [dismissedWarnings, setDismissedWarnings] = useState<string[]>([])

  const [enrollOpen, setEnrollOpen] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading')
  const [cameraError, setCameraError] = useState<string | null>(null)
  const [samples, setSamples] = useState<number[][]>([])
  const [hint, setHint] = useState('')
  const [capturing, setCapturing] = useState(false)
  const [enrolling, setEnrolling] = useState(false)
  const [removing, setRemoving] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)

  // Cảnh báo ngữ cảnh — có thể đóng từng mục hoặc xoá tất cả.
  const warnings: FaceWarning[] = []
  if (!state.vaultAvailable) {
    warnings.push({
      id: 'vault',
      tone: 'danger',
      text: 'Không truy cập được dịch vụ mã hoá an toàn của Windows. Không thể đăng ký khuôn mặt hay đổi mật khẩu lúc này.'
    })
  }
  if (face.enrolled && !settings.face.enabled) {
    warnings.push({
      id: 'face-off',
      tone: 'info',
      text: 'Khuôn mặt đã được đăng ký nhưng Face Lock đang tắt. Bật Face Lock để dùng khuôn mặt khi mở khóa.'
    })
  }
  if (!state.hasAppPassword) {
    warnings.push({
      id: 'no-password',
      tone: 'warning',
      text: 'Bạn chưa đặt mật khẩu ứng dụng. Privacy Guard yêu cầu mật khẩu ứng dụng trước khi tự động khóa hoặc "Khóa ngay"; hãy đặt mật khẩu để bật khóa màn hình.'
    })
  }
  if (settings.face.enabled && !face.enrolled) {
    warnings.push({
      id: 'enabled-not-enrolled',
      tone: 'warning',
      text: 'Face Lock đang bật nhưng chưa có dữ liệu khuôn mặt. Hãy đăng ký 3 mẫu khuôn mặt để sử dụng.'
    })
  }
  const warningsKey = warnings.map((item) => item.id).join('|')
  const visibleWarnings = warnings.filter((item) => !dismissedWarnings.includes(item.id))

  useEffect(() => {
    const ids = warningsKey ? warningsKey.split('|') : []
    setDismissedWarnings((previous) => {
      const next = previous.filter((id) => ids.includes(id))
      return next.length === previous.length ? previous : next
    })
  }, [warningsKey])

  useEffect(() => {
    if (!enrollOpen) return
    const video = videoRef.current
    if (!video) return
    let cancelled = false
    setPhase('loading')
    setCameraError(null)
    setHint('Đang tải model nhận diện cục bộ…')

    const start = async (): Promise<void> => {
      try {
        await loadFaceModels()
      } catch {
        if (cancelled) return
        setPhase('error')
        setCameraError('Không tải được model nhận diện khuôn mặt cục bộ. Hãy thử lại.')
        return
      }
      if (cancelled) return
      setHint('Đang mở camera…')
      try {
        const stream = await openCamera(video)
        if (cancelled) {
          stopCamera(video, stream)
          return
        }
        streamRef.current = stream
        setPhase('ready')
        setHint('Camera đã sẵn sàng. Giữ khuôn mặt ở giữa khung hình rồi nhấn “Chụp mẫu”.')
      } catch (error) {
        if (cancelled) return
        setPhase('error')
        setCameraError(describeCameraError(error))
      }
    }

    void start()
    return () => {
      cancelled = true
      stopCamera(video, streamRef.current)
      streamRef.current = null
    }
  }, [enrollOpen, attempt])

  const toggleFace = async (enabled: boolean): Promise<void> => {
    await run(
      () => api().updateSettings({ face: { enabled } }),
      enabled ? 'Đã bật Face Lock.' : 'Đã tắt Face Lock.'
    )
  }

  const changeThreshold = async (raw: string): Promise<void> => {
    const value = Number(raw)
    if (!Number.isFinite(value) || value === threshold) return
    await run(
      () => api().updateSettings({ face: { threshold: value } }),
      `Đã đặt ngưỡng nhận diện ${value.toFixed(2)} (${thresholdLabel(value)}).`
    )
  }

  const startEnrollment = (): void => {
    if (enrolling) return
    setSamples([])
    setCameraError(null)
    setHint('')
    setPhase('loading')
    setEnrollOpen(true)
    setAttempt((value) => value + 1)
  }

  const closeEnrollment = (): void => {
    if (enrolling) return
    setEnrollOpen(false)
    setSamples([])
    setCameraError(null)
    setHint('')
    setPhase('loading')
  }

  const captureSample = async (): Promise<void> => {
    const video = videoRef.current
    if (!video || capturing || enrolling || phase !== 'ready' || samples.length >= FACE_SAMPLE_COUNT) return
    setCapturing(true)
    try {
      const result = await captureEnrollmentSample(video)
      if (!result.ok || !result.descriptor) {
        setHint(result.hint ?? 'Chưa nhận diện được khuôn mặt. Hãy giữ khuôn mặt ở giữa khung hình và thử lại.')
        return
      }
      const next = [...samples, result.descriptor]
      setSamples(next)
      setHint(
        next.length >= FACE_SAMPLE_COUNT
          ? 'Đã đủ 3 mẫu. Nhấn “Hoàn tất đăng ký” để lưu vector khuôn mặt.'
          : `Đã chụp mẫu ${next.length}/${FACE_SAMPLE_COUNT}. Hãy thay đổi góc mặt nhẹ và chụp mẫu tiếp theo.`
      )
    } catch {
      setHint('Không thể phân tích khuôn mặt từ camera. Hãy thử lại.')
    } finally {
      setCapturing(false)
    }
  }

  const finishEnrollment = async (): Promise<void> => {
    if (enrolling || samples.length !== FACE_SAMPLE_COUNT) return
    setEnrolling(true)
    try {
      const result = await run(
        () => api().enrollFace({ descriptors: samples, model: FACE_MODEL_ID }),
        'Đã đăng ký khuôn mặt. Face Lock đã được bật.'
      )
      if (result) {
        setEnrollOpen(false)
        setSamples([])
        setCameraError(null)
        setHint('')
        setPhase('loading')
      }
    } finally {
      setEnrolling(false)
    }
  }

  const removeFace = async (): Promise<void> => {
    if (removing || enrolling) return
    setRemoving(true)
    try {
      const result = await run(() => api().removeFace(), 'Đã xoá dữ liệu khuôn mặt và tắt Face Lock.')
      if (result && enrollOpen) closeEnrollment()
    } finally {
      setRemoving(false)
    }
  }

  const thresholdOptions = (THRESHOLD_OPTIONS.includes(threshold)
    ? THRESHOLD_OPTIONS
    : [...THRESHOLD_OPTIONS, threshold].sort((a, b) => a - b)
  ).map((value) => ({
    value,
    label: `${value.toFixed(2)} — ${value === threshold && !THRESHOLD_OPTIONS.includes(value) ? 'Hiện tại' : thresholdLabel(value)}`
  }))

  const faceLimit = SETTING_LIMITS.faceThreshold

  return (
    <div className="space-y-6">
      {visibleWarnings.length > 0 && (
        <Card className="p-5">
          <div className="mb-3 flex items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-[13px] font-bold text-ink">
              <ShieldAlert className="h-4 w-4 text-amber-500" /> Cảnh báo cần lưu ý
            </p>
            <button
              type="button"
              onClick={() => setDismissedWarnings(warnings.map((item) => item.id))}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11.5px] font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-ink"
            >
              <BellOff className="h-3.5 w-3.5" /> Xoá cảnh báo
            </button>
          </div>
          <div className="space-y-2.5">
            {visibleWarnings.map((item) => (
              <Notice
                key={item.id}
                tone={item.tone}
                onClose={() =>
                  setDismissedWarnings((previous) =>
                    previous.includes(item.id) ? previous : [...previous, item.id]
                  )
                }
              >
                {item.text}
              </Notice>
            ))}
          </div>
        </Card>
      )}

      {/* Cài đặt Face Lock */}
      <Card className="p-6">
        <SectionHeader
          icon={<ShieldCheck className="h-4.5 w-4.5" />}
          title="Face Lock"
          description="Khi máy đủ thời gian không hoạt động, Privacy Guard kiểm tra khuôn mặt cục bộ trước khi quyết định khóa màn hình. Khớp khuôn mặt giúp giữ máy mở thêm 60 giây; không khớp hoặc hết giờ sẽ khóa."
          right={
            <Toggle
              checked={settings.face.enabled}
              onChange={(value) => void toggleFace(value)}
              disabled={!face.enrolled || !state.vaultAvailable}
              label="Bật Face Lock"
            />
          }
        />
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-line bg-[#f8fbf9] p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[13px] font-bold text-ink">Trạng thái Face Lock</p>
                <p className="muted mt-0.5 text-xs">
                  {face.enrolled
                    ? `${face.sampleCount} mẫu khuôn mặt đã lưu mã hoá cục bộ.`
                    : 'Chưa có dữ liệu khuôn mặt được đăng ký.'}
                </p>
              </div>
              <span
                className={`chip shrink-0 ${
                  faceActive
                    ? 'bg-mint-soft text-teal'
                    : settings.face.enabled && !face.enrolled
                      ? 'bg-amber-100 text-amber-700'
                      : 'bg-slate-100 text-slate-500'
                }`}
              >
                {faceActive ? 'Đang bảo vệ' : settings.face.enabled ? 'Thiếu dữ liệu' : 'Đang tắt'}
              </span>
            </div>
            {!face.enrolled && (
              <p className="mt-3 flex items-start gap-2 text-xs font-medium leading-relaxed text-amber-700">
                <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                Hãy đăng ký khuôn mặt bên dưới rồi bật Face Lock.
              </p>
            )}
            {status.checkingPresence && (
              <p className="mt-3 flex items-center gap-2 text-xs font-semibold text-teal">
                <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> Đang kiểm tra hiện diện…
              </p>
            )}
          </div>
          <div className="rounded-2xl border border-line bg-[#f8fbf9] p-4">
            <label htmlFor="face-threshold" className="label">
              Ngưỡng khớp khuôn mặt
            </label>
            <select
              id="face-threshold"
              value={String(threshold)}
              onChange={(event) => void changeThreshold(event.target.value)}
              disabled={!state.vaultAvailable}
              className="input"
            >
              {thresholdOptions.map((option) => (
                <option key={option.value} value={String(option.value)}>
                  {option.label}
                </option>
              ))}
            </select>
            <p className="muted mt-2 text-xs">
              Khoảng cách Euclidean tối đa để coi là khớp ({faceLimit.min.toFixed(2)}–{faceLimit.max.toFixed(2)}). Càng
              nhỏ càng nghiêm ngặt; khuyến nghị 0,52.
            </p>
          </div>
        </div>
      </Card>

      {/* Đăng ký khuôn mặt */}
      <Card className="p-6">
        <SectionHeader
          icon={<ScanFace className="h-4.5 w-4.5" />}
          title="Đăng ký khuôn mặt"
          description={`Chụp ${FACE_SAMPLE_COUNT} mẫu khuôn mặt ở các góc hơi khác nhau. Ứng dụng chỉ lưu vector đặc trưng 128 chiều đã mã hoá cục bộ, không lưu ảnh và không gửi dữ liệu đi đâu.`}
          right={
            enrollOpen ? (
              <span className="chip bg-mint-soft text-teal">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-teal" /> Đang đăng ký
              </span>
            ) : (
              <span className={`chip ${face.enrolled ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                {face.enrolled ? 'Đã đăng ký' : 'Chưa đăng ký'}
              </span>
            )
          }
        />

        <div className="mt-5">
          {!enrollOpen ? (
            face.enrolled ? (
              <div className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-2xl border border-line bg-[#f8fbf9] p-4">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Số mẫu đã lưu</p>
                    <p className="mt-1 text-[15px] font-bold text-ink">{face.sampleCount} mẫu</p>
                  </div>
                  <div className="rounded-2xl border border-line bg-[#f8fbf9] p-4">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Cập nhật lúc</p>
                    <p className="mt-1 text-[15px] font-bold text-ink">{formatDateTime(face.enrolledAt)}</p>
                  </div>
                  <div className="rounded-2xl border border-line bg-[#f8fbf9] p-4">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Ngưỡng hiện tại</p>
                    <p className="mt-1 text-[15px] font-bold text-ink">
                      {threshold.toFixed(2)}{' '}
                      <span className="text-xs font-semibold text-slate-500">({thresholdLabel(threshold)})</span>
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={startEnrollment}
                    disabled={!state.vaultAvailable || enrolling || removing}
                    className="btn-teal"
                  >
                    <RefreshCw className="h-4 w-4" /> Đăng ký lại
                  </button>
                  <button
                    type="button"
                    onClick={() => void removeFace()}
                    disabled={removing || enrolling}
                    className="btn-danger"
                  >
                    <Trash2 className="h-4 w-4" /> {removing ? 'Đang xoá…' : 'Xoá dữ liệu khuôn mặt'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-start gap-4 rounded-2xl border border-dashed border-teal/25 bg-[#f6fbf9] p-5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-bold text-ink">Bạn chưa đăng ký khuôn mặt</p>
                  <p className="muted mt-1 max-w-[560px]">
                    Cần camera hoạt động và nơi đủ sáng. Sau khi đăng ký thành công, Face Lock sẽ tự động được bật.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={startEnrollment}
                  disabled={!state.vaultAvailable || enrolling || removing}
                  className="btn-teal shrink-0"
                >
                  <Camera className="h-4 w-4" /> Bắt đầu đăng ký
                </button>
              </div>
            )
          ) : (
            <div className="grid gap-5 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
              <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl border border-[#0c3b3b]/15 bg-[#06181d]">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  className={`h-full w-full scale-x-[-1] object-cover transition-opacity duration-300 ${
                    phase === 'ready' ? 'opacity-100' : 'opacity-0'
                  }`}
                />
                {phase !== 'ready' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center text-teal-100">
                    {phase === 'loading' ? (
                      <LoaderCircle className="h-9 w-9 animate-spin text-mint" />
                    ) : (
                      <CameraOff className="h-9 w-9 text-amber-300" />
                    )}
                    <p className="text-xs font-semibold leading-relaxed text-teal-50/85">
                      {phase === 'loading' ? hint || 'Đang chuẩn bị camera…' : 'Camera chưa sẵn sàng'}
                    </p>
                  </div>
                )}
                {phase === 'ready' && (
                  <>
                    <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_46%,rgba(3,15,18,0.55)_100%)]" />
                    <div className="pointer-events-none absolute left-1/2 top-1/2 h-[72%] w-[52%] -translate-x-1/2 -translate-y-1/2 rounded-[48%] border-2 border-dashed border-mint/70" />
                    <span className="chip absolute left-3 top-3 bg-black/45 text-mint backdrop-blur">
                      <Camera className="h-3 w-3" /> Camera trực tiếp
                    </span>
                    {capturing && (
                      <>
                        <span className="absolute inset-0 rounded-full border border-mint/40 [animation:pulse-ring_1.6s_ease-out_infinite]" />
                        <span className="chip absolute bottom-3 left-1/2 -translate-x-1/2 bg-black/55 text-mint backdrop-blur">
                          <LoaderCircle className="h-3 w-3 animate-spin" /> Đang phân tích khuôn mặt…
                        </span>
                      </>
                    )}
                  </>
                )}
              </div>

              <div className="flex min-w-0 flex-col">
                <p className="text-[13px] font-bold text-ink">Tiến trình chụp mẫu</p>
                <div className="mt-3 grid grid-cols-3 gap-2.5">
                  {Array.from({ length: FACE_SAMPLE_COUNT }, (_, index) => {
                    const done = index < samples.length
                    const current = index === samples.length && phase === 'ready' && !enrolling
                    return (
                      <div
                        key={index}
                        className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition ${
                          done
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : current
                              ? 'border-teal/40 bg-mint-soft/60 text-teal'
                              : 'border-line bg-[#f8fbf9] text-slate-400'
                        }`}
                      >
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                            done
                              ? 'bg-emerald-500 text-white'
                              : current
                                ? 'bg-teal text-white'
                                : 'bg-slate-200 text-slate-500'
                          }`}
                        >
                          {done ? <CheckCircle2 className="h-3.5 w-3.5" /> : index + 1}
                        </span>
                        <span className="truncate">{done ? `Mẫu ${index + 1}` : current ? 'Kế tiếp' : `Mẫu ${index + 1}`}</span>
                      </div>
                    )
                  })}
                </div>

                <div className="mt-4">
                  {cameraError ? (
                    <Notice tone="danger" onClose={() => setCameraError(null)}>
                      {cameraError}
                    </Notice>
                  ) : (
                    <p
                      role="status"
                      className="flex items-start gap-2 rounded-xl border border-line bg-[#f8fbf9] px-3.5 py-2.5 text-[12.5px] font-medium leading-relaxed text-slate-600"
                    >
                      <ScanFace className="mt-0.5 h-4 w-4 shrink-0 text-teal" />
                      <span>{hint || 'Đang chuẩn bị camera…'}</span>
                    </p>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => void captureSample()}
                    disabled={phase !== 'ready' || capturing || enrolling || samples.length >= FACE_SAMPLE_COUNT}
                    className="btn-teal"
                  >
                    {capturing ? (
                      <LoaderCircle className="h-4 w-4 animate-spin" />
                    ) : (
                      <Camera className="h-4 w-4" />
                    )}
                    {capturing
                      ? 'Đang chụp…'
                      : samples.length >= FACE_SAMPLE_COUNT
                        ? 'Đã đủ mẫu'
                        : samples.length === 0
                          ? 'Chụp mẫu 1'
                          : `Chụp mẫu ${samples.length + 1}`}
                  </button>
                  <button
                    type="button"
                    onClick={() => void finishEnrollment()}
                    disabled={samples.length !== FACE_SAMPLE_COUNT || enrolling || capturing}
                    className="btn-primary"
                  >
                    {enrolling ? (
                      <LoaderCircle className="h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4" />
                    )}
                    {enrolling ? 'Đang lưu…' : 'Hoàn tất đăng ký'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSamples([])
                      setHint('Đã xoá các mẫu vừa chụp. Hãy chụp lại từ mẫu 1.')
                    }}
                    disabled={samples.length === 0 || capturing || enrolling}
                    className="btn-soft"
                  >
                    <RefreshCw className="h-4 w-4" /> Chụp lại
                  </button>
                  <button type="button" onClick={closeEnrollment} disabled={enrolling} className="btn-ghost">
                    <X className="h-4 w-4" /> Huỷ
                  </button>
                </div>

                {phase === 'error' && (
                  <button
                    type="button"
                    onClick={() => setAttempt((value) => value + 1)}
                    disabled={enrolling}
                    className="btn-soft mt-3 self-start"
                  >
                    <RefreshCw className="h-4 w-4" /> Thử lại camera
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        <p className="mt-4 flex items-start gap-2 border-t border-line pt-4 text-[11.5px] font-medium leading-relaxed text-slate-500">
          <LockKeyhole className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal" />
          <span>
            Model cục bộ: <span className="font-mono text-[11px] text-ink">{face.model ?? FACE_MODEL_ID}</span>. Thời gian
            kiểm tra hiện diện trước khi khóa: {Math.round(settings.face.presenceTimeoutMs / 100) / 10} giây. Dữ liệu
            khuôn mặt được mã hoá AES-256-GCM với khoá bọc bởi DPAPI và không rời khỏi máy.
          </span>
        </p>
      </Card>

      <PasswordManager hasPassword={state.hasAppPassword} disabled={!state.vaultAvailable} run={run} />
    </div>
  )
}

function PasswordManager({
  hasPassword,
  disabled,
  run
}: {
  hasPassword: boolean
  disabled: boolean
  run: TabProps['run']
}): React.JSX.Element {
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [removePassword, setRemovePassword] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'save' | 'remove' | null>(null)

  useEffect(() => {
    setCurrent('')
    setNext('')
    setConfirm('')
    setRemovePassword('')
    setError(null)
    setShow(false)
  }, [hasPassword])

  const inputType = show ? 'text' : 'password'
  const locked = disabled || busy !== null

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (locked) return
    if (hasPassword && !current) {
      setError('Vui lòng nhập mật khẩu ứng dụng hiện tại.')
      return
    }
    if (next.length < APP_PASSWORD_MIN_LENGTH) {
      setError(`Mật khẩu mới phải có ít nhất ${APP_PASSWORD_MIN_LENGTH} ký tự.`)
      return
    }
    if (next.length > APP_PASSWORD_MAX_LENGTH) {
      setError(`Mật khẩu mới không được dài quá ${APP_PASSWORD_MAX_LENGTH} ký tự.`)
      return
    }
    if (next !== confirm) {
      setError('Mật khẩu nhập lại không khớp.')
      return
    }
    setError(null)
    setBusy('save')
    try {
      const result = await run(
        () =>
          api().setAppPassword(
            hasPassword ? { currentPassword: current, newPassword: next } : { newPassword: next }
          ),
        hasPassword ? 'Đã đổi mật khẩu ứng dụng.' : 'Đã đặt mật khẩu ứng dụng.'
      )
      if (result) {
        setCurrent('')
        setNext('')
        setConfirm('')
        setShow(false)
      }
    } finally {
      setBusy(null)
    }
  }

  const remove = async (): Promise<void> => {
    if (locked) return
    if (!removePassword) {
      setError('Nhập mật khẩu hiện tại để xoá mật khẩu ứng dụng.')
      return
    }
    setError(null)
    setBusy('remove')
    try {
      const result = await run(
        () => api().removeAppPassword({ currentPassword: removePassword }),
        'Đã xoá mật khẩu ứng dụng.'
      )
      if (result) {
        setRemovePassword('')
        setShow(false)
      }
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card className="p-6">
      <SectionHeader
        icon={<KeyRound className="h-4.5 w-4.5" />}
        title="Mật khẩu ứng dụng"
        description="Dùng để mở khóa màn hình, xác nhận khi đổi hoặc xoá mật khẩu và bắt buộc phải có trước khi khóa màn hình. Privacy Guard chỉ dùng mật khẩu ứng dụng (và khuôn mặt nếu bật Face Lock), không dùng mật khẩu Windows. Mật khẩu được băm bằng scrypt với salt riêng và lưu trong kho mã hoá cục bộ; không lưu mật khẩu gốc."
        right={
          <span
            className={`chip ${
              hasPassword ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
            }`}
          >
            {hasPassword ? 'Đã đặt mật khẩu' : 'Chưa đặt mật khẩu'}
          </span>
        }
      />
      {disabled && (
        <div className="mt-4">
          <Notice tone="warning">
            Kho mã hoá cục bộ tạm không khả dụng nên chưa thể đặt hay đổi mật khẩu ứng dụng.
          </Notice>
        </div>
      )}

      <form onSubmit={(event) => void submit(event)} className="mt-5 space-y-4">
        <div className={`grid gap-4 ${hasPassword ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}>
          {hasPassword && (
            <div>
              <label htmlFor="face-current-password" className="label">
                Mật khẩu hiện tại
              </label>
              <input
                id="face-current-password"
                name="currentPassword"
                type={inputType}
                value={current}
                onChange={(event) => {
                  setCurrent(event.target.value)
                  setError(null)
                }}
                placeholder="Nhập mật khẩu ứng dụng hiện tại"
                autoComplete="current-password"
                maxLength={APP_PASSWORD_MAX_LENGTH}
                disabled={locked}
                className="input"
              />
            </div>
          )}
          <div>
            <label htmlFor="face-new-password" className="label">
              {hasPassword ? 'Mật khẩu mới' : 'Mật khẩu ứng dụng'}
            </label>
            <input
              id="face-new-password"
              name="newPassword"
              type={inputType}
              value={next}
              onChange={(event) => {
                setNext(event.target.value)
                setError(null)
              }}
              placeholder={`Ít nhất ${APP_PASSWORD_MIN_LENGTH} ký tự`}
              autoComplete="new-password"
              maxLength={APP_PASSWORD_MAX_LENGTH}
              disabled={locked}
              className="input"
            />
          </div>
          <div>
            <label htmlFor="face-confirm-password" className="label">
              Nhập lại mật khẩu mới
            </label>
            <input
              id="face-confirm-password"
              name="confirmPassword"
              type={inputType}
              value={confirm}
              onChange={(event) => {
                setConfirm(event.target.value)
                setError(null)
              }}
              placeholder="Nhập lại mật khẩu"
              autoComplete="new-password"
              maxLength={APP_PASSWORD_MAX_LENGTH}
              disabled={locked}
              className="input"
            />
          </div>
        </div>

        {hasPassword && (
          <p className="text-[11.5px] font-medium leading-relaxed text-slate-400">
            Nhập mật khẩu ứng dụng hiện tại để xác nhận. Privacy Guard không có đường khôi phục bằng mật khẩu Windows.
          </p>
        )}

        {error && (
          <Notice tone="danger" onClose={() => setError(null)}>
            {error}
          </Notice>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button type="submit" disabled={locked} className="btn-teal">
            {busy === 'save' ? (
              <LoaderCircle className="h-4 w-4 animate-spin" />
            ) : (
              <ShieldCheck className="h-4 w-4" />
            )}
            {busy === 'save' ? 'Đang lưu…' : hasPassword ? 'Đổi mật khẩu' : 'Đặt mật khẩu'}
          </button>
          <button
            type="button"
            onClick={() => setShow((value) => !value)}
            aria-pressed={show}
            className="btn-ghost px-3 py-2 text-xs"
          >
            {show ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}{' '}
            {show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
          </button>
          <span className="text-[11px] font-medium text-slate-400">
            Từ {APP_PASSWORD_MIN_LENGTH} đến {APP_PASSWORD_MAX_LENGTH} ký tự.
          </span>
        </div>
      </form>

      {hasPassword && (
        <div className="mt-5 border-t border-line pt-5">
          <p className="text-[13px] font-bold text-ink">Xoá mật khẩu ứng dụng</p>
          <p className="muted mt-1 max-w-[660px]">
            Sau khi xoá, tự động khóa và "Khóa ngay" sẽ tạm ngưng cho tới khi bạn đặt mật khẩu mới. Chỉ còn khuôn mặt (nếu đã đăng ký) dùng để mở khóa.
          </p>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              void remove()
            }}
            className="mt-3 flex flex-wrap items-end gap-2.5"
          >
            <div className="min-w-[220px] flex-1 md:max-w-[340px]">
              <label htmlFor="face-remove-password" className="label">
                Mật khẩu hiện tại
              </label>
              <input
                id="face-remove-password"
                name="removeCurrentPassword"
                type={inputType}
                value={removePassword}
                onChange={(event) => {
                  setRemovePassword(event.target.value)
                  setError(null)
                }}
                placeholder="Nhập mật khẩu ứng dụng hiện tại"
                autoComplete="current-password"
                maxLength={APP_PASSWORD_MAX_LENGTH}
                disabled={locked}
                className="input"
              />
            </div>
            <button type="submit" disabled={locked || !removePassword} className="btn-danger">
              {busy === 'remove' ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
              {busy === 'remove' ? 'Đang xoá…' : 'Xoá mật khẩu ứng dụng'}
            </button>
          </form>
        </div>
      )}
    </Card>
  )
}
