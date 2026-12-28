import { useEffect, useRef, useState, type FormEvent, type JSX } from 'react'
import {
  ArrowLeft,
  Camera,
  CameraOff,
  CheckCircle2,
  CircleAlert,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  LogOut,
  ScanFace,
  ShieldAlert,
  ShieldCheck
} from 'lucide-react'
import type { LockInfo, UnlockAttemptResult } from '../../../shared/types'
import { describeCameraError, detectDescriptor, loadFaceModels, openCamera, stopCamera } from '../lib/faceEngine'

type FaceState = 'off' | 'loading' | 'scanning' | 'matched' | 'unmatched' | 'error'

const api = () => window.privacyGuard

function formatTime(date: Date): string {
  return date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false })
}

function formatDate(date: Date): string {
  const raw = date.toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })
  return raw.charAt(0).toUpperCase() + raw.slice(1)
}

export function LockScreen(): JSX.Element {
  const [info, setInfo] = useState<LockInfo | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [now, setNow] = useState(() => new Date())

  const [intent, setIntent] = useState<'unlock' | 'exit'>('unlock')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [attempts, setAttempts] = useState(0)
  const [remaining, setRemaining] = useState<number | null>(null)

  const [faceState, setFaceState] = useState<FaceState>('off')
  const [faceMessage, setFaceMessage] = useState('Đang chuẩn bị nhận diện khuôn mặt…')
  const [facePaused, setFacePaused] = useState(false)

  const inputRef = useRef<HTMLInputElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    let active = true
    api()
      .getLockInfo()
      .then((value) => {
        if (!active) return
        setInfo(value)
        setFacePaused(!value.faceEnabled)
      })
      .catch((err: unknown) => {
        if (active) setLoadError(err instanceof Error ? err.message : 'Không đọc được trạng thái khóa.')
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const video = videoRef.current
    if (!video || !info || !info.primary || !info.faceEnabled || facePaused) {
      if (info && (!info.primary || !info.faceEnabled)) setFaceState('off')
      return
    }
    let cancelled = false
    const run = async (): Promise<void> => {
      setFaceState('loading')
      setFaceMessage('Đang tải model nhận diện cục bộ…')
      try {
        await loadFaceModels()
      } catch {
        if (!cancelled) {
          setFaceState('error')
          setFaceMessage('Không tải được model nhận diện khuôn mặt.')
        }
        return
      }
      if (cancelled) return
      try {
        streamRef.current = await openCamera(video)
      } catch (err) {
        if (!cancelled) {
          setFaceState('error')
          setFaceMessage(describeCameraError(err))
        }
        return
      }
      if (cancelled) {
        stopCamera(video, streamRef.current)
        streamRef.current = null
        return
      }
      setFaceState('scanning')
      setFaceMessage('Đang quét khuôn mặt của chủ máy…')
      while (!cancelled && videoRef.current) {
        let descriptor: number[] | null = null
        try {
          descriptor = await detectDescriptor(videoRef.current, { inputSize: 224, scoreThreshold: 0.5 })
        } catch {
          descriptor = null
        }
        if (cancelled) break
        if (descriptor) {
          try {
            const result = await api().submitLockFace({ descriptor })
            if (cancelled) break
            if (result.matched) {
              setFaceState('matched')
              setFaceMessage('Đã nhận diện chủ máy — đang mở khóa…')
              return
            }
          } catch {
            // Cửa sổ có thể vừa được mở khóa bởi cửa sổ khác.
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 280))
      }
    }
    void run()
    return () => {
      cancelled = true
      stopCamera(video, streamRef.current)
      streamRef.current = null
    }
  }, [info, facePaused])

  const focusPassword = (): void => {
    setTimeout(() => inputRef.current?.focus(), 30)
  }

  const submit = async (event?: FormEvent): Promise<void> => {
    event?.preventDefault()
    if (submitting) return
    if (!password) {
      setError('Vui lòng nhập mật khẩu.')
      focusPassword()
      return
    }
    setSubmitting(true)
    setError(null)
    setNotice(null)
    try {
      const result: UnlockAttemptResult = await api().submitUnlock({ password, intent })
      if (result.ok) return
      setPassword('')
      setError(result.error ?? 'Xác thực thất bại.')
      if (typeof result.attempts === 'number') setAttempts(result.attempts)
      setRemaining(typeof result.remainingBeforeClose === 'number' ? result.remainingBeforeClose : null)
      if (result.notice) setNotice(result.notice)
      focusPassword()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xác thực lúc này.')
    } finally {
      setSubmitting(false)
    }
  }

  const beginExit = (): void => {
    setIntent('exit')
    setError(null)
    setNotice(null)
    setPassword('')
    focusPassword()
  }

  const cancelExit = (): void => {
    setIntent('unlock')
    setError(null)
    setPassword('')
  }

  const emergencyExit = async (): Promise<void> => {
    try {
      await api().emergencyExitLock()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể thoát khẩn cấp.')
    }
  }

  if (!info) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-[#041019] text-white">
        <div className="flex flex-col items-center gap-4">
          {loadError ? <CircleAlert className="h-9 w-9 text-rose-400" /> : <LoaderCircle className="h-9 w-9 animate-spin text-teal-300" />}
          <p className="text-sm text-slate-300">{loadError ?? 'Đang khởi tạo lớp bảo vệ Privacy Guard…'}</p>
        </div>
      </div>
    )
  }

  const canFace = info.primary && info.faceEnabled
  const isExit = intent === 'exit'
  // Nút "Dùng mật khẩu" chỉ hữu ích khi còn mật khẩu ứng dụng để nhập.
  const canUsePassword = info.appPasswordAvailable && !isExit

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#041019] text-white">
      <div className="pointer-events-none absolute -left-48 -top-56 h-[640px] w-[640px] rounded-full bg-teal-500/20 blur-[140px]" />
      <div className="pointer-events-none absolute -bottom-72 right-[-140px] h-[720px] w-[720px] rounded-full bg-cyan-500/10 blur-[160px]" />
      <div className="relative z-10 flex h-full flex-col px-12 py-9">
        <header className="flex items-start justify-between">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-teal-300 to-teal-600 text-[#052024] shadow-lg shadow-teal-950/40">
              <ShieldCheck className="h-6 w-6" strokeWidth={2.4} />
            </div>
            <div>
              <p className="text-[15px] font-extrabold tracking-tight text-white">Privacy Guard</p>
              <p className="text-[11px] font-medium uppercase tracking-[0.22em] text-teal-200/60">Lớp bảo vệ màn hình</p>
            </div>
          </div>
          <div className="text-right">
            <p className="font-mono text-4xl font-medium tracking-tight text-white/95">{formatTime(now)}</p>
            <p className="mt-1 text-xs font-medium text-slate-300/80">{formatDate(now)}</p>
          </div>
        </header>
        <main className="flex flex-1 items-center justify-center py-5">
          <div className="grid w-full max-w-[1160px] grid-cols-[0.92fr_1.08fr] overflow-hidden rounded-[34px] border border-white/10 bg-white/[0.045] shadow-[0_40px_120px_-40px_rgba(0,0,0,0.8)] backdrop-blur-xl">
            <section className="relative flex flex-col items-center justify-center border-r border-white/10 bg-gradient-to-b from-teal-300/[0.09] via-transparent to-cyan-400/[0.04] px-8 py-10">
              {canFace ? (
                <>
                  <div className="relative mb-6 flex h-[292px] w-[292px] items-center justify-center">
                    {(faceState === 'scanning' || faceState === 'loading') && (
                      <>
                        <span className="absolute inset-0 rounded-full border border-teal-300/30 [animation:pulse-ring_2.4s_ease-out_infinite]" />
                        <span className="absolute inset-0 rounded-full border border-teal-300/20 [animation:pulse-ring_2.4s_ease-out_0.8s_infinite]" />
                      </>
                    )}
                    <div className={`relative h-[252px] w-[252px] overflow-hidden rounded-full border-2 bg-[#071a22] transition-colors duration-500 ${faceState === 'matched' ? 'border-emerald-300 shadow-[0_0_60px_-8px_rgba(52,211,153,0.6)]' : 'border-teal-300/40 shadow-[0_0_70px_-18px_rgba(45,212,191,0.55)]'}`}>
                      <video ref={videoRef} className={`h-full w-full scale-x-[-1] object-cover transition-opacity duration-500 ${faceState === 'scanning' || faceState === 'matched' ? 'opacity-100' : 'opacity-0'}`} />
                      {(faceState === 'loading' || faceState === 'error' || faceState === 'off') && (
                        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#071a22] text-teal-200/80">
                          {faceState === 'loading' ? (
                            <LoaderCircle className="h-10 w-10 animate-spin" />
                          ) : faceState === 'error' ? (
                            <CameraOff className="h-10 w-10 text-amber-300" />
                          ) : (
                            <ScanFace className="h-10 w-10" />
                          )}
                        </div>
                      )}
                      {faceState === 'scanning' && (
                        <div className="pointer-events-none absolute inset-x-8 top-1/2 h-px bg-gradient-to-r from-transparent via-teal-200/90 to-transparent shadow-[0_0_12px_2px_rgba(94,234,212,0.4)]" />
                      )}
                      {faceState === 'matched' && (
                        <div className="absolute inset-0 flex items-center justify-center bg-emerald-950/40">
                          <CheckCircle2 className="h-16 w-16 text-emerald-300" />
                        </div>
                      )}
                    </div>
                  </div>
                  <h2 className="text-2xl font-bold text-white">
                    {faceState === 'matched'
                      ? 'Xin chào, chủ máy!'
                      : faceState === 'scanning'
                        ? 'Đang nhận diện khuôn mặt'
                        : faceState === 'loading'
                          ? 'Đang chuẩn bị camera'
                          : faceState === 'error'
                            ? 'Không thể nhận diện khuôn mặt'
                            : 'Nhập mật khẩu để mở khóa'}
                  </h2>
                  <p className="mt-2 max-w-[320px] text-center text-sm leading-relaxed text-slate-300/75">
                    {faceState === 'matched' ? 'Đã xác thực thành công, đang mở khóa màn hình…' : faceMessage}
                  </p>
                  {canFace && info.faceEnabled && !facePaused && faceState !== 'matched' && canUsePassword && (
                    <button
                      type="button"
                      onClick={() => {
                        setFacePaused(true)
                        focusPassword()
                      }}
                      className="mt-5 inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/[0.06] px-4 py-2 text-xs font-semibold text-teal-100 transition hover:bg-white/10"
                    >
                      <KeyRound className="h-3.5 w-3.5" /> Dùng mật khẩu
                    </button>
                  )}
                  {canFace && info.faceEnabled && facePaused && canUsePassword && (
                    <button
                      type="button"
                      onClick={() => {
                        setFacePaused(false)
                      }}
                      className="mt-5 inline-flex items-center gap-2 rounded-xl border border-teal-300/25 bg-teal-300/10 px-4 py-2 text-xs font-semibold text-teal-100 transition hover:bg-teal-300/15"
                    >
                      <Camera className="h-3.5 w-3.5" /> Bật nhận diện khuôn mặt
                    </button>
                  )}
                </>
              ) : (
                <>
                  <div className="mb-7 flex h-36 w-36 items-center justify-center rounded-[36px] border border-white/10 bg-white/[0.05] shadow-2xl">
                    <ShieldCheck className="h-16 w-16 text-teal-300" strokeWidth={1.6} />
                  </div>
                  <h2 className="text-2xl font-bold text-white">Màn hình đang được bảo vệ</h2>
                  <p className="mt-2 max-w-[300px] text-center text-sm leading-relaxed text-slate-300/75">
                    {info.primary
                      ? info.appPasswordAvailable
                        ? 'Face Lock đang tắt hoặc chưa đăng ký khuôn mặt. Hãy xác thực bằng mật khẩu ứng dụng để tiếp tục.'
                        : 'Không còn phương thức xác thực nào khả dụng. Hãy dùng nút "Thoát khẩn cấp" bên dưới để thoát ứng dụng.'
                      : 'Đây là màn hình phụ. Nhập mật khẩu ứng dụng để mở khóa tất cả màn hình.'}
                  </p>
                </>
              )}
            </section>
            <section className="flex flex-col justify-center px-10 py-9">
              <div className="mb-4 flex items-center justify-between">
                <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-[0.14em] ${isExit ? 'bg-rose-400/15 text-rose-200' : 'bg-teal-300/12 text-teal-200'}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${isExit ? 'bg-rose-300' : 'bg-teal-300'}`} />
                  {isExit ? 'Xác nhận thoát ứng dụng' : 'Màn hình đang được khóa'}
                </span>
                <span className="text-[11px] font-medium text-slate-400/80">
                  {info.lockReason === 'idle' ? 'Tự động khóa do không hoạt động' : 'Khóa theo yêu cầu'}
                </span>
              </div>
              <h1 className="text-[30px] font-extrabold leading-tight tracking-tight text-white">
                {isExit ? 'Thoát Privacy Guard?' : 'Chào mừng trở lại'}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-300/75">
                {isExit
                  ? 'Nhập mật khẩu để xác nhận thoát hoàn toàn. Sau khi thoát, máy sẽ không còn được tự động khóa cho đến khi bạn mở lại ứng dụng.'
                  : info.appPasswordAvailable
                    ? 'Xác thực để tiếp tục làm việc. Bạn có thể dùng khuôn mặt hoặc mật khẩu ứng dụng bên dưới.'
                    : 'Nhập mật khẩu ứng dụng để mở khóa. Nếu chưa đặt mật khẩu, hãy dùng nút “Thoát khẩn cấp” bên dưới.'}
              </p>
              <form onSubmit={(event) => void submit(event)} className="mt-7 space-y-4">
                <div>
                  <label htmlFor="lock-password" className="mb-2 block text-xs font-semibold tracking-wide text-slate-300/80">
                    Mật khẩu ứng dụng Privacy Guard
                  </label>
                  <div className="relative">
                    <KeyRound className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-teal-200/60" />
                    <input
                      id="lock-password"
                      ref={inputRef}
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(event) => setPassword(event.target.value)}
                      placeholder={info.appPasswordAvailable ? 'Nhập mật khẩu ứng dụng' : 'Chưa đặt mật khẩu ứng dụng'}
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={256}
                      disabled={submitting}
                      className="h-[52px] w-full rounded-2xl border border-white/12 bg-black/25 pl-11 pr-12 text-[15px] font-medium text-white outline-none transition placeholder:text-slate-500 focus:border-teal-300/60 focus:bg-black/35 focus:ring-4 focus:ring-teal-300/10"
                    />
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => setShowPassword((value) => !value)}
                      aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                      className="absolute right-3 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-xl text-slate-400 transition hover:bg-white/5 hover:text-white"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className={`flex h-[52px] w-full items-center justify-center gap-2.5 rounded-2xl text-[15px] font-bold transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 ${isExit ? 'bg-rose-400 text-[#2a0808] hover:bg-rose-300' : 'bg-teal-300 text-[#052322] shadow-[0_14px_36px_-14px_rgba(45,212,191,0.75)] hover:bg-teal-200'}`}
                >
                  {submitting ? (
                    <LoaderCircle className="h-5 w-5 animate-spin" />
                  ) : isExit ? (
                    <LogOut className="h-4.5 w-4.5" />
                  ) : (
                    <LockKeyhole className="h-4.5 w-4.5" />
                  )}
                  {submitting ? 'Đang xác thực…' : isExit ? 'Xác nhận thoát Privacy Guard' : 'Mở khóa'}
                </button>
                {!isExit && !canUsePassword && (
                  <p className="flex items-start gap-2 text-xs leading-relaxed text-amber-200/90">
                    <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
                    Chưa có mật khẩu ứng dụng và không bật Face Lock. Dùng nút “Thoát khẩn cấp” bên dưới để thoát ứng dụng rồi đặt mật khẩu mới.
                  </p>
                )}
                {error && (
                  <div role="alert" className="flex items-start gap-2.5 rounded-2xl border border-rose-400/25 bg-rose-400/10 px-4 py-3 text-[13px] font-medium text-rose-100">
                    <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
                    <div>
                      <p>{error}</p>
                      {attempts > 0 && <p className="mt-1 text-xs font-normal text-rose-200/70">Số lần nhập sai liên tiếp: {attempts}</p>}
                    </div>
                  </div>
                )}
                {notice && (
                  <div role="status" className="flex items-start gap-2.5 rounded-2xl border border-amber-300/25 bg-amber-300/10 px-4 py-3 text-[13px] font-medium text-amber-100">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                    <p>{notice}</p>
                  </div>
                )}
                {remaining !== null && !notice && (
                  <p className="flex items-center gap-2 text-xs text-slate-400/80">
                    <ShieldAlert className="h-3.5 w-3.5 text-slate-400/70" />
                    Còn {remaining} lần nhập sai trước khi cơ chế đóng ứng dụng nhạy cảm trong whitelist được kích hoạt.
                  </p>
                )}
              </form>
              <div className="mt-5 flex items-center justify-between gap-3 border-t border-white/10 pt-4">
                {isExit ? (
                  <button type="button" onClick={cancelExit} className="inline-flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-slate-300 transition hover:bg-white/5 hover:text-white">
                    <ArrowLeft className="h-3.5 w-3.5" /> Quay lại màn hình khóa
                  </button>
                ) : (
                  <button type="button" onClick={beginExit} className="inline-flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold text-slate-400 transition hover:bg-rose-400/10 hover:text-rose-200">
                    <LogOut className="h-3.5 w-3.5" /> Thoát Privacy Guard
                  </button>
                )}
                <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400/70">
                  <LockKeyhole className="h-3 w-3" /> {info.accountName} · {info.machineName}
                </span>
              </div>
            </section>
          </div>
        </main>
        <footer className="flex items-center justify-between text-[11px] text-slate-400/70">
          <span className="inline-flex items-center gap-1.5">
            <LockKeyhole className="h-3.5 w-3.5 text-teal-300/70" />
            Dữ liệu khuôn mặt và mật khẩu được mã hoá cục bộ, không gửi lên máy chủ.
          </span>
          <button
            type="button"
            onClick={() => void emergencyExit()}
            className={`${info.emergencyExitWithoutAuth ? 'inline-flex' : 'hidden'} items-center gap-1.5 rounded-lg border border-amber-300/30 px-3 py-1.5 font-semibold text-amber-200 hover:bg-amber-300/10`}
          >
            <LogOut className="h-3.5 w-3.5" /> Thoát khẩn cấp
          </button>
        </footer>
      </div>
    </div>
  )
}
