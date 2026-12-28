import { useState } from 'react'
import { Camera, Clock, LoaderCircle, LockKeyhole, Mic, Radar, ScanEye, ShieldCheck, X } from 'lucide-react'
import { SETTING_LIMITS } from '../../../../shared/settings'
import type { Finding } from '../../../../shared/types'
import type { TabProps } from '../types'
import { Card, Notice, RangeSetting, SectionHeader, Toggle, formatDateTime } from '../ui'

const api = () => window.privacyGuard

function PrivacyAlertCard({ finding, run }: { finding: Finding; run: TabProps['run'] }): React.JSX.Element {
  const [busy, setBusy] = useState<'dismiss' | 'whitelist' | null>(null)
  const processName = finding.processName
  const isCamera = finding.source === 'camera'
  const DeviceIcon = isCamera ? Camera : Mic

  const dismiss = async (): Promise<void> => {
    if (busy) return
    setBusy('dismiss')
    try {
      await run(
        () => api().dismissAlert(finding.id),
        'Đã bỏ qua cảnh báo trong phiên làm việc này (không đóng ứng dụng).'
      )
    } finally {
      setBusy(null)
    }
  }

  const whitelist = async (): Promise<void> => {
    if (busy || !processName) return
    setBusy('whitelist')
    try {
      await run(
        () => api().whitelistAlert({ id: finding.id, sensitive: false }),
        `Đã thêm ${processName} vào whitelist (không đánh dấu nhạy cảm).`
      )
    } finally {
      setBusy(null)
    }
  }

  return (
    <article className="rounded-2xl border border-amber-200 bg-amber-50/40 p-4">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
          <DeviceIcon className="h-4.5 w-4.5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-[13.5px] font-bold text-ink">{finding.title}</h4>
            <span className="chip bg-amber-100 text-amber-800">
              <DeviceIcon className="h-3 w-3" /> {isCamera ? 'Camera' : 'Micro'}
            </span>
            <span className="chip border border-line bg-white/80 text-slate-600">Ứng dụng lạ</span>
          </div>
          <p className="mt-1.5 break-words text-[12.5px] leading-relaxed text-slate-600">{finding.detail}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-medium text-slate-500">
            {processName && (
              <span>
                Định danh: <span className="font-mono font-semibold text-ink">{processName}</span>
              </span>
            )}
            <span>Phát hiện: {formatDateTime(finding.firstSeenAt)}</span>
            <span>Cập nhật: {formatDateTime(finding.lastSeenAt)}</span>
          </div>
          {finding.path && (
            <p className="mt-1.5 break-all rounded-lg border border-line bg-white/75 px-2.5 py-1.5 font-mono text-[11px] leading-relaxed text-slate-600">
              {finding.path}
            </p>
          )}
          <div className="mt-3.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void dismiss()}
              disabled={busy !== null}
              title="Bỏ qua cảnh báo này trong phiên làm việc hiện tại; không đóng ứng dụng"
              className="btn-soft px-3 py-1.5 text-xs"
            >
              <X className="h-3.5 w-3.5" /> {busy === 'dismiss' ? 'Đang xử lý…' : 'Bỏ qua'}
            </button>
            <button
              type="button"
              onClick={() => void whitelist()}
              disabled={busy !== null || !processName}
              title={
                processName
                  ? `Thêm ${processName} vào whitelist (không đánh dấu nhạy cảm) và gỡ cảnh báo`
                  : 'Cảnh báo không có định danh để whitelist'
              }
              className="btn-soft px-3 py-1.5 text-xs"
            >
              <ShieldCheck className="h-3.5 w-3.5" /> {busy === 'whitelist' ? 'Đang thêm…' : 'Thêm vào whitelist'}
            </button>
          </div>
        </div>
      </div>
    </article>
  )
}

export function PrivacyTab({ state, run, navigate }: TabProps): React.JSX.Element {
  const { settings, status } = state
  const security = settings.security
  const privacyAlerts = state.activeAlerts.filter(
    (finding) => finding.source === 'camera' || finding.source === 'microphone'
  )

  const toggleWatch = async (enabled: boolean): Promise<void> => {
    await run(
      () => api().updateSettings({ security: { cameraMicWatchEnabled: enabled } }),
      enabled ? 'Đã bật theo dõi camera & micro.' : 'Đã tắt theo dõi camera & micro.'
    )
  }

  const commitInterval = async (value: number): Promise<boolean> => {
    const result = await run(() => api().updateSettings({ security: { cameraMicIntervalSeconds: value } }))
    return Boolean(result)
  }

  const limits = SETTING_LIMITS.cameraMicIntervalSeconds

  return (
    <div className="space-y-6">
      {settings.paused && (
        <Notice tone="warning">
          Bảo vệ đang tạm dừng nên trình theo dõi camera/micro không quét tự động.{' '}
          <button
            type="button"
            onClick={() => navigate('general')}
            className="font-bold underline underline-offset-2 hover:text-amber-950"
          >
            Bật lại ở tab Chung
          </button>
          .
        </Notice>
      )}

      {/* Cài đặt theo dõi */}
      <Card className="p-6">
        <SectionHeader
          icon={<Camera className="h-4.5 w-4.5" />}
          title="Theo dõi camera & micro"
          description="Đọc nhật ký quyền riêng tư của Windows để cảnh báo khi ứng dụng lạ đang thực sự truy cập camera hoặc micro. Chỉ cảnh báo, không chặn và không đóng ứng dụng."
          right={
            <Toggle
              checked={security.cameraMicWatchEnabled}
              onChange={(value) => void toggleWatch(value)}
              label="Bật theo dõi camera và micro"
            />
          }
        />
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-line bg-[#f8fbf9] p-4">
            <p className="text-[13px] font-bold text-ink">Chu kỳ kiểm tra</p>
            <p className="muted mb-3 mt-0.5 text-xs">
              Khoảng cách giữa các lần đọc trạng thái truy cập ({limits.min}–{limits.max} giây).
            </p>
            <RangeSetting
              value={security.cameraMicIntervalSeconds}
              min={limits.min}
              max={limits.max}
              step={1}
              disabled={!security.cameraMicWatchEnabled}
              ariaLabel="Chu kỳ kiểm tra camera và micro"
              formatValue={(value) => `${value} giây`}
              onCommit={commitInterval}
            />
          </div>
          <div className="flex flex-col rounded-2xl border border-line bg-[#f8fbf9] p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] font-bold text-ink">Trạng thái theo dõi</p>
              <span
                className={`chip ${
                  security.cameraMicWatchEnabled ? 'bg-mint-soft text-teal' : 'bg-slate-100 text-slate-500'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    security.cameraMicWatchEnabled ? 'bg-teal' : 'bg-slate-400'
                  }`}
                />
                {security.cameraMicWatchEnabled ? 'Đang bật' : 'Đang tắt'}
              </span>
            </div>
            <div className="mt-3 space-y-2 text-xs font-medium text-slate-500">
              <p className="flex items-center gap-2">
                <Clock className="h-3.5 w-3.5 text-slate-400" />
                Lần kiểm tra gần nhất:{' '}
                <strong className="font-semibold text-ink">{formatDateTime(status.lastCameraMicScanAt)}</strong>
              </p>
              {status.cameraMicScanRunning && (
                <p className="flex items-center gap-2 font-semibold text-teal">
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> Đang kiểm tra camera/micro…
                </p>
              )}
              <p className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal" />
                <span>
                  Thành phần vỏ Windows mặc định (Start, Search, Settings, Camera…) và ứng dụng trong whitelist được bỏ
                  qua để tránh cảnh báo nhiễu.
                </span>
              </p>
            </div>
            {!security.cameraMicWatchEnabled && (
              <p className="mt-auto pt-3 text-[11px] font-medium text-slate-400">
                Khi tắt, các cảnh báo camera/micro đang hiển thị sẽ được xoá.
              </p>
            )}
          </div>
        </div>
      </Card>

      {/* Cảnh báo */}
      <Card className="overflow-hidden">
        <div className="p-6 pb-5">
          <SectionHeader
            icon={<ScanEye className="h-4.5 w-4.5" />}
            title="Cảnh báo camera & micro"
            description="Ứng dụng đang truy cập camera hoặc micro nhưng chưa có trong whitelist. “Bỏ qua” chỉ có hiệu lực trong phiên làm việc này."
            right={
              <span
                className={`chip ${
                  privacyAlerts.length > 0 ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'
                }`}
              >
                {privacyAlerts.length} cảnh báo
              </span>
            }
          />
        </div>
        {privacyAlerts.length === 0 ? (
          <div className="flex flex-col items-center gap-1.5 border-t border-line px-6 py-9 text-center">
            <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-2xl bg-mint-soft text-teal">
              <ShieldCheck className="h-5 w-5" />
            </span>
            <p className="text-sm font-bold text-ink">Không phát hiện ứng dụng lạ truy cập camera/micro</p>
            <p className="muted max-w-[540px]">
              {security.cameraMicWatchEnabled
                ? 'Chưa có ứng dụng nào ngoài whitelist đang thực sự dùng camera hoặc micro.'
                : 'Theo dõi camera & micro đang tắt. Bật công tắc phía trên để bắt đầu kiểm tra.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3 border-t border-line bg-[#fbfdfc] p-5">
            {privacyAlerts.map((finding) => (
              <PrivacyAlertCard key={finding.id} finding={finding} run={run} />
            ))}
          </div>
        )}
      </Card>

      {/* Giải thích */}
      <Card className="p-6">
        <SectionHeader
          icon={<Radar className="h-4.5 w-4.5" />}
          title="Cách hoạt động & giới hạn"
          description="Minh bạch cách Privacy Guard theo dõi camera/micro trên thiết bị của bạn."
        />
        <div className="mt-5 grid gap-3 md:grid-cols-2">
          <div className="flex items-start gap-3 rounded-2xl border border-line bg-[#f8fbf9] p-4">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-teal shadow-sm ring-1 ring-line">
              <ScanEye className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[13px] font-bold text-ink">Chỉ đọc trạng thái truy cập</p>
              <p className="muted mt-0.5 text-xs">
                Đọc registry CapabilityAccessManager của Windows qua helper PowerShell cố định; chỉ tính mục đang hoạt
                động (thời điểm bắt đầu &gt; 0 và chưa có thời điểm dừng).
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3 rounded-2xl border border-line bg-[#f8fbf9] p-4">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-teal shadow-sm ring-1 ring-line">
              <ShieldCheck className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[13px] font-bold text-ink">Bỏ qua thành phần quen thuộc</p>
              <p className="muted mt-0.5 text-xs">
                Bỏ qua vỏ hệ thống Windows (Start, Search, Settings, Camera…) và mọi ứng dụng đã có trong whitelist để
                cảnh báo luôn có ích.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3 rounded-2xl border border-line bg-[#f8fbf9] p-4">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-teal shadow-sm ring-1 ring-line">
              <LockKeyhole className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[13px] font-bold text-ink">Không ghi âm, không ghi hình</p>
              <p className="muted mt-0.5 text-xs">
                Không truy cập nội dung camera/micro, không lưu hình ảnh hay âm thanh, không chặn và không đóng ứng dụng
                nào. Không có dữ liệu nào được gửi ra ngoài máy.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3 rounded-2xl border border-line bg-[#f8fbf9] p-4">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-teal shadow-sm ring-1 ring-line">
              <Camera className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[13px] font-bold text-ink">Tự gỡ cảnh báo</p>
              <p className="muted mt-0.5 text-xs">
                Khi ứng dụng đóng camera/micro, tắt tính năng hoặc được thêm vào whitelist, cảnh báo tương ứng sẽ tự động
                được gỡ bỏ.
              </p>
            </div>
          </div>
        </div>
        <div className="mt-4">
          <Notice tone="info">
            Cảnh báo camera/micro chỉ mang tính nhắc nhở để bạn kiểm tra lại ứng dụng đang chạy. Nếu bạn tin tưởng một
            ứng dụng, hãy thêm ứng dụng đó vào whitelist.
          </Notice>
        </div>
      </Card>
    </div>
  )
}
