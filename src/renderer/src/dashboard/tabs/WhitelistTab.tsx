import { useEffect, useState, type FormEvent } from 'react'
import { ListChecks, LoaderCircle, LockKeyhole, ShieldAlert, ShieldCheck, Trash2, UserPlus } from 'lucide-react'
import {
  PROTECTED_APP_NAMES,
  SETTING_LIMITS,
  isProtectedAppName,
  normalizeAppName
} from '../../../../shared/settings'
import type { TabProps } from '../types'
import { Card, Notice, RangeSetting, SectionHeader, Toggle, formatDateTime } from '../ui'

const api = () => window.privacyGuard

export function WhitelistTab({ state, run, toast }: TabProps): React.JSX.Element {
  const { settings } = state
  const whitelist = settings.whitelist
  const lock = settings.lock
  const sensitiveEntries = whitelist.filter((entry) => entry.sensitive)

  const [name, setName] = useState('')
  const [sensitive, setSensitive] = useState(false)
  const [adding, setAdding] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const normalized = normalizeAppName(name)
  const protectedInput = normalized !== '' && isProtectedAppName(normalized)

  useEffect(() => {
    if (protectedInput && sensitive) setSensitive(false)
  }, [protectedInput, sensitive])

  const addEntry = async (event: FormEvent): Promise<void> => {
    event.preventDefault()
    if (adding) return
    const target = normalizeAppName(name)
    if (!target) {
      setFormError('Tên ứng dụng không hợp lệ. Nhập tên file .exe hoặc tên gói, ví dụ chrome.exe.')
      return
    }
    if (sensitive && isProtectedAppName(target)) {
      setFormError('Không thể đánh dấu nhạy cảm cho tiến trình hệ thống hoặc của chính Privacy Guard.')
      return
    }
    setFormError(null)
    setAdding(true)
    try {
      const result = await run(
        () => api().addWhitelist({ name: target, sensitive }),
        `Đã thêm ${target} vào whitelist${sensitive ? ' (đánh dấu nhạy cảm)' : ''}.`
      )
      if (result) {
        setName('')
        setSensitive(false)
      }
    } finally {
      setAdding(false)
    }
  }

  const toggleEntrySensitive = async (entryName: string, value: boolean): Promise<void> => {
    if (value && isProtectedAppName(entryName)) {
      toast('warning', 'Không thể đánh dấu nhạy cảm cho tiến trình hệ thống hoặc của chính Privacy Guard.')
      return
    }
    await run(
      () => api().setWhitelistSensitive({ name: entryName, sensitive: value }),
      value ? `Đã đánh dấu ${entryName} là nhạy cảm.` : `Đã bỏ đánh dấu nhạy cảm cho ${entryName}.`
    )
  }

  const removeEntry = async (entryName: string): Promise<void> => {
    await run(() => api().removeWhitelist(entryName), `Đã xoá ${entryName} khỏi whitelist.`)
  }

  const toggleCloseSensitive = async (enabled: boolean): Promise<void> => {
    await run(
      () => api().updateSettings({ lock: { closeSensitiveOnFailEnabled: enabled } }),
      enabled
        ? 'Đã bật đóng ứng dụng nhạy cảm sau N lần nhập sai.'
        : 'Đã tắt đóng ứng dụng nhạy cảm sau N lần nhập sai.'
    )
  }

  const commitThreshold = async (value: number): Promise<boolean> => {
    const result = await run(() => api().updateSettings({ lock: { failedAttemptsThreshold: value } }))
    return Boolean(result)
  }

  return (
    <div className="space-y-6">
      {/* Thêm ứng dụng */}
      <Card className="p-6">
        <SectionHeader
          icon={<UserPlus className="h-4.5 w-4.5" />}
          title="Thêm ứng dụng vào whitelist"
          description="Ứng dụng trong whitelist sẽ không bị cảnh báo khi khớp IOC hoặc khi truy cập camera/mic. Nhập tên file .exe hoặc tên gói (ví dụ chrome.exe hoặc chrome)."
        />
        <form onSubmit={(event) => void addEntry(event)} className="mt-5 space-y-4">
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,360px)] lg:items-end">
            <div>
              <label htmlFor="whitelist-name" className="label">
                Tên ứng dụng
              </label>
              <input
                id="whitelist-name"
                name="appName"
                value={name}
                onChange={(event) => {
                  setName(event.target.value)
                  setFormError(null)
                }}
                placeholder="chrome.exe"
                autoComplete="off"
                spellCheck={false}
                maxLength={128}
                className="input"
              />
              <p className="mt-1.5 text-[11px] font-medium leading-relaxed text-slate-400">
                {normalized ? (
                  <>
                    Sẽ lưu dưới dạng:{' '}
                    <span className="font-mono font-semibold text-teal">{normalized}</span>
                    {protectedInput ? ' — tiến trình được bảo vệ, không thể đánh dấu nhạy cảm.' : ''}
                  </>
                ) : (
                  'Tên không có dấu chấm sẽ tự thêm .exe; nếu dán đường dẫn chỉ lấy tên file cuối cùng.'
                )}
              </p>
            </div>
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-[#f8fbf9] px-4 py-3">
              <div>
                <p className="text-[13px] font-bold text-ink">Đánh dấu nhạy cảm</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">
                  Chỉ mục này mới có thể bị đóng mềm khi nhập sai mật khẩu N lần (nếu bật cơ chế bên dưới).
                </p>
              </div>
              <Toggle
                checked={sensitive && !protectedInput}
                onChange={setSensitive}
                disabled={protectedInput || adding}
                label="Đánh dấu ứng dụng nhạy cảm"
              />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={adding} className="btn-teal">
              {adding ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
              {adding ? 'Đang thêm…' : 'Thêm vào whitelist'}
            </button>
            {protectedInput && (
              <p className="flex items-center gap-1.5 text-xs font-medium text-amber-700">
                <ShieldAlert className="h-3.5 w-3.5" /> Tiến trình được bảo vệ — không thể đánh dấu nhạy cảm.
              </p>
            )}
          </div>
        </form>
        {formError && (
          <div className="mt-4">
            <Notice tone="danger" onClose={() => setFormError(null)}>
              {formError}
            </Notice>
          </div>
        )}
      </Card>

      {/* Cơ chế đóng ứng dụng nhạy cảm */}
      <Card className="p-6">
        <SectionHeader
          icon={<ShieldAlert className="h-4.5 w-4.5" />}
          title="Đóng ứng dụng nhạy cảm khi nhập sai mật khẩu"
          description="Mặc định TẮT. Khi bật, nếu nhập sai mật khẩu liên tiếp đủ số lần trong một lần khóa, Privacy Guard gửi lệnh đóng mềm (taskkill không /F) tới các ứng dụng trong whitelist có đánh dấu nhạy cảm."
          right={
            <Toggle
              checked={lock.closeSensitiveOnFailEnabled}
              onChange={(value) => void toggleCloseSensitive(value)}
              label="Đóng ứng dụng nhạy cảm sau N lần nhập sai mật khẩu"
            />
          }
        />
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-line bg-[#f8fbf9] p-4">
            <p className="text-[13px] font-bold text-ink">Số lần nhập sai để kích hoạt</p>
            <p className="muted mb-3 mt-0.5 text-xs">
              Từ {SETTING_LIMITS.failedAttemptsThreshold.min} đến {SETTING_LIMITS.failedAttemptsThreshold.max} lần, tính
              riêng cho mỗi lần khóa màn hình và chỉ kích hoạt tối đa một lần.
            </p>
            <RangeSetting
              value={lock.failedAttemptsThreshold}
              min={SETTING_LIMITS.failedAttemptsThreshold.min}
              max={SETTING_LIMITS.failedAttemptsThreshold.max}
              step={1}
              ariaLabel="Số lần nhập sai mật khẩu để đóng ứng dụng nhạy cảm"
              formatValue={(value) => `${value} lần`}
              onCommit={commitThreshold}
            />
          </div>
          <div className="flex flex-col rounded-2xl border border-line bg-[#f8fbf9] p-4">
            <p className="text-[13px] font-bold text-ink">Hiệu lực hiện tại</p>
            <p className="muted mt-1">
              {lock.closeSensitiveOnFailEnabled
                ? sensitiveEntries.length > 0
                  ? `Sau ${lock.failedAttemptsThreshold} lần nhập sai, Privacy Guard sẽ đóng mềm: ${sensitiveEntries
                      .map((entry) => entry.name)
                      .join(', ')}.`
                  : `Cơ chế đã bật nhưng chưa có ứng dụng nào được đánh dấu nhạy cảm. Hãy bật “Nhạy cảm” cho ứng dụng bạn muốn đóng.`
                : 'Cơ chế đang tắt. Dù nhập sai bao nhiêu lần, không ứng dụng nào bị đóng.'}
            </p>
            <div className="mt-auto flex flex-wrap gap-2 pt-4">
              <span
                className={`chip ${
                  lock.closeSensitiveOnFailEnabled ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-500'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    lock.closeSensitiveOnFailEnabled ? 'bg-amber-500' : 'bg-slate-400'
                  }`}
                />
                {lock.closeSensitiveOnFailEnabled ? 'Đang bật' : 'Đang tắt'}
              </span>
              <span className="chip bg-mint-soft text-teal">
                <LockKeyhole className="h-3 w-3" /> {sensitiveEntries.length} mục nhạy cảm
              </span>
            </div>
          </div>
        </div>
        {lock.closeSensitiveOnFailEnabled && sensitiveEntries.length === 0 && (
          <div className="mt-4">
            <Notice tone="warning">
              Chưa có ứng dụng nào trong whitelist được đánh dấu nhạy cảm, nên cơ chế sẽ không đóng ứng dụng nào cho tới
              khi bạn đánh dấu.
            </Notice>
          </div>
        )}
      </Card>

      {/* Danh sách whitelist */}
      <Card className="overflow-hidden">
        <div className="p-6 pb-5">
          <SectionHeader
            icon={<ListChecks className="h-4.5 w-4.5" />}
            title="Danh sách whitelist"
            description="Bật “Nhạy cảm” cho các ứng dụng bạn chấp nhận bị đóng mềm sau N lần nhập sai mật khẩu. Ứng dụng không đánh dấu nhạy cảm sẽ không bao giờ bị đóng."
            right={
              <span className="chip bg-mint-soft text-teal">
                {whitelist.length} ứng dụng
              </span>
            }
          />
        </div>
        {whitelist.length === 0 ? (
          <div className="flex flex-col items-center gap-1.5 border-t border-line px-6 py-9 text-center">
            <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-2xl bg-mint-soft text-teal">
              <ListChecks className="h-5 w-5" />
            </span>
            <p className="text-sm font-bold text-ink">Whitelist đang trống</p>
            <p className="muted max-w-[540px]">
              Ứng dụng chưa có trong whitelist sẽ được cảnh báo khi khớp IOC hoặc khi truy cập camera/mic lạ. Thêm ứng
              dụng tin cậy ở phía trên.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-line/80 border-t border-line">
            {whitelist.map((entry) => {
              const isProtected = isProtectedAppName(entry.name)
              return (
                <li key={entry.name} className="flex flex-wrap items-center gap-3 px-6 py-3.5 sm:flex-nowrap">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate font-mono text-[13px] font-semibold text-ink">{entry.name}</p>
                      {isProtected && (
                        <span className="chip bg-slate-100 text-slate-500">
                          <ShieldCheck className="h-3 w-3" /> Được bảo vệ
                        </span>
                      )}
                      {entry.sensitive && !isProtected && (
                        <span className="chip bg-amber-100 text-amber-800">Nhạy cảm</span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] font-medium text-slate-400">
                      Đã thêm: {formatDateTime(entry.addedAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5">
                    <span className="text-[11.5px] font-semibold text-slate-500">Nhạy cảm</span>
                    <Toggle
                      checked={entry.sensitive && !isProtected}
                      onChange={(value) => void toggleEntrySensitive(entry.name, value)}
                      disabled={isProtected}
                      label={`Đánh dấu ${entry.name} là nhạy cảm`}
                    />
                    <button
                      type="button"
                      onClick={() => void removeEntry(entry.name)}
                      aria-label={`Xoá ${entry.name} khỏi whitelist`}
                      title="Xoá khỏi whitelist"
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-white text-slate-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Card>

      {/* Cảnh báo tiến trình được bảo vệ */}
      <Card className="p-6">
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-[12.5px] leading-relaxed text-amber-900">
          <ShieldAlert className="mt-0.5 h-4.5 w-4.5 shrink-0 text-amber-600" />
          <div className="min-w-0">
            <p className="font-bold">Không bao giờ đóng tiến trình hệ thống hoặc của chính Privacy Guard</p>
            <p className="mt-1 text-amber-900/80">
              Các tiến trình quan trọng của Windows và Privacy Guard luôn được bảo vệ: không thể đánh dấu nhạy cảm và sẽ
              không bao giờ bị đóng bởi cơ chế “đóng ứng dụng nhạy cảm”, kể cả khi có trong whitelist. Ví dụ:
              explorer.exe, lsass.exe, svchost.exe, winlogon.exe, taskmgr.exe, privacy guard.exe…
            </p>
            <details className="group mt-2.5">
              <summary className="cursor-pointer select-none text-xs font-bold text-amber-900 underline-offset-2 hover:underline">
                Xem toàn bộ {PROTECTED_APP_NAMES.size} tên được bảo vệ
              </summary>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {Array.from(PROTECTED_APP_NAMES)
                  .sort()
                  .map((item) => (
                    <span
                      key={item}
                      className="rounded-md border border-amber-200 bg-white/70 px-2 py-0.5 font-mono text-[10.5px] font-medium text-amber-900/85"
                    >
                      {item}
                    </span>
                  ))}
              </div>
            </details>
          </div>
        </div>
      </Card>
    </div>
  )
}
