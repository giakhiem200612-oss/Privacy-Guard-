import { useState, type FormEvent } from 'react'
import {
  AlertTriangle,
  BellRing,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X
} from 'lucide-react'
import { SETTING_LIMITS } from '../../../../shared/settings'
import type { Finding } from '../../../../shared/types'
import type { TabProps } from '../types'
import { Card, Notice, RangeSetting, SectionHeader, Toggle, formatDateTime } from '../ui'

const api = () => window.privacyGuard

const KEY_PATTERN = /^[A-Za-z0-9_-]{16,256}$/

function SecurityAlertCard({ finding, run }: { finding: Finding; run: TabProps['run'] }): React.JSX.Element {
  const [busy, setBusy] = useState<'dismiss' | 'whitelist' | null>(null)
  const critical = finding.severity === 'critical'
  const processName = finding.processName

  const dismiss = async (): Promise<void> => {
    if (busy) return
    setBusy('dismiss')
    try {
      await run(
        () => api().dismissAlert(finding.id),
        'Đã bỏ qua cảnh báo trong phiên làm việc này (không đóng tiến trình).'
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

  const openTaskManager = async (): Promise<void> => {
    await run(() => api().openTaskManager(), 'Đã mở Task Manager.')
  }

  return (
    <article
      className={`rounded-2xl border p-4 ${
        critical ? 'border-rose-200 bg-rose-50/50' : 'border-amber-200 bg-amber-50/40'
      }`}
    >
      <div className="flex items-start gap-3">
        <span
          className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
            critical ? 'bg-rose-100 text-rose-600' : 'bg-amber-100 text-amber-600'
          }`}
        >
          {critical ? <ShieldAlert className="h-4.5 w-4.5" /> : <AlertTriangle className="h-4.5 w-4.5" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-[13.5px] font-bold text-ink">{finding.title}</h4>
            <span className={`chip ${critical ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800'}`}>
              {critical ? 'Nghiêm trọng' : 'Cảnh báo'}
            </span>
            <span className="chip border border-line bg-white/80 text-slate-600">
              {finding.source === 'virustotal' ? 'VirusTotal' : 'IOC cục bộ'}
            </span>
          </div>
          <p className="mt-1.5 break-words text-[12.5px] leading-relaxed text-slate-600">{finding.detail}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-medium text-slate-500">
            {processName && (
              <span>
                Tiến trình: <span className="font-mono font-semibold text-ink">{processName}</span>
              </span>
            )}
            {typeof finding.pid === 'number' && (
              <span>
                PID: <span className="font-mono text-ink">{finding.pid}</span>
              </span>
            )}
            {finding.pids && finding.pids.length > 1 && (
              <span>
                PIDs: <span className="font-mono text-ink">{finding.pids.join(', ')}</span>
              </span>
            )}
            <span>Phát hiện lần đầu: {formatDateTime(finding.firstSeenAt)}</span>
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
              title="Bỏ qua cảnh báo này trong phiên làm việc hiện tại; không can thiệp tiến trình"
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
                  : 'Cảnh báo không có tên tiến trình để whitelist'
              }
              className="btn-soft px-3 py-1.5 text-xs"
            >
              <ShieldCheck className="h-3.5 w-3.5" /> {busy === 'whitelist' ? 'Đang thêm…' : 'Thêm vào whitelist'}
            </button>
            <button type="button" onClick={() => void openTaskManager()} className="btn-soft px-3 py-1.5 text-xs">
              <ExternalLink className="h-3.5 w-3.5" /> Mở Task Manager
            </button>
          </div>
        </div>
      </div>
    </article>
  )
}

export function SecurityTab({ state, run, navigate }: TabProps): React.JSX.Element {
  const { settings, status } = state
  const security = settings.security
  const securityAlerts = state.activeAlerts.filter(
    (finding) => finding.source === 'process-ioc' || finding.source === 'virustotal'
  )

  const [apiKey, setApiKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [savingKey, setSavingKey] = useState(false)
  const [clearingKey, setClearingKey] = useState(false)
  const [keyError, setKeyError] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)

  const toggleProcessScan = async (enabled: boolean): Promise<void> => {
    await run(
      () => api().updateSettings({ security: { processScanEnabled: enabled } }),
      enabled ? 'Đã bật quét tiến trình.' : 'Đã tắt quét tiến trình.'
    )
  }

  const commitInterval = async (value: number): Promise<boolean> => {
    const result = await run(() => api().updateSettings({ security: { processScanIntervalSeconds: value } }))
    return Boolean(result)
  }

  const toggleVirusTotal = async (enabled: boolean): Promise<void> => {
    if (enabled && !state.hasVirusTotalKey) {
      setKeyError('Hãy nhập và lưu API key VirusTotal trước khi bật tính năng này.')
      return
    }
    await run(
      () => api().updateSettings({ security: { virusTotalEnabled: enabled } }),
      enabled ? 'Đã bật tra cứu VirusTotal (chỉ gửi SHA-256).' : 'Đã tắt tra cứu VirusTotal.'
    )
  }

  const saveKey = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (savingKey || clearingKey) return
    const key = apiKey.trim()
    if (!KEY_PATTERN.test(key)) {
      setKeyError('API key không hợp lệ: chỉ gồm chữ, số, dấu gạch ngang/gạch dưới và dài 16–256 ký tự.')
      return
    }
    setKeyError(null)
    setSavingKey(true)
    try {
      const result = await run(
        () => api().setVirusTotalKey({ apiKey: key }),
        state.hasVirusTotalKey
          ? 'Đã thay API key VirusTotal (mã hoá cục bộ).'
          : 'Đã lưu API key VirusTotal (mã hoá cục bộ).'
      )
      if (result) {
        setApiKey('')
        setShowKey(false)
      }
    } finally {
      setSavingKey(false)
    }
  }

  const clearKey = async (): Promise<void> => {
    if (clearingKey || savingKey) return
    setKeyError(null)
    setClearingKey(true)
    try {
      const result = await run(
        () => api().clearVirusTotalKey(),
        'Đã xoá API key VirusTotal và tắt tra cứu VirusTotal.'
      )
      if (result) {
        setApiKey('')
        setShowKey(false)
      }
    } finally {
      setClearingKey(false)
    }
  }

  const scanNow = async (): Promise<void> => {
    if (scanning) return
    setScanning(true)
    try {
      await run(() => api().scanNow(), 'Đã hoàn tất quét tiến trình và camera/mic.')
    } finally {
      setScanning(false)
    }
  }

  return (
    <div className="space-y-6">
      {settings.paused && (
        <Notice tone="warning">
          Bảo vệ đang tạm dừng nên các trình theo dõi không quét tự động. Bạn vẫn có thể quét thủ công hoặc{' '}
          <button
            type="button"
            onClick={() => navigate('general')}
            className="font-bold underline underline-offset-2 hover:text-amber-950"
          >
            bật lại ở tab Chung
          </button>
          .
        </Notice>
      )}

      {/* Quét tiến trình */}
      <Card className="p-6">
        <SectionHeader
          icon={<ShieldAlert className="h-4.5 w-4.5" />}
          title="Quét tiến trình đáng ngờ"
          description="Đối chiếu tên tiến trình và SHA-256 với danh sách IOC cục bộ. Chỉ cảnh báo, không tự đóng hay can thiệp vào tiến trình nào."
          right={
            <Toggle
              checked={security.processScanEnabled}
              onChange={(value) => void toggleProcessScan(value)}
              label="Bật quét tiến trình định kỳ"
            />
          }
        />
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-line bg-[#f8fbf9] p-4">
            <p className="text-[13px] font-bold text-ink">Chu kỳ quét</p>
            <p className="muted mb-3 mt-0.5 text-xs">
              Khoảng cách giữa các lần quét tự động ({SETTING_LIMITS.processScanIntervalSeconds.min}–
              {SETTING_LIMITS.processScanIntervalSeconds.max} giây).
            </p>
            <RangeSetting
              value={security.processScanIntervalSeconds}
              min={SETTING_LIMITS.processScanIntervalSeconds.min}
              max={SETTING_LIMITS.processScanIntervalSeconds.max}
              step={1}
              disabled={!security.processScanEnabled}
              ariaLabel="Chu kỳ quét tiến trình"
              formatValue={(value) => `${value} giây`}
              onCommit={commitInterval}
            />
          </div>
          <div className="flex flex-col rounded-2xl border border-line bg-[#f8fbf9] p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] font-bold text-ink">Trạng thái quét</p>
              <span
                className={`chip ${
                  security.processScanEnabled ? 'bg-mint-soft text-teal' : 'bg-slate-100 text-slate-500'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    security.processScanEnabled ? 'bg-teal' : 'bg-slate-400'
                  }`}
                />
                {security.processScanEnabled ? 'Đang bật' : 'Đang tắt'}
              </span>
            </div>
            <div className="mt-3 space-y-2 text-xs font-medium text-slate-500">
              <p className="flex items-center gap-2">
                <Clock className="h-3.5 w-3.5 text-slate-400" />
                Lần quét gần nhất:{' '}
                <strong className="font-semibold text-ink">{formatDateTime(status.lastProcessScanAt)}</strong>
              </p>
              {(scanning || status.processScanRunning) && (
                <p className="flex items-center gap-2 font-semibold text-teal">
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> Đang quét tiến trình…
                </p>
              )}
              <p className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-teal" />
                <span>
                  Danh sách IOC cục bộ được đóng gói sẵn. Tiến trình trong whitelist và thư mục Windows được bỏ qua khi
                  tra cứu VirusTotal.
                </span>
              </p>
            </div>
            <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
              <button
                type="button"
                onClick={() => void scanNow()}
                disabled={scanning}
                title="Quét ngay tiến trình và camera/mic"
                className="btn-teal px-3.5 py-2 text-xs"
              >
                {scanning ? (
                  <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                {scanning ? 'Đang quét…' : 'Quét ngay'}
              </button>
              {!security.processScanEnabled && (
                <span className="text-[11px] font-medium text-slate-400">Quét tiến trình đang tắt.</span>
              )}
            </div>
          </div>
        </div>
      </Card>

      {/* VirusTotal */}
      <Card className="p-6">
        <SectionHeader
          icon={<KeyRound className="h-4.5 w-4.5" />}
          title="VirusTotal (tuỳ chọn)"
          description="Tra cứu SHA-256 của file thực thi trên VirusTotal. Mặc định TẮT; chỉ hoạt động sau khi bạn nhập API key và bật công tắc."
          right={
            <Toggle
              checked={security.virusTotalEnabled}
              onChange={(value) => void toggleVirusTotal(value)}
              disabled={!state.hasVirusTotalKey}
              label="Bật tra cứu VirusTotal"
            />
          }
        />
        <div className="mt-4">
          <Notice tone="info">
            Khi bật, mỗi file thực thi ngoài thư mục Windows (trừ Privacy Guard và tiến trình trong whitelist) sẽ được
            băm SHA-256 và gửi hash tới VirusTotal, tối đa 4 request/phút. Ứng dụng không gửi file, không gửi tên tiến
            trình; kết quả chỉ lưu trong bộ nhớ. Cảnh báo VirusTotal chỉ mang tính tham khảo, có thể có dương tính giả.
          </Notice>
        </div>

        <form onSubmit={(event) => void saveKey(event)} className="mt-5">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[260px] flex-1">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="security-vt-key" className="label mb-0">
                  API key VirusTotal
                </label>
                <span
                  className={`chip ${
                    state.hasVirusTotalKey ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {state.hasVirusTotalKey ? 'Đã lưu khoá (mã hoá)' : 'Chưa có khoá'}
                </span>
              </div>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="security-vt-key"
                  name="virusTotalApiKey"
                  type={showKey ? 'text' : 'password'}
                  value={apiKey}
                  onChange={(event) => {
                    setApiKey(event.target.value)
                    setKeyError(null)
                  }}
                  placeholder={
                    state.hasVirusTotalKey
                      ? 'Nhập API key mới để thay thế…'
                      : 'Dán API key VirusTotal (16–256 ký tự)…'
                  }
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={256}
                  disabled={savingKey || clearingKey || !state.vaultAvailable}
                  className="input pl-10 pr-11 font-mono text-[13px]"
                />
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setShowKey((value) => !value)}
                  aria-label={showKey ? 'Ẩn API key' : 'Hiện API key'}
                  title={showKey ? 'Ẩn API key' : 'Hiện API key'}
                  className="absolute right-2.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 transition hover:bg-mist hover:text-ink"
                >
                  {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              <p className="mt-1.5 text-[11px] font-medium leading-relaxed text-slate-400">
                {state.hasVirusTotalKey
                  ? 'Khoá đã được mã hoá cục bộ và không hiển thị lại vì lý do bảo mật. Nhập khoá mới nếu bạn muốn thay thế.'
                  : 'Khoá được mã hoá cục bộ bằng AES-256-GCM + DPAPI và không bao giờ ghi vào nhật ký hoạt động.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={savingKey || clearingKey || !apiKey.trim() || !state.vaultAvailable}
                className="btn-teal"
              >
                {savingKey ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                {savingKey ? 'Đang lưu…' : 'Lưu khoá'}
              </button>
              {state.hasVirusTotalKey && (
                <button
                  type="button"
                  onClick={() => void clearKey()}
                  disabled={clearingKey || savingKey}
                  className="btn-danger"
                >
                  {clearingKey ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                  {clearingKey ? 'Đang xoá…' : 'Xoá khoá'}
                </button>
              )}
            </div>
          </div>
          {keyError && (
            <div className="mt-3">
              <Notice tone="danger" onClose={() => setKeyError(null)}>
                {keyError}
              </Notice>
            </div>
          )}
          {!state.hasVirusTotalKey && (
            <p className="mt-3 text-xs font-medium text-slate-500">
              Chưa có API key nên công tắc VirusTotal đang bị khoá. Nhập và lưu khoá để bật tính năng.
            </p>
          )}
          {!state.vaultAvailable && (
            <p className="mt-3 text-xs font-medium text-amber-700">
              Kho mã hoá cục bộ tạm không khả dụng nên chưa thể lưu API key.
            </p>
          )}
        </form>
      </Card>

      {/* Cảnh báo bảo mật */}
      <Card className="overflow-hidden">
        <div className="p-6 pb-5">
          <SectionHeader
            icon={<BellRing className="h-4.5 w-4.5" />}
            title="Cảnh báo bảo mật"
            description="Cảnh báo từ IOC cục bộ và VirusTotal. “Bỏ qua” chỉ có hiệu lực trong phiên làm việc này; whitelist sẽ gỡ cảnh báo của tiến trình đó."
            right={
              <span
                className={`chip ${
                  securityAlerts.length > 0 ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-700'
                }`}
              >
                {securityAlerts.length} cảnh báo
              </span>
            }
          />
        </div>
        {securityAlerts.length === 0 ? (
          <div className="flex flex-col items-center gap-1.5 border-t border-line px-6 py-9 text-center">
            <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-2xl bg-mint-soft text-teal">
              <ShieldCheck className="h-5 w-5" />
            </span>
            <p className="text-sm font-bold text-ink">Không có cảnh báo bảo mật nào</p>
            <p className="muted max-w-[520px]">
              {security.processScanEnabled
                ? 'Chưa phát hiện tiến trình nào khớp danh sách IOC cục bộ hoặc bị VirusTotal gắn cờ.'
                : 'Quét tiến trình đang tắt nên không có cảnh báo mới. Bật công tắc phía trên để bắt đầu theo dõi.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3 border-t border-line bg-[#fbfdfc] p-5">
            {securityAlerts.map((finding) => (
              <SecurityAlertCard key={finding.id} finding={finding} run={run} />
            ))}
          </div>
        )}
      </Card>
    </div>
  )
}
