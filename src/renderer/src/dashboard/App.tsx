import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Info,
  LayoutDashboard,
  ListChecks,
  LoaderCircle,
  LockKeyhole,
  Minus,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  ScanFace,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Trash2,
  Unlock,
  X,
  XCircle
} from 'lucide-react'
import type {
  ActivityEntry,
  ActivityLevel,
  ActivityType,
  AppStateSnapshot,
  DashboardData,
  DashboardTab
} from '../../../shared/types'
import type { TabProps, ToastTone } from './types'
import { Card, SectionHeader, formatDateTime, formatIdle } from './ui'
import { GeneralTab } from './tabs/GeneralTab'
import { FaceTab } from './tabs/FaceTab'
import { SecurityTab } from './tabs/SecurityTab'
import { PrivacyTab } from './tabs/PrivacyTab'
import { WhitelistTab } from './tabs/WhitelistTab'
import { AboutTab } from './tabs/AboutTab'

const api = () => window.privacyGuard
const VALID_TABS: DashboardTab[] = ['general', 'face', 'security', 'privacy', 'whitelist', 'about']

const NAV: Array<{ id: DashboardTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'general', label: 'Chung', icon: LayoutDashboard },
  { id: 'face', label: 'Face Lock', icon: ScanFace },
  { id: 'security', label: 'Quét bảo mật', icon: ShieldAlert },
  { id: 'privacy', label: 'Camera & Mic', icon: Camera },
  { id: 'whitelist', label: 'Whitelist', icon: ListChecks },
  { id: 'about', label: 'Giới thiệu', icon: Info }
]

const TAB_META: Record<DashboardTab, { title: string; subtitle: string }> = {
  general: {
    title: 'Tổng quan',
    subtitle: 'Tự động khóa, khởi động cùng Windows, trạng thái bảo vệ và nhật ký hoạt động.'
  },
  face: {
    title: 'Face Lock',
    subtitle: 'Đăng ký khuôn mặt cục bộ, ngưỡng nhận diện và mật khẩu ứng dụng dự phòng.'
  },
  security: {
    title: 'Quét bảo mật',
    subtitle: 'Theo dõi tiến trình đáng ngờ, VirusTotal tuỳ chọn và cảnh báo bảo mật.'
  },
  privacy: {
    title: 'Camera & Mic',
    subtitle: 'Cảnh báo khi ứng dụng lạ đang truy cập camera hoặc micro.'
  },
  whitelist: {
    title: 'Whitelist',
    subtitle: 'Quản lý ứng dụng tin cậy và cơ chế đóng mềm ứng dụng nhạy cảm.'
  },
  about: {
    title: 'Giới thiệu',
    subtitle: 'Phiên bản, kiến trúc, cam kết riêng tư và điều khiển ứng dụng.'
  }
}

const TOAST_STYLES: Record<ToastTone, { box: string; icon: typeof CheckCircle2; iconClass: string }> = {
  success: { box: 'border-emerald-200 text-emerald-900', icon: CheckCircle2, iconClass: 'text-emerald-500' },
  error: { box: 'border-rose-200 text-rose-900', icon: XCircle, iconClass: 'text-rose-500' },
  warning: { box: 'border-amber-200 text-amber-900', icon: AlertTriangle, iconClass: 'text-amber-500' },
  info: { box: 'border-sky-200 text-sky-900', icon: Info, iconClass: 'text-sky-500' }
}

const ACTIVITY_META: Record<ActivityType, { icon: typeof LockKeyhole; className: string }> = {
  lock: { icon: LockKeyhole, className: 'bg-sky-50 text-sky-600' },
  unlock: { icon: Unlock, className: 'bg-emerald-50 text-emerald-600' },
  face: { icon: ScanFace, className: 'bg-mint-soft text-teal' },
  security: { icon: ShieldAlert, className: 'bg-amber-50 text-amber-600' },
  privacy: { icon: Camera, className: 'bg-violet-50 text-violet-600' },
  settings: { icon: SlidersHorizontal, className: 'bg-slate-100 text-slate-600' },
  system: { icon: Info, className: 'bg-sky-50 text-sky-600' }
}

const LEVEL_DOT: Record<ActivityLevel, string> = {
  info: 'bg-sky-400',
  success: 'bg-emerald-500',
  warning: 'bg-amber-500',
  critical: 'bg-rose-500'
}

interface ToastState {
  id: number
  tone: ToastTone
  message: string
}

function readInitialTab(): DashboardTab {
  const value = new URLSearchParams(window.location.search).get('tab')
  return value && (VALID_TABS as string[]).includes(value) ? (value as DashboardTab) : 'general'
}

export function App(): React.JSX.Element {
  const [state, setState] = useState<AppStateSnapshot | null>(null)
  const [activity, setActivity] = useState<ActivityEntry[]>([])
  const [tab, setTab] = useState<DashboardTab>(readInitialTab)
  const [toast, setToast] = useState<ToastState | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [clearingActivity, setClearingActivity] = useState(false)
  const toastSeq = useRef(0)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const showToast = useCallback((tone: ToastTone, message: string): void => {
    toastSeq.current += 1
    setToast({ id: toastSeq.current, tone, message })
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 4200)
  }, [])

  const applySnapshot = useCallback((value: AppStateSnapshot): void => setState(value), [])

  const refreshActivity = useCallback(async (): Promise<void> => {
    try {
      setActivity(await api().listActivity(100))
    } catch {
      // không chặn UI
    }
  }, [])

  useEffect(() => {
    let active = true
    api()
      .getDashboardData()
      .then((data: DashboardData) => {
        if (!active) return
        setState(data.state)
        setActivity(data.activity)
      })
      .catch((error: unknown) => {
        if (active) setLoadError(error instanceof Error ? error.message : 'Không tải được dữ liệu.')
      })
    const offState = api().onStateChanged((next) => {
      if (active) setState(next)
    })
    const offActivity = api().onActivity((entry) => {
      if (!active) return
      setActivity((previous) => [entry, ...previous.filter((item) => item.id !== entry.id)].slice(0, 100))
    })
    const offNavigate = api().onNavigate((nextTab) => {
      if (active) setTab(nextTab)
    })
    return () => {
      active = false
      offState()
      offActivity()
      offNavigate()
    }
  }, [])

  useEffect(
    () => () => {
      if (toastTimer.current) clearTimeout(toastTimer.current)
    },
    []
  )

  useEffect(() => {
    if (tab === 'general') void refreshActivity()
  }, [tab, refreshActivity])

  const run = useCallback(
    async <T,>(action: () => Promise<T>, successMessage?: string): Promise<T | undefined> => {
      try {
        const result = await action()
        if (result && typeof result === 'object' && 'settings' in (result as Record<string, unknown>)) {
          const snapshot = result as unknown as AppStateSnapshot
          applySnapshot(snapshot)
        }
        if (successMessage) showToast('success', successMessage)
        return result
      } catch (error) {
        showToast('error', error instanceof Error ? error.message : 'Thao tác thất bại.')
        return undefined
      }
    },
    [applySnapshot, showToast]
  )

  const handleTogglePause = async (): Promise<void> => {
    if (!state) return
    const next = !state.settings.paused
    await run(() => api().updateSettings({ paused: next }), next ? 'Đã tạm dừng bảo vệ.' : 'Đã bật lại bảo vệ.')
  }

  const handleLockNow = (): void => {
    void api().lockNow().catch((error: unknown) => showToast('error', error instanceof Error ? error.message : 'Không thể khóa ngay.'))
    setTab('general')
  }

  const controlWindow = (action: 'minimize' | 'maximize' | 'close'): void => {
    const call = action === 'minimize' ? api().minimizeWindow() : action === 'maximize' ? api().toggleMaximizeWindow() : api().hideDashboard()
    void call.catch(() => undefined)
  }

  const handleClearActivity = async (): Promise<void> => {
    if (clearingActivity) return
    setClearingActivity(true)
    try {
      const result = await run(() => api().clearActivity(), 'Đã xoá nhật ký hoạt động.')
      if (result) setActivity([])
      await refreshActivity()
    } finally {
      setClearingActivity(false)
    }
  }

  const alertCounts = useMemo(() => {
    const alerts = state?.activeAlerts ?? []
    const privacy = alerts.filter((item) => item.source === 'camera' || item.source === 'microphone').length
    return { total: alerts.length, privacy, security: alerts.length - privacy }
  }, [state])

  if (!state) {
    return (
      <div className="relative flex h-screen w-screen items-center justify-center overflow-hidden bg-mist">
        <div className="drag absolute inset-x-0 top-0 h-11" />
        <button
          type="button"
          onClick={() => controlWindow('close')}
          aria-label="Ẩn xuống khay hệ thống"
          title="Ẩn xuống khay hệ thống"
          className="no-drag absolute right-3 top-2.5 flex h-8 w-9 items-center justify-center rounded-lg text-slate-500 transition hover:bg-white hover:text-ink"
        >
          <X className="h-4 w-4" />
        </button>
        <div className="card flex max-w-md flex-col items-center gap-4 px-8 py-9 text-center">
          {loadError ? (
            <AlertTriangle className="h-10 w-10 text-amber-500" />
          ) : (
            <LoaderCircle className="h-10 w-10 animate-spin text-teal" />
          )}
          <div>
            <h1 className="text-lg font-extrabold tracking-tight text-ink">
              {loadError ? 'Không tải được bảng điều khiển' : 'Đang tải Privacy Guard…'}
            </h1>
            <p className="muted mt-1.5">{loadError ?? 'Đang kết nối tới tiến trình bảo vệ cục bộ.'}</p>
          </div>
          {loadError && (
            <button type="button" onClick={() => window.location.reload()} className="btn-teal">
              <RefreshCw className="h-4 w-4" /> Thử lại
            </button>
          )}
        </div>
      </div>
    )
  }

  const paused = state.settings.paused
  const locked = state.status.locked
  const statusLabel = locked ? 'Đang khóa màn hình' : paused ? 'Đã tạm dừng' : 'Đang bảo vệ'
  const statusDetail = locked
    ? 'Màn hình đang được khóa bởi Privacy Guard.'
    : paused
      ? 'Tự khóa và các trình theo dõi đang tạm nghỉ.'
      : state.settings.autoLockEnabled
        ? `Tự khóa sau ${formatIdle(state.settings.idleSeconds)} không hoạt động.`
        : 'Tự động khóa đang tắt.'

  const tabProps: TabProps = { state, run, toast: showToast, navigate: setTab }

  const activityCard = (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-6 py-5">
        <SectionHeader
          icon={<ScrollText className="h-4.5 w-4.5" />}
          title="Nhật ký hoạt động"
          description="Các sự kiện khóa/mở khóa, bảo mật, quyền riêng tư và thay đổi cài đặt được lưu cục bộ (tối đa 500 mục gần nhất)."
        />
        <button
          type="button"
          onClick={() => void handleClearActivity()}
          disabled={clearingActivity || activity.length === 0}
          className="btn-soft px-3.5 py-2 text-xs"
        >
          <Trash2 className="h-3.5 w-3.5" /> {clearingActivity ? 'Đang xoá…' : 'Xoá nhật ký'}
        </button>
      </div>
      {activity.length === 0 ? (
        <div className="flex flex-col items-center gap-1.5 px-6 py-10 text-center">
          <ScrollText className="mb-1 h-7 w-7 text-slate-300" />
          <p className="text-sm font-semibold text-slate-500">Chưa có hoạt động nào được ghi lại</p>
          <p className="muted max-w-[480px]">
            Các sự kiện như khóa màn hình, đăng ký khuôn mặt hay thêm whitelist sẽ xuất hiện tại đây.
          </p>
        </div>
      ) : (
        <ul className="max-h-[430px] divide-y divide-line/80 overflow-y-auto">
          {activity.map((entry) => {
            const meta = ACTIVITY_META[entry.type] ?? ACTIVITY_META.system
            const Icon = meta.icon
            return (
              <li key={entry.id} className="flex items-start gap-3.5 px-6 py-3.5">
                <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${meta.className}`}>
                  <Icon className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <p className="text-[13px] font-bold text-ink">{entry.title}</p>
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${LEVEL_DOT[entry.level] ?? 'bg-sky-400'}`}
                      title={`Mức độ: ${entry.level}`}
                    />
                  </div>
                  <p className="mt-0.5 break-words text-xs leading-relaxed text-slate-500">{entry.detail}</p>
                </div>
                <time
                  className="shrink-0 whitespace-nowrap pt-0.5 font-mono text-[11px] text-slate-400"
                  dateTime={entry.timestamp}
                >
                  {formatDateTime(entry.timestamp)}
                </time>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )

  const renderActiveTab = (): React.JSX.Element => {
    switch (tab) {
      case 'general':
        return (
          <div key="general" className="animate-fade-up space-y-6">
            <GeneralTab {...tabProps} />
            {activityCard}
          </div>
        )
      case 'face':
        return (
          <div key="face" className="animate-fade-up">
            <FaceTab {...tabProps} />
          </div>
        )
      case 'security':
        return (
          <div key="security" className="animate-fade-up">
            <SecurityTab {...tabProps} />
          </div>
        )
      case 'privacy':
        return (
          <div key="privacy" className="animate-fade-up">
            <PrivacyTab {...tabProps} />
          </div>
        )
      case 'whitelist':
        return (
          <div key="whitelist" className="animate-fade-up">
            <WhitelistTab {...tabProps} />
          </div>
        )
      case 'about':
        return (
          <div key="about" className="animate-fade-up">
            <AboutTab {...tabProps} />
          </div>
        )
      default:
        return (
          <div key="general" className="animate-fade-up space-y-6">
            <GeneralTab {...tabProps} />
            {activityCard}
          </div>
        )
    }
  }

  const openAlertsTab = (): void => {
    setTab(alertCounts.privacy > 0 && alertCounts.security === 0 ? 'privacy' : 'security')
  }

  const toastConfig = toast ? TOAST_STYLES[toast.tone] : null
  const ToastIcon = toastConfig?.icon ?? Info

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-mist font-sans text-ink">
      {/* Sidebar */}
      <aside className="relative flex w-[268px] shrink-0 flex-col overflow-hidden bg-[linear-gradient(180deg,#073436_0%,#052729_52%,#03191b_100%)] text-teal-50">
        <div className="pointer-events-none absolute -left-24 top-44 h-64 w-64 rounded-full bg-teal-400/10 blur-3xl" />
        <div className="pointer-events-none absolute -right-20 bottom-12 h-56 w-56 rounded-full bg-emerald-300/10 blur-3xl" />

        <div className="drag relative flex items-center gap-3 px-5 pb-4 pt-6">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#7ef0dd] to-[#14b8a6] text-[#04211f] shadow-[0_12px_30px_-12px_rgba(45,212,191,0.75)]">
            <ShieldCheck className="h-6 w-6" strokeWidth={2.3} />
          </div>
          <div className="min-w-0">
            <p className="text-[16px] font-extrabold leading-tight tracking-tight text-white">Privacy Guard</p>
            <p className="mt-0.5 truncate text-[9.5px] font-bold uppercase tracking-[0.2em] text-teal-200/60">
              Bảo vệ riêng tư cục bộ
            </p>
          </div>
        </div>

        <div className="no-drag relative mx-4 mt-2 rounded-2xl border border-white/10 bg-white/[0.055] p-4">
          <div className="flex items-start gap-2.5">
            <span
              className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                locked ? 'bg-sky-400' : paused ? 'bg-amber-300' : 'bg-mint shadow-[0_0_0_4px_rgba(45,212,191,0.16)]'
              }`}
            />
            <div className="min-w-0">
              <p className="text-[13px] font-bold text-white">{statusLabel}</p>
              <p className="mt-0.5 text-[11.5px] leading-relaxed text-teal-100/65">{statusDetail}</p>
            </div>
          </div>
          <div className="mt-3.5 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => void handleTogglePause()}
              className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2 py-2 text-[11.5px] font-bold transition active:scale-[0.98] ${
                paused
                  ? 'bg-mint text-[#04211f] hover:bg-[#7ef0dd]'
                  : 'border border-white/10 bg-white/[0.07] text-white hover:bg-white/[0.13]'
              }`}
            >
              {paused ? <PlayCircle className="h-3.5 w-3.5 shrink-0" /> : <PauseCircle className="h-3.5 w-3.5 shrink-0" />}
              {paused ? 'Tiếp tục' : 'Tạm dừng'}
            </button>
            <button
              type="button"
              onClick={handleLockNow}
              className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-white px-2 py-2 text-[11.5px] font-bold text-[#073436] transition hover:bg-teal-50 active:scale-[0.98]"
            >
              <LockKeyhole className="h-3.5 w-3.5 shrink-0" /> Khóa ngay
            </button>
          </div>
        </div>

        {alertCounts.total > 0 && (
          <button
            type="button"
            onClick={openAlertsTab}
            className="no-drag relative mx-4 mt-3 flex items-center gap-2.5 rounded-xl border border-rose-300/20 bg-rose-400/10 px-3 py-2.5 text-left transition hover:bg-rose-400/15"
          >
            <ShieldAlert className="h-4 w-4 shrink-0 text-rose-300" />
            <span className="min-w-0 flex-1 text-[11.5px] font-semibold leading-snug text-rose-100">
              {alertCounts.total} cảnh báo đang chờ xử lý
            </span>
          </button>
        )}

        <nav className="no-drag relative mt-5 flex-1 space-y-1 overflow-y-auto px-3.5 pb-3" aria-label="Điều hướng bảng điều khiển">
          {NAV.map((item) => {
            const Icon = item.icon
            const active = tab === item.id
            const badge = item.id === 'security' ? alertCounts.security : item.id === 'privacy' ? alertCounts.privacy : 0
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[13px] font-semibold transition ${
                  active
                    ? 'bg-white text-[#073436] shadow-[0_14px_30px_-16px_rgba(0,0,0,0.8)]'
                    : 'text-teal-50/70 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                <span
                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition ${
                    active ? 'bg-mint-soft text-teal' : 'bg-white/[0.06] text-teal-100/70 group-hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span className="flex-1 truncate">{item.label}</span>
                {badge > 0 && (
                  <span
                    className={`inline-flex min-w-[20px] items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                      active ? 'bg-rose-500 text-white' : 'bg-rose-400/90 text-[#2a0606]'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            )
          })}
        </nav>

        <div className="no-drag relative mx-4 mb-4 rounded-2xl border border-white/10 bg-black/15 p-3.5">
          {!state.vaultAvailable ? (
            <p className="flex items-start gap-2 text-[11.5px] font-medium leading-relaxed text-amber-200">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Kho mã hoá tạm không khả dụng. Mật khẩu ứng dụng và khuôn mặt không dùng được.
            </p>
          ) : (
            <p className="flex items-start gap-2 text-[11.5px] font-medium leading-relaxed text-teal-100/65">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-mint" />
              Dữ liệu sinh trắc học, mật khẩu và API key được mã hoá ngay trên máy này.
            </p>
          )}
          <p className="mt-3 flex items-start gap-2 rounded-xl border border-mint/15 bg-mint/[0.06] px-3 py-2 text-[11px] font-medium leading-relaxed text-teal-100/70">
            <LockKeyhole className="mt-0.5 h-3.5 w-3.5 shrink-0 text-mint" />
            <span>
              {state.status.locked
                ? 'Đang khóa: tiến trình canh gác bảo vệ màn hình khóa (không thể tắt ngang khi chưa mở khóa).'
                : 'Khi đang khóa, Privacy Guard tự canh gác và khóa lại nếu bị tắt ngang. Vẫn hiển thị công khai trong Task Manager và luôn gỡ cài đặt được.'}
              {state.guardianActive && !state.status.locked ? ' (Guardian đang chạy.)' : ''}
            </span>
          </p>
        </div>
      </aside>

      {/* Main column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="drag flex h-[72px] shrink-0 items-center justify-between gap-4 border-b border-line bg-white/85 px-7 backdrop-blur">
          <div className="min-w-0">
            <h1 className="truncate text-[20px] font-extrabold leading-tight tracking-tight text-ink">
              {TAB_META[tab].title}
            </h1>
            <p className="mt-0.5 truncate text-[12px] font-medium text-slate-500">{TAB_META[tab].subtitle}</p>
          </div>
          <div className="no-drag flex shrink-0 items-center gap-2">
            {alertCounts.total > 0 && (
              <button
                type="button"
                onClick={openAlertsTab}
                title="Xem cảnh báo đang hoạt động"
                className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11.5px] font-bold text-rose-700 transition hover:bg-rose-100"
              >
                <ShieldAlert className="h-3.5 w-3.5" /> {alertCounts.total} cảnh báo
              </button>
            )}
            {paused && (
              <span className="hidden items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11.5px] font-bold text-amber-700 sm:inline-flex">
                <PauseCircle className="h-3.5 w-3.5" /> Tạm dừng
              </span>
            )}
            <div className="ml-1 flex items-center gap-1 rounded-xl border border-line bg-white p-1 shadow-sm">
              <button
                type="button"
                onClick={() => controlWindow('minimize')}
                aria-label="Thu nhỏ cửa sổ"
                title="Thu nhỏ"
                className="flex h-8 w-9 items-center justify-center rounded-lg text-slate-500 transition hover:bg-mist hover:text-ink"
              >
                <Minus className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => controlWindow('maximize')}
                aria-label="Phóng to hoặc thu nhỏ cửa sổ"
                title="Phóng to / thu nhỏ"
                className="flex h-8 w-9 items-center justify-center rounded-lg text-slate-500 transition hover:bg-mist hover:text-ink"
              >
                <Square className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => controlWindow('close')}
                aria-label="Ẩn xuống khay hệ thống"
                title="Ẩn xuống khay hệ thống"
                className="flex h-8 w-9 items-center justify-center rounded-lg text-slate-500 transition hover:bg-rose-50 hover:text-rose-600"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </header>

        <main className="relative flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1080px] px-7 py-7">{renderActiveTab()}</div>
        </main>
      </div>

      {/* Toast */}
      {toast && toastConfig && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed bottom-5 right-5 z-50 flex max-w-[420px] animate-fade-up justify-end"
        >
          <div
            className={`pointer-events-auto flex items-start gap-3 rounded-2xl border bg-white/95 px-4 py-3 shadow-[0_24px_60px_-24px_rgba(11,29,38,0.45)] backdrop-blur ${toastConfig.box}`}
          >
            <ToastIcon className={`mt-0.5 h-4.5 w-4.5 shrink-0 ${toastConfig.iconClass}`} />
            <p className="min-w-0 flex-1 text-[13px] font-semibold leading-relaxed">{toast.message}</p>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Đóng thông báo"
              className="-mr-1 rounded-lg p-1 text-slate-400 transition hover:bg-black/5 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
