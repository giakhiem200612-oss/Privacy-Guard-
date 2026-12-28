import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react'

export function Toggle({
  checked,
  onChange,
  disabled = false,
  label
}: {
  checked: boolean
  onChange: (value: boolean) => void
  disabled?: boolean
  label?: string
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 outline-none focus-visible:ring-2 focus-visible:ring-teal/40 disabled:cursor-not-allowed disabled:opacity-40 ${checked ? 'bg-teal' : 'bg-slate-300'}`}
    >
      <span className={`inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow-sm transition-transform duration-200 ${checked ? 'translate-x-[23px]' : 'translate-x-[3px]'}`} />
    </button>
  )
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }): React.JSX.Element {
  return <section className={`card ${className}`}>{children}</section>
}

export function SectionHeader({
  icon,
  title,
  description,
  right
}: {
  icon?: ReactNode
  title: string
  description?: string
  right?: ReactNode
}): React.JSX.Element {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="flex items-start gap-3">
        {icon && <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-mint-soft text-teal">{icon}</div>}
        <div>
          <h3 className="section-title">{title}</h3>
          {description && <p className="muted mt-1 max-w-[560px]">{description}</p>}
        </div>
      </div>
      {right && <div className="shrink-0">{right}</div>}
    </div>
  )
}

const TONES = {
  info: { box: 'border-sky-200 bg-sky-50 text-sky-800', icon: Info, iconClass: 'text-sky-500' },
  success: { box: 'border-emerald-200 bg-emerald-50 text-emerald-800', icon: CheckCircle2, iconClass: 'text-emerald-500' },
  warning: { box: 'border-amber-200 bg-amber-50 text-amber-900', icon: AlertTriangle, iconClass: 'text-amber-500' },
  danger: { box: 'border-rose-200 bg-rose-50 text-rose-800', icon: XCircle, iconClass: 'text-rose-500' }
} as const

export function Notice({
  tone = 'info',
  children,
  onClose
}: {
  tone?: keyof typeof TONES
  children: ReactNode
  onClose?: () => void
}): React.JSX.Element {
  const config = TONES[tone]
  const Icon = config.icon
  return (
    <div className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[13px] leading-relaxed ${config.box}`}>
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${config.iconClass}`} />
      <div className="min-w-0 flex-1">{children}</div>
      {onClose && (
        <button type="button" onClick={onClose} className="rounded-md p-0.5 opacity-60 hover:opacity-100" aria-label="Đóng thông báo">
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  )
}

/**
 * Thanh trượt có giá trị nháp cục bộ: chỉ gọi onCommit khi người dùng thả tay / dùng phím / rời ô,
 * tránh bắn hàng loạt IPC khi kéo. Trả về false để khôi phục giá trị đã lưu.
 */
export function RangeSetting({
  value,
  min,
  max,
  step = 1,
  disabled = false,
  ariaLabel,
  formatValue,
  onCommit
}: {
  value: number
  min: number
  max: number
  step?: number
  disabled?: boolean
  ariaLabel: string
  formatValue?: (value: number) => string
  onCommit: (value: number) => Promise<boolean>
}): React.JSX.Element {
  const [draft, setDraft] = useState(value)
  const [committing, setCommitting] = useState(false)
  const busyRef = useRef(false)
  const format = formatValue ?? ((n: number) => String(n))

  useEffect(() => {
    setDraft(value)
  }, [value])

  const commit = async (): Promise<void> => {
    if (busyRef.current || disabled || draft === value) return
    busyRef.current = true
    setCommitting(true)
    let ok = false
    try {
      ok = await onCommit(draft)
    } catch {
      ok = false
    } finally {
      busyRef.current = false
      setCommitting(false)
      if (!ok) setDraft(value)
    }
  }

  return (
    <div>
      <div className="flex items-center gap-3">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={draft}
          disabled={disabled || committing}
          aria-label={ariaLabel}
          onChange={(event) => setDraft(Number(event.target.value))}
          onPointerUp={() => void commit()}
          onTouchEnd={() => void commit()}
          onKeyUp={() => void commit()}
          onBlur={() => void commit()}
          className="h-2 min-w-0 flex-1 cursor-pointer accent-teal disabled:cursor-not-allowed disabled:opacity-50"
        />
        <span className="inline-flex min-w-[88px] items-center justify-center rounded-lg border border-line bg-white px-2.5 py-1.5 text-xs font-bold tabular-nums text-ink">
          {format(draft)}
        </span>
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] font-medium text-slate-400">
        <span>{format(min)}</span>
        <span>{format(max)}</span>
      </div>
    </div>
  )
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Chưa có'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'Không rõ'
  return date.toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
}

export function formatIdle(seconds: number): string {
  if (seconds < 60) return `${seconds} giây`
  const minutes = seconds / 60
  return `${Number.isInteger(minutes) ? minutes : minutes.toFixed(1)} phút`
}

