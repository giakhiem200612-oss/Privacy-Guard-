import { useEffect, useState, type FormEvent } from 'react'
import {
  Activity,
  Camera,
  CheckCircle2,
  ChevronRight,
  Clock,
  LockKeyhole,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Rocket,
  ScanFace,
  ShieldAlert,
  ShieldCheck,
  Timer
} from 'lucide-react'
import { SETTING_LIMITS } from '../../../../shared/settings'
import type { DashboardTab } from '../../../../shared/types'
import type { TabProps } from '../types'
import { Card, Notice, SectionHeader, Toggle, formatDateTime, formatIdle } from '../ui'

const api = () => window.privacyGuard

const IDLE_PRESETS = [30, 60, 120, 180, 300, 600, 900, 1800] as const

type BusyKey = 'idle' | 'auto-lock' | 'custom-idle' | 'pause' | 'autostart' | 'scan' | null

const SUMMARY_TONES = {
  on: 'border-emerald-100 bg-emerald-50 text-emerald-700',
  off: 'border-slate-200 bg-slate-100 text-slate-500',
  paused: 'border-amber-100 bg-amber-50 text-amber-700'
} as const

export function GeneralTab({ state, run, toast, navigate }: TabProps): React.JSX.Element {
  const { settings, status, face } = state
  const paused = settings.paused
  const autoLockEnabled = settings.autoLockEnabled
  const idleSeconds = settings.idleSeconds
  const faceActive = settings.face.enabled && face.enrolled
  const watchersEnabled = settings.security.processScanEnabled || settings.security.cameraMicWatchEnabled

  const [busy, setBusy] = useState<BusyKey>(null)
  const [idleInput, setIdleInput] = useState(() => String(settings.idleSeconds))

  useEffect(() => {
    setIdleInput(String(idleSeconds))
  }, [idleSeconds])

  const handleTogglePause = async (next?: boolean): Promise<void> => {
    const value = typeof next === 'boolean' ? next : !paused
    setBusy('pause')
    try {
      await run(
        () => api().updateSettings({ paused: value }),
        value ? 'Đã tạm dừng bảo vệ.' : 'Đã bật lại bảo vệ.'
      )
    } finally {
      setBusy(null)
    }
  }

  const handleAutoLock = async (enabled: boolean): Promise<void> => {
    setBusy('auto-lock')
    try {
      await run(
        () => api().updateSettings({ autoLockEnabled: enabled }),
        enabled ? 'Đã bật tự động khóa.' : 'Đã tắt tự động khóa.'
      )
    } finally {
      setBusy(null)
    }
  }

  const setIdle = async (seconds: number): Promise<void> => {
    if (seconds === idleSeconds) return
    setBusy('idle')
    try {
      await run(
        () => api().updateSettings({ idleSeconds: seconds }),
        `Đã đặt thời gian chờ ${formatIdle(seconds)}.`
      )
    } finally {
      setBusy(null)
    }
  }

  const applyCustomIdle = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    const { min, max } = SETTING_LIMITS.idleSeconds
    const parsed = Number(idleInput)
    if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
      toast('warning', `Thời gian chờ phải nằm trong khoảng ${min}–${max} giây.`)
      return
    }
    const value = Math.round(parsed)
    if (value === idleSeconds) {
      toast('info', 'Thời gian chờ không thay đổi.')
      return
    }
    setBusy('custom-idle')
    try {
      await run(
        () => api().updateSettings({ idleSeconds: value }),
        `Đã đặt thời gian chờ ${formatIdle(value)}.`
      )
    } finally {
      setBusy(null)
    }
  }

  const handleAutoStart = async (enabled: boolean): Promise<void> => {
    setBusy('autostart')
    try {
      const result = await run(() => api().setAutoStart(enabled))
      if (!result) return
      if (result.autoStartEnabled === enabled) {
        toast('success', enabled ? 'Đã bật khởi động cùng Windows.' : 'Đã tắt khởi động cùng Windows.')
      } else {
        toast(
          'warning',
          enabled
            ? 'Windows chưa ghi nhận mục khởi động cùng hệ thống. Hãy kiểm tra Settings > Apps > Startup.'
            : 'Không tắt được khởi động cùng Windows. Hãy kiểm tra Settings > Apps > Startup.'
        )
      }
    } finally {
      setBusy(null)
    }
  }

  const handleScanNow = async (): Promise<void> => {
    if (busy === 'scan' || !watchersEnabled) return
    setBusy('scan')
    try {
      await run(() => api().scanNow(), 'Đã hoàn tất quét tiến trình và camera/mic.')
    } finally {
      setBusy(null)
    }
  }

  const handleLockNow = async (): Promise<void> => {
    await run(() => api().lockNow())
  }

  const protectionItems: Array<{
    key: string
    icon: typeof ShieldCheck
    title: string
    status: string
    tone: keyof typeof SUMMARY_TONES
    detail: string
    target: DashboardTab
  }> = [
    {
      key: 'auto-lock',
      icon: LockKeyhole,
      title: 'Tự động khóa',
      status: paused ? 'Tạm dừng' : autoLockEnabled ? 'Đang bảo vệ' : 'Đang tắt',
      tone: paused ? 'paused' : autoLockEnabled ? 'on' : 'off',
      detail: autoLockEnabled
        ? `Tự khóa sau ${formatIdle(idleSeconds)} không hoạt động${faceActive ? ' — có kiểm tra khuôn mặt trước khi khóa' : ''}.`
        : 'Màn hình không tự khóa khi bạn rời máy.',
      target: 'general'
    },
    {
      key: 'face',
      icon: ScanFace,
      title: 'Face Lock',
      status: paused && faceActive ? 'Tạm dừng' : faceActive ? 'Đang bảo vệ' : 'Đang tắt',
      tone: paused && faceActive ? 'paused' : faceActive ? 'on' : 'off',
      detail: face.enrolled
        ? `${face.sampleCount} mẫu khuôn mặt cục bộ • ngưỡng ${settings.face.threshold.toFixed(2)}.`
        : 'Chưa đăng ký khuôn mặt.',
      target: 'face'
    },
    {
      key: 'process',
      icon: ShieldAlert,
      title: 'Quét tiến trình',
      status: paused && settings.security.processScanEnabled ? 'Tạm dừng' : settings.security.processScanEnabled ? 'Đang bảo vệ' : 'Đang tắt',
      tone: paused && settings.security.processScanEnabled ? 'paused' : settings.security.processScanEnabled ? 'on' : 'off',
      detail: `Chu kỳ ${settings.security.processScanIntervalSeconds} giây • lần cuối: ${formatDateTime(status.lastProcessScanAt)}${status.processScanRunning ? ' • đang quét' : ''}.`,
      target: 'security'
    },
    {
      key: 'camera-mic',
      icon: Camera,
      title: 'Camera & Mic',
      status: paused && settings.security.cameraMicWatchEnabled ? 'Tạm dừng' : settings.security.cameraMicWatchEnabled ? 'Đang bảo vệ' : 'Đang tắt',
      tone: paused && settings.security.cameraMicWatchEnabled ? 'paused' : settings.security.cameraMicWatchEnabled ? 'on' : 'off',
      detail: `Chu kỳ ${settings.security.cameraMicIntervalSeconds} giây • lần cuối: ${formatDateTime(status.lastCameraMicScanAt)}${status.cameraMicScanRunning ? ' • đang quét' : ''}.`,
      target: 'privacy'
    }
  ]

  return (
    <div className="space-y-6">
      {/* Trạng thái tổng quan + hành động nhanh */}
      <Card className="relative overflow-hidden">
        <div className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full bg-mint-soft/80 blur-2xl" />
        <div className="pointer-events-none absolute -bottom-24 left-1/3 h-48 w-48 rounded-full bg-teal-50 blur-2xl" />
        <div className="relative flex flex-col gap-6 p-6 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex items-start gap-4">
            <div
              className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl ${
                paused
                  ? 'bg-amber-100 text-amber-600'
                  : 'bg-teal text-white shadow-[0_16px_34px_-16px_rgba(15,118,110,0.9)]'
              }`}
            >
              {paused ? <PauseCircle className="h-7 w-7" /> : <ShieldCheck className="h-7 w-7" />}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[22px] font-extrabold leading-tight tracking-tight text-ink">
                  {paused ? 'Bảo vệ đang tạm dừng' : 'Privacy Guard đang bảo vệ bạn'}
                </h2>
                <span className={`chip ${paused ? 'bg-amber-100 text-amber-700' : 'bg-mint-soft text-teal'}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${paused ? 'bg-amber-500' : 'bg-teal'}`} />
                  {paused ? 'Tạm dừng' : 'Đang hoạt động'}
                </span>
              </div>
              <p className="muted mt-1.5 max-w-[580px]">
                {paused
                  ? 'Tự động khóa và các trình theo dõi đang tạm nghỉ. Bật lại để tiếp tục bảo vệ máy.'
                  : autoLockEnabled
                    ? `Màn hình sẽ tự khóa sau ${formatIdle(idleSeconds)} không hoạt động. ${
                        faceActive
                          ? 'Face Lock sẽ kiểm tra khuôn mặt trước khi khóa.'
                          : 'Face Lock chưa được bật.'
                      }`
                    : 'Tự động khóa đang tắt. Bạn vẫn có thể khóa thủ công hoặc bật lại bên dưới.'}
              </p>
              {state.activeAlerts.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const privacy = state.activeAlerts.filter(
                      (item) => item.source === 'camera' || item.source === 'microphone'
                    ).length
                    navigate(privacy === state.activeAlerts.length ? 'privacy' : 'security')
                  }}
                  className="mt-2.5 inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-[11.5px] font-bold text-rose-700 transition hover:bg-rose-100"
                >
                  <ShieldAlert className="h-3.5 w-3.5" />
                  {state.activeAlerts.length} cảnh báo đang chờ xử lý — xem ngay
                </button>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 xl:shrink-0">
            <button
              type="button"
              onClick={() => void handleTogglePause()}
              disabled={busy === 'pause'}
              className={paused ? 'btn-teal' : 'btn-soft'}
            >
              {paused ? <PlayCircle className="h-4 w-4" /> : <PauseCircle className="h-4 w-4" />}
              {paused ? 'Bật lại bảo vệ' : 'Tạm dừng'}
            </button>
            <button type="button" onClick={() => void handleLockNow()} className="btn-primary">
              <LockKeyhole className="h-4 w-4" /> Khóa ngay
            </button>
            <button
              type="button"
              onClick={() => void handleScanNow()}
              disabled={busy === 'scan' || !watchersEnabled}
              title={watchersEnabled ? 'Quét tiến trình và camera/mic ngay' : 'Bật ít nhất một trình theo dõi để quét'}
              className="btn-teal"
            >
              <RefreshCw className={`h-4 w-4 ${busy === 'scan' ? 'animate-spin' : ''}`} />
              {busy === 'scan' ? 'Đang quét…' : 'Quét ngay'}
            </button>
          </div>
        </div>
      </Card>

      {!state.vaultAvailable && (
        <Notice tone="danger">
          Không truy cập được dịch vụ mã hoá an toàn của Windows. Mật khẩu ứng dụng, khuôn mặt và API key tạm thời
          không khả dụng; ứng dụng tạm ngưng khóa màn hình cho tới khi dịch vụ này hoạt động trở lại.
        </Notice>
      )}

      {!state.hasAppPassword && (
        <Notice tone="warning">
          Chưa đặt mật khẩu ứng dụng: tự động khóa và “Khóa ngay” đang tạm ngưng. Hãy đặt mật khẩu tại tab Face Lock → Mật khẩu ứng dụng.
        </Notice>
      )}

      {state.status.locked && (
        <Notice tone="info">
          Màn hình đang được khóa bởi Privacy Guard — tiến trình canh gác ({state.guardianActive ? 'đang chạy' : 'chưa chạy'}) sẽ khóa phiên Windows và mở lại màn hình khóa nếu ứng dụng bị tắt ngang.
        </Notice>
      )}

      {/* Tự động khóa */}
      <Card className="p-6">
        <SectionHeader
          icon={<Timer className="h-4.5 w-4.5" />}
          title="Tự động khóa khi không hoạt động"
          description="Khi bạn rời máy đủ lâu, Privacy Guard sẽ khóa màn hình. Nếu Face Lock đang bật, ứng dụng kiểm tra khuôn mặt trên máy trước khi quyết định khóa."
          right={
            <Toggle
              checked={autoLockEnabled}
              onChange={(value) => void handleAutoLock(value)}
              disabled={busy === 'auto-lock'}
              label="Bật tự động khóa khi không hoạt động"
            />
          }
        />
        <div className="mt-5 rounded-2xl border border-line bg-[#f8fbf9] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[13px] font-bold text-ink">Thời gian chờ không hoạt động</p>
            <span className="chip bg-mint-soft text-teal">
              <Clock className="h-3 w-3" /> Hiện tại: {formatIdle(idleSeconds)}
            </span>
          </div>
          <div className="mt-3.5 flex flex-wrap gap-2">
            {IDLE_PRESETS.map((preset) => {
              const active = idleSeconds === preset
              return (
                <button
                  key={preset}
                  type="button"
                  disabled={!autoLockEnabled || active || busy === 'idle'}
                  onClick={() => void setIdle(preset)}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'border-teal bg-teal text-white shadow-[0_10px_20px_-12px_rgba(15,118,110,0.9)]'
                      : 'border-line bg-white text-slate-600 hover:border-teal/40 hover:text-ink'
                  } disabled:cursor-not-allowed disabled:opacity-50`}
                >
                  {formatIdle(preset)}
                </button>
              )
            })}
          </div>
          <form onSubmit={(event) => void applyCustomIdle(event)} className="mt-4 flex flex-wrap items-end gap-2.5">
            <div className="min-w-[160px] flex-1">
              <label htmlFor="general-idle-custom" className="label">
                Tuỳ chỉnh (giây)
              </label>
              <input
                id="general-idle-custom"
                name="idleSeconds"
                type="number"
                min={SETTING_LIMITS.idleSeconds.min}
                max={SETTING_LIMITS.idleSeconds.max}
                step={1}
                value={idleInput}
                onChange={(event) => setIdleInput(event.target.value)}
                disabled={!autoLockEnabled || busy === 'custom-idle'}
                className="input"
                placeholder="180"
              />
            </div>
            <button
              type="submit"
              disabled={!autoLockEnabled || busy === 'custom-idle' || !idleInput.trim()}
              className="btn-soft"
            >
              {busy === 'custom-idle' ? 'Đang lưu…' : 'Áp dụng'}
            </button>
          </form>
          <p className="mt-2 text-[11px] font-medium text-slate-400">
            Cho phép từ {SETTING_LIMITS.idleSeconds.min} giây đến {SETTING_LIMITS.idleSeconds.max} giây (
            {Math.round(SETTING_LIMITS.idleSeconds.max / 60)} phút).
          </p>
          {!autoLockEnabled && (
            <p className="mt-2 text-xs font-medium text-amber-600">
              Tự động khóa đang tắt — bật công tắc phía trên để sử dụng thời gian chờ.
            </p>
          )}
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Tạm dừng bảo vệ */}
        <Card className="flex flex-col gap-4 p-6">
          <SectionHeader
            icon={<PauseCircle className="h-4.5 w-4.5" />}
            title="Tạm dừng bảo vệ"
            description="Tạm ngưng tự động khóa và toàn bộ trình theo dõi mà không cần thoát ứng dụng."
            right={
              <Toggle
                checked={paused}
                onChange={(value) => void handleTogglePause(value)}
                disabled={busy === 'pause'}
                label="Tạm dừng bảo vệ"
              />
            }
          />
          {paused ? (
            <Notice tone="warning">
              Bảo vệ đang tạm dừng. Màn hình sẽ không tự khóa và không có cảnh báo nào được tạo cho tới khi bạn bật
              lại.
            </Notice>
          ) : (
            <p className="muted flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal" />
              Tất cả các lớp bảo vệ đang hoạt động bình thường. Chỉ tạm dừng khi bạn thực sự cần thiết lập hệ thống.
            </p>
          )}
        </Card>

        {/* Khởi động cùng Windows */}
        <Card className="flex flex-col gap-4 p-6">
          <SectionHeader
            icon={<Rocket className="h-4.5 w-4.5" />}
            title="Khởi động cùng Windows"
            description="Tự khởi động Privacy Guard cùng hệ thống để luôn có lớp bảo vệ ngay từ khi đăng nhập."
            right={
              <Toggle
                checked={state.autoStartEnabled}
                onChange={(value) => void handleAutoStart(value)}
                disabled={busy === 'autostart' || state.platform !== 'win32'}
                label="Khởi động cùng Windows"
              />
            }
          />
          {state.platform !== 'win32' ? (
            <Notice tone="warning">Khởi động cùng hệ thống chỉ khả dụng trên Windows.</Notice>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className={`chip ${state.autoStartEnabled ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>
                <span className={`h-1.5 w-1.5 rounded-full ${state.autoStartEnabled ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                {state.autoStartEnabled ? 'Đang bật' : 'Đang tắt'}
              </span>
              <span className="text-[11.5px] font-medium text-slate-400">
                Hiển thị công khai trong Settings &gt; Apps &gt; Startup của Windows.
              </span>
            </div>
          )}
        </Card>
      </div>

      {/* Tóm tắt các lớp bảo vệ */}
      <Card className="p-6">
        <SectionHeader
          icon={<Activity className="h-4.5 w-4.5" />}
          title="Các lớp bảo vệ"
          description="Trạng thái nhanh của từng thành phần. Chọn một mục để mở cài đặt chi tiết."
          right={
            paused ? (
              <span className="chip bg-amber-100 text-amber-700">
                <PauseCircle className="h-3 w-3" /> Đang tạm dừng
              </span>
            ) : (
              <span className="chip bg-emerald-50 text-emerald-700">
                <CheckCircle2 className="h-3 w-3" /> Sẵn sàng
              </span>
            )
          }
        />
        <div className="mt-5 grid gap-3 md:grid-cols-2">
          {protectionItems.map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => navigate(item.target)}
                className="group flex w-full items-start gap-3 rounded-2xl border border-line bg-[#f8fbf9] p-4 text-left transition hover:border-teal/30 hover:bg-white hover:shadow-[0_16px_34px_-24px_rgba(11,29,38,0.35)]"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-teal shadow-sm ring-1 ring-line">
                  <Icon className="h-4.5 w-4.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-[13.5px] font-bold text-ink">{item.title}</span>
                    <span className={`chip border ${SUMMARY_TONES[item.tone]}`}>{item.status}</span>
                  </span>
                  <span className="mt-1 block text-xs leading-relaxed text-slate-500">{item.detail}</span>
                </span>
                <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-teal" />
              </button>
            )
          })}
        </div>
      </Card>
    </div>
  )
}
