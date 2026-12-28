import {
  Camera,
  Cpu,
  Database,
  EyeOff,
  GlobeLock,
  Layers,
  LockKeyhole,
  LogOut,
  Minimize2,
  Monitor,
  ScanFace,
  ShieldAlert,
  ShieldCheck
} from 'lucide-react'
import type { TabProps } from '../types'
import { Card, SectionHeader } from '../ui'

const api = () => window.privacyGuard

const TECH_CHIPS = [
  'Electron',
  'React 19',
  'TypeScript',
  'Tailwind CSS 4',
  'face-api.js (model cục bộ)',
  'AES-256-GCM + DPAPI',
  'scrypt',
  'Helper PowerShell cố định'
]

const COMMITMENTS = [
  {
    icon: Database,
    title: 'Lưu cục bộ, mã hoá',
    text: 'Mẫu khuôn mặt, mật khẩu ứng dụng (băm scrypt), API key và cài đặt được mã hoá AES-256-GCM với khoá bọc bởi DPAPI (Windows safeStorage). Không lưu ảnh khuôn mặt hay mật khẩu gốc.'
  },
  {
    icon: ScanFace,
    title: 'Nhận diện không cần cloud',
    text: 'Model face-api.js được đóng gói sẵn trong ứng dụng; không có request nào tới server AI hay dịch vụ nhận diện khuôn mặt bên ngoài.'
  },
  {
    icon: GlobeLock,
    title: 'VirusTotal minh bạch, mặc định tắt',
    text: 'Chỉ khi bạn nhập API key và bật, ứng dụng mới gửi SHA-256 của file thực thi (tối đa 4 request/phút); không bao giờ gửi file hay tên tiến trình.'
  },
  {
    icon: Camera,
    title: 'Camera/Mic chỉ quan sát trạng thái',
    text: 'Chỉ đọc registry CapabilityAccessManager của Windows; không ghi âm, không ghi hình, không chặn và không đóng ứng dụng.'
  },
  {
    icon: ShieldAlert,
    title: 'Chỉ cảnh báo, không tự ý can thiệp',
    text: 'Không tự đóng tiến trình. Cơ chế đóng mềm chỉ áp dụng cho ứng dụng bạn đánh dấu nhạy cảm, mặc định TẮT và không bao giờ đóng tiến trình hệ thống.'
  },
  {
    icon: EyeOff,
    title: 'Không theo dõi, không quảng cáo',
    text: 'Không tài khoản, không thống kê từ xa, không quảng cáo. Nhật ký hoạt động chỉ nằm trên máy, tối đa 500 mục gần nhất và không ghi mật khẩu hay dữ liệu khuôn mặt.'
  }
] as const

function platformLabel(platform: string): string {
  if (platform === 'win32') return 'Windows'
  if (platform === 'darwin') return 'macOS'
  if (platform === 'linux') return 'Linux'
  return platform
}

export function AboutTab({ state, run }: TabProps): React.JSX.Element {
  const platform = platformLabel(state.platform)

  const infoRows: Array<[string, string]> = [
    ['Phiên bản', state.appVersion],
    ['Nền tảng', platform],
    ['Chế độ chạy', state.isPackaged ? 'Bản đóng gói (installer)' : 'Môi trường phát triển'],
    ['Kho mã hoá cục bộ', state.vaultAvailable ? 'Khả dụng (AES-256-GCM + DPAPI)' : 'Tạm không khả dụng'],
    ['Mật khẩu ứng dụng', state.hasAppPassword ? 'Đã đặt' : 'Chưa đặt'],
    [
      'Face Lock',
      state.face.enrolled
        ? `Đã đăng ký ${state.face.sampleCount} mẫu • ${state.settings.face.enabled ? 'đang bật' : 'đang tắt'}`
        : 'Chưa đăng ký'
    ],
    [
      'VirusTotal',
      state.hasVirusTotalKey
        ? `Đã lưu khoá • ${state.settings.security.virusTotalEnabled ? 'đang bật' : 'đang tắt'}`
        : 'Chưa lưu khoá'
    ]
  ]

  const hideToTray = async (): Promise<void> => {
    await run(() => api().hideDashboard(), 'Đã ẩn xuống khay hệ thống.')
  }

  const quitApp = async (): Promise<void> => {
    await run(() => api().quitApp())
  }

  return (
    <div className="space-y-6">
      {/* Hero */}
      <Card className="relative overflow-hidden border-0 bg-[linear-gradient(135deg,#06383a_0%,#0a4a47_48%,#0f766e_100%)] text-white">
        <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-mint/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-28 left-1/4 h-64 w-64 rounded-full bg-cyan-300/10 blur-3xl" />
        <div className="relative grid gap-8 p-7 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:items-center">
          <div>
            <div className="flex items-center gap-4">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-[22px] bg-gradient-to-br from-[#9af5e7] to-[#2dd4bf] text-[#05201f] shadow-[0_18px_40px_-16px_rgba(0,0,0,0.6)]">
                <ShieldCheck className="h-9 w-9" strokeWidth={2.2} />
              </div>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-mint/80">Giới thiệu</p>
                <h2 className="text-[28px] font-extrabold leading-tight tracking-tight text-white">Privacy Guard</h2>
                <p className="text-[13px] font-medium text-teal-50/75">
                  Lớp bảo vệ riêng tư cục bộ cho máy tính của bạn
                </p>
              </div>
            </div>
            <p className="mt-5 max-w-[560px] text-[13.5px] leading-relaxed text-teal-50/80">
              Tự động khóa màn hình khi bạn rời máy, mở khóa bằng khuôn mặt được xử lý hoàn toàn trên thiết bị, đồng
              thời cảnh báo minh bạch khi phát hiện tiến trình đáng ngờ hoặc ứng dụng lạ truy cập camera/micro.
            </p>
            <div className="mt-5 flex flex-wrap gap-2">
              <span className="chip border border-white/15 bg-white/10 text-white">
                <ShieldCheck className="h-3 w-3 text-mint" /> Phiên bản {state.appVersion}
              </span>
              <span className="chip border border-white/15 bg-white/10 text-white">
                <Monitor className="h-3 w-3 text-mint" /> {platform}
              </span>
              <span className="chip border border-white/15 bg-white/10 text-white">
                <Layers className="h-3 w-3 text-mint" /> {state.isPackaged ? 'Bản đóng gói' : 'Bản phát triển'}
              </span>
              <span
                className={`chip border ${
                  state.vaultAvailable
                    ? 'border-white/15 bg-white/10 text-white'
                    : 'border-amber-300/40 bg-amber-300/15 text-amber-100'
                }`}
              >
                <Database className="h-3 w-3 text-mint" />{' '}
                {state.vaultAvailable ? 'Kho mã hoá sẵn sàng' : 'Kho mã hoá tạm không khả dụng'}
              </span>
            </div>
          </div>

          <div className="rounded-3xl border border-white/12 bg-black/20 p-5 backdrop-blur-sm">
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-mint/80">Thông tin hệ thống</p>
            <dl className="mt-2 divide-y divide-white/10 text-[12.5px]">
              {infoRows.map(([label, value]) => (
                <div key={label} className="flex items-start justify-between gap-4 py-2">
                  <dt className="shrink-0 text-teal-50/65">{label}</dt>
                  <dd className="text-right font-semibold text-white">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </Card>

      {/* Kiến trúc */}
      <Card className="p-6">
        <SectionHeader
          icon={<Layers className="h-4.5 w-4.5" />}
          title="Kiến trúc"
          description="Mọi thành phần đều chạy cục bộ trên thiết bị của bạn, không có máy chủ trung gian."
        />
        <div className="mt-5 grid gap-3 md:grid-cols-3">
          <div className="rounded-2xl border border-line bg-[#f8fbf9] p-4">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-teal shadow-sm ring-1 ring-line">
              <Cpu className="h-4.5 w-4.5" />
            </span>
            <p className="mt-3 text-[13px] font-bold text-ink">Main process (Electron)</p>
            <p className="muted mt-1 text-xs">
              Điều phối tự động khóa, kiểm tra hiện diện, watcher tiến trình/camera-mic, kho mã hoá, tray và IPC có kiểm
              tra nguồn gửi.
            </p>
          </div>
          <div className="rounded-2xl border border-line bg-[#f8fbf9] p-4">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-teal shadow-sm ring-1 ring-line">
              <LockKeyhole className="h-4.5 w-4.5" />
            </span>
            <p className="mt-3 text-[13px] font-bold text-ink">Preload cầu nối an toàn</p>
            <p className="muted mt-1 text-xs">
              contextBridge + contextIsolation; renderer không truy cập Node.js và chỉ gọi được đúng API được phơi ra
              qua window.privacyGuard.
            </p>
          </div>
          <div className="rounded-2xl border border-line bg-[#f8fbf9] p-4">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-teal shadow-sm ring-1 ring-line">
              <Monitor className="h-4.5 w-4.5" />
            </span>
            <p className="mt-3 text-[13px] font-bold text-ink">Giao diện (React + Tailwind)</p>
            <p className="muted mt-1 text-xs">
              Dashboard, màn hình khóa toàn màn hình và bộ quét hiện diện ẩn; model nhận diện khuôn mặt được đóng gói
              sẵn trong ứng dụng.
            </p>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-1.5">
          {TECH_CHIPS.map((chip) => (
            <span key={chip} className="chip border border-line bg-white text-slate-600">
              {chip}
            </span>
          ))}
        </div>
      </Card>

      {/* Cam kết quyền riêng tư */}
      <Card className="p-6">
        <SectionHeader
          icon={<ShieldCheck className="h-4.5 w-4.5" />}
          title="Cam kết quyền riêng tư"
          description="Những nguyên tắc Privacy Guard luôn tuân thủ:"
        />
        <div className="mt-5 grid gap-3 md:grid-cols-2">
          {COMMITMENTS.map((item) => {
            const Icon = item.icon
            return (
              <div key={item.title} className="flex items-start gap-3 rounded-2xl border border-line bg-[#f8fbf9] p-4">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-mint-soft text-teal">
                  <Icon className="h-4.5 w-4.5" />
                </span>
                <div>
                  <p className="text-[13px] font-bold text-ink">{item.title}</p>
                  <p className="muted mt-0.5 text-xs">{item.text}</p>
                </div>
              </div>
            )
          })}
        </div>
      </Card>

      {/* Điều khiển ứng dụng */}
      <Card className="p-6">
        <SectionHeader
          icon={<ShieldCheck className="h-4.5 w-4.5" />}
          title="Điều khiển ứng dụng"
          description="Ẩn cửa sổ để tiếp tục bảo vệ trong nền, hoặc thoát hoàn toàn khỏi hệ thống."
        />
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          <div className="flex flex-col justify-between gap-4 rounded-2xl border border-line bg-[#f8fbf9] p-5">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-mint-soft text-teal">
                <Minimize2 className="h-4.5 w-4.5" />
              </span>
              <div>
                <p className="text-[13.5px] font-bold text-ink">Ẩn xuống khay hệ thống</p>
                <p className="muted mt-0.5 text-xs">
                  Cửa sổ được ẩn vào khay. Privacy Guard vẫn chạy nền và tiếp tục bảo vệ máy; nhấp đúp biểu tượng khay để
                  mở lại.
                </p>
              </div>
            </div>
            <button type="button" onClick={() => void hideToTray()} className="btn-soft self-start">
              <Minimize2 className="h-4 w-4" /> Ẩn xuống khay
            </button>
          </div>
          <div className="flex flex-col justify-between gap-4 rounded-2xl border border-rose-100 bg-rose-50/40 p-5">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-600">
                <LogOut className="h-4.5 w-4.5" />
              </span>
              <div>
                <p className="text-[13.5px] font-bold text-ink">Thoát Privacy Guard</p>
                <p className="muted mt-0.5 text-xs">
                  Dừng hoàn toàn ứng dụng và biểu tượng khay. Máy sẽ không còn được tự động khóa hay cảnh báo cho tới khi
                  bạn mở lại ứng dụng.
                </p>
              </div>
            </div>
            <button type="button" onClick={() => void quitApp()} className="btn-danger self-start">
              <LogOut className="h-4 w-4" /> Thoát ứng dụng
            </button>
          </div>
        </div>
      </Card>

      <p className="text-center text-[11px] font-medium text-slate-400">
        Privacy Guard {state.appVersion} • Xử lý cục bộ • Không gửi dữ liệu sinh trắc học lên máy chủ
      </p>
    </div>
  )
}
