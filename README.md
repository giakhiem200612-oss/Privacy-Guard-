# Privacy Guard

Ứng dụng desktop Windows bảo vệ quyền riêng tư khi bạn rời máy: **tự động khóa màn hình khi không hoạt động**, **mở khóa bằng khuôn mặt (nhận diện cục bộ)** hoặc **mật khẩu ứng dụng**, **chống tắt màn hình khóa**, **cảnh báo tiến trình nghi ngờ** và **cảnh báo ứng dụng lạ đang dùng camera/micro**. (Phiên bản 1.1.0 — chỉ dùng mật khẩu ứng dụng, không dùng mật khẩu Windows.)

> **Nguyên tắc minh bạch:** Privacy Guard chạy như một ứng dụng tray bình thường, hiện rõ trong Task Manager và Windows Settings → Startup Apps, không ẩn tiến trình, không tự xin quyền admin, không tự ý đóng phần mềm bên thứ ba, không chống gỡ cài đặt và không gửi dữ liệu khuôn mặt / mật khẩu ra khỏi máy. Khi màn hình **đang khóa**, ứng dụng chống tắt bằng tiến trình canh gác công khai (xem mục *Chống tắt khi đang khóa*); khi chưa khóa, mọi đường thoát bình thường vẫn hoạt động.

Công nghệ: Electron 45 + React 19 + TypeScript + Vite (electron-vite) + Tailwind CSS v4 + `@vladmandic/face-api` (TensorFlow.js, chạy WASM/CPU hoàn toàn cục bộ).

---

## 1. Tính năng

| Nhóm | Mô tả |
| --- | --- |
| **Tự động khóa khi idle** | Theo dõi thời gian không có thao tác chuột/bàn phím (`powerMonitor`). Mặc định **180 giây**, chỉnh được trong tab **Chung**. **Bắt buộc phải có mật khẩu ứng dụng** thì tự động khóa mới hoạt động. Khi đủ ngưỡng: nếu Face Lock bật và đã đăng ký khuôn mặt, app mở camera quét nhanh (tối đa 4,5 giây mặc định) — nhận diện đúng chủ máy thì **không khóa** (giữ trạng thái mở khóa 60 giây); không có ai / không khớp / lỗi camera thì mở **Lock Overlay**. Nếu Face Lock tắt hoặc chưa đăng ký thì mở Lock Overlay ngay. |
| **Lock Overlay** | Cửa sổ riêng của app, toàn màn hình trên **tất cả màn hình**, luôn nổi trên cùng, chặn Alt+F4 / chuyển cửa sổ. Hiển thị đồng hồ, trạng thái khóa, vòng quét khuôn mặt (nếu bật Face Lock) và form mật khẩu ứng dụng. **Không thay thế Windows Lock Screen** — `Ctrl+Alt+Del` và các phím hệ thống vẫn hoạt động. |
| **Mở khóa** | Bằng khuôn mặt (tự động ở màn hình chính khi Face Lock bật), hoặc **mật khẩu ứng dụng** (băm scrypt, lưu trong kho mã hoá). **Không dùng mật khẩu Windows** — đã loại bỏ hoàn toàn từ 1.1.0. |
| **Chống tắt khi đang khóa** | Khi màn hình đang khóa, app lưu trạng thái khóa (`lock-state.json`) và sinh thêm một tiến trình canh gác **hiện công khai trong Task Manager** (cùng tên `Privacy Guard`, chạy bằng chính exe ở chế độ Node). Nếu ai đó tắt tiến trình chính (Task Manager → End task, `taskkill`…), guardian **khóa ngay phiên Windows (`LockWorkStation`)** và **khởi động lại app vào thẳng màn hình khóa**; nếu guardian bị tắt, tiến trình chính tự sinh lại; yêu cầu `Thoát`/`app.quit()` khi đang khóa bị từ chối và ghi nhật ký. Khi mở khóa hợp lệ, guardian tự thoát. **Không ẩn tiến trình, không chống gỡ cài đặt**: trình cài đặt/gỡ cài đặt có cờ bảo trì `update.lock` để guardian nhường đường. |
| **Lối thoát an toàn** | Nút **Thoát Privacy Guard** trên overlay (yêu cầu xác nhận bằng mật khẩu ứng dụng), **Thoát Privacy Guard** trong menu khay (khi chưa khóa), `Tạm dừng bảo vệ`, và nút **Thoát khẩn cấp** chỉ hiện khi **không còn bất kỳ phương thức xác thực nào** (không mật khẩu ứng dụng, không Face Lock — ví dụ khi khôi phục trạng thái khóa từ phiên bản cũ) để app không bao giờ biến thành “tự ransomware”. |
| **Face Lock** | Đăng ký khuôn mặt với **3 mẫu** qua camera; chỉ lưu **vector đặc trưng 128 chiều đã trung bình** (không lưu ảnh), mã hoá trong kho. Có thể xoá dữ liệu khuôn mặt bất cứ lúc nào. Model nhận diện (`tiny_face_detector`, `face_landmark_68`, `face_recognition`) đóng gói sẵn trong app, không tải từ Internet. |
| **Quét bảo mật** | Định kỳ (**mặc định 20 giây**, chỉnh 5–30 giây) lấy danh sách tiến trình đang chạy (PowerShell `Get-Process`) và đối chiếu với danh sách IOC cục bộ (`resources/data/local-iocs.json`). Có thể bật **VirusTotal** (mặc định TẮT) khi người dùng tự nhập API key — **chỉ gửi SHA-256 hash**, không gửi file. Chỉ **cảnh báo**, không bao giờ tự đóng/kill tiến trình. |
| **Cảnh báo Camera & Mic** | Định kỳ (**mặc định 8 giây**, chỉnh 3–60 giây) đọc registry `HKCU\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore` để biết ứng dụng nào đang dùng camera/micro; ứng dụng không nằm trong whitelist sẽ hiện cảnh báo. Chỉ đọc và cảnh báo, không chặn. |
| **Whitelist & đóng ứng dụng nhạy cảm** | Thêm tiến trình vào whitelist để bỏ qua cảnh báo. Cơ chế **đóng mềm** (`taskkill` không `/F`) các ứng dụng được người dùng đánh dấu **Nhạy cảm** sau N lần nhập sai mật khẩu liên tiếp (mặc định N = 5, chỉnh 3–10) — **mặc định TẮT**, chỉ chạy khi người dùng tự bật và chỉ với mục do chính người dùng thêm. Tiến trình hệ thống / của app bị chặn đánh dấu nhạy cảm. |
| **Khởi động cùng Windows** | Toggle trong tab Chung, dùng `app.setLoginItemSettings` (registry `Run` của người dùng) — hiển thị công khai trong Task Manager → Startup apps và Windows Settings → Startup Apps. Không cần quyền admin. |
| **Nhật ký hoạt động** | Ghi lại các sự kiện khóa/mở khóa, đăng ký khuôn mặt, đổi mật khẩu, thay đổi cài đặt, cảnh báo… (tối đa 500 mục, tệp `activity.json`), xem và xoá được trong tab Chung. |
| **Giao diện** | Cửa sổ frameless với 6 tab: **Chung, Face Lock, Quét bảo mật, Camera & Mic, Whitelist, Giới thiệu**; đóng cửa sổ sẽ thu về khay hệ thống (không thoát app). |

---

## 2. Kiến trúc & cấu trúc thư mục

```
├─ electron.vite.config.ts        # Cấu hình build main / preload / renderer (+ guardian)
├─ electron-builder.yml           # Cấu hình đóng gói NSIS (Windows x64)
├─ build/installer.nsh            # Hook NSIS: ghi cờ bảo trì update.lock khi cài/gỡ cài đặt
├─ resources/
│  ├─ data/local-iocs.json        # Danh sách IOC mẫu (tên tiến trình / hash SHA-256)
│  ├─ icons/                      # Icon app + icon tray (active / paused / alert)
│  └─ scripts/                    # Helper PowerShell cố định (không nhận lệnh tuỳ ý)
│     ├─ list-processes.ps1       # Liệt kê tiến trình + hash SHA-256
│     └─ capability-access.ps1    # Đọc ConsentStore camera/micro
├─ src/
│  ├─ shared/                     # Dùng chung main ↔ renderer
│  │  ├─ types.ts                 # Kiểu dữ liệu (Settings, Finding, LockInfo, …)
│  │  ├─ settings.ts              # Mặc định, giới hạn, chuẩn hoá, whitelist, protected apps
│  │  └─ api.ts                   # Hợp đồng `PrivacyGuardApi` (window.privacyGuard)
│  ├─ preload/index.ts            # Cầu nối IPC an toàn (contextBridge)
│  ├─ main/                       # Tiến trình chính (orchestrator)
│  │  ├─ index.ts                 # Vòng đời app, protocol `app://`, CSP, single-instance
│  │  ├─ application.ts           # Điều phối trạng thái, sự kiện, IPC handlers
│  │  ├─ ipc.ts                   # Đăng ký kênh IPC + kiểm tra người gửi
│  │  ├─ lockController.ts        # Máy trạng thái khóa/mở khóa, đếm lần sai
│  │  ├─ lockStateStore.ts        # Trạng thái khóa bền vững (lock-state.json) + cờ bảo trì
│  │  ├─ tamperGuard.ts           # Phía main: sinh/giám sát tiến trình canh gác khi khóa
│  │  ├─ guardian.ts              # Tiến trình canh gác (Node mode): khóa phiên Windows + mở lại app
│  │  ├─ lockWindowManager.ts     # Tạo/quản lý overlay trên mọi màn hình
│  │  ├─ presenceScanner.ts       # Cửa sổ ẩn quét hiện diện trước khi khóa
│  │  ├─ tray.ts / autostart.ts / paths.ts / windowUrls.ts
│  │  ├─ utils/                   # atomicFile, powershell, …
│  │  └─ services/
│  │     ├─ secretsVault.ts       # Kho AES-256-GCM, khoá bọc bằng safeStorage/DPAPI
│  │     ├─ authService.ts        # Băm scrypt + kiểm tra mật khẩu ứng dụng
│  │     ├─ faceService.ts        # Lưu/so khớp descriptor khuôn mặt
│  │     ├─ settingsStore.ts / activityLog.ts
│  │     ├─ processCollector.ts / iocMatcher.ts / virusTotal.ts
│  │     ├─ securityWatcher.ts    # Quét tiến trình định kỳ
│  │     ├─ capabilityAccess.ts / cameraMicWatcher.ts
│  │     ├─ alertManager.ts       # Quản lý cảnh báo đang chờ xử lý
│  │     └─ processCloser.ts      # Đóng mềm ứng dụng nhạy cảm trong whitelist
│  └─ renderer/
│     ├─ index.html               # Dashboard
│     ├─ lock.html                # Lock Overlay
│     ├─ scanner.html             # Cửa sổ ẩn quét hiện diện
│     ├─ public/models/           # Model face-api cục bộ
│     └─ src/
│        ├─ dashboard/            # App.tsx + tabs/{General,Face,Security,Privacy,Whitelist,About}Tab.tsx
│        ├─ lock/LockScreen.tsx   # Giao diện overlay khóa
│        ├─ lib/faceEngine.ts     # Nạp model, mở camera, phát hiện + descriptor
│        ├─ scanner/main.ts       # Logic quét hiện diện
│        └─ styles.css            # Tailwind v4 + theme
├─ tests/                         # Unit test (Vitest) + E2E (playwright-core: e2e-full, e2e-tamper, e2e-packaged)
├─ scripts/generate-icons.mjs     # Sinh icon từ SVG
├─ scripts/prune-dist.mjs         # Dọn installer cũ trong dist/ trước khi đóng gói bản mới
├─ nhiemvu.md                     # Nhật ký tiến độ xây dựng dự án
└─ README.md
```

**Luồng chính:** `application.ts` khởi tạo kho mã hoá, cài đặt, dịch vụ watcher và `LockController`. `LockController` nhận tín hiệu idle → (tuỳ chọn) nhờ `presenceScanner` kiểm tra khuôn mặt → quyết định khóa hay không (chỉ khi đã có mật khẩu ứng dụng) → lưu `lock-state.json` → yêu cầu `LockWindowManager` mở overlay → `TamperGuard` sinh tiến trình `guardian` canh gác → xác thực qua `authService` (mật khẩu ứng dụng) / `faceService` (khuôn mặt) → mở khóa, xoá trạng thái khóa và guardian tự thoát. Mọi kênh IPC đều kiểm tra danh tính `webContents` gửi (dashboard, overlay chính, overlay phụ, scanner) và chỉ mở đúng API cần thiết.

---

## 3. Yêu cầu hệ thống

- Windows 10/11 x64.
- [Node.js](https://nodejs.org/) 22+ và npm 10+ (để build/chạy từ mã nguồn).
- Webcam nếu muốn dùng Face Lock (không bắt buộc — có thể chỉ dùng mật khẩu).
- PowerShell 5.1 (có sẵn trên Windows) cho các helper.

---

## 4. Cài đặt & chạy từ mã nguồn

```powershell
# Trong thư mục gốc dự án (đường dẫn có dấu cách nên đặt trong dấu nháy khi cần)
npm install

# Chạy ở chế độ phát triển (electron-vite dev, hot reload renderer)
npm run dev

# Kiểm tra kiểu TypeScript (main/preload + renderer)
npm run typecheck

# Chạy unit test (Vitest)
npm test

# Build production vào thư mục out/
npm run build

# Chạy thử bản build (electron-vite preview)
npm start
```

> Ghi chú: `npm run dev` và `npm start` dùng hồ sơ thật `%APPDATA%\Privacy Guard`. Khi cần thử nghiệm an toàn, hãy truyền `--user-data-dir=<thư mục tạm>` cho Electron (các script E2E làm việc này tự động).

### Tạo lại icon (tuỳ chọn)

```powershell
npm run icons   # scripts/generate-icons.mjs: từ resources/icons/icon.svg → icon-256.png, icon.ico, icon.png, icon tray
```

---

## 5. Đóng gói & cài đặt

```powershell
# Bản thư mục, không cần cài: dist/win-unpacked/Privacy Guard.exe
npm run dist:dir

# Installer NSIS: dist/Privacy-Guard-Setup-1.1.0.exe (x64, cài theo người dùng)
npm run dist
```

- Installer do **electron-builder 26** tạo, chuẩn NSIS, `oneClick: false`, **`perMachine: false`** (mặc định cài vào `%LOCALAPPDATA%\Programs\Privacy Guard`, **không cần quyền admin/UAC**; có thể chọn thư mục khác như `D:\Privacy Guard`), tạo shortcut Desktop + Start Menu, có mục gỡ cài đặt chuẩn trong **Settings → Apps** và Start Menu.
- **Cập nhật tự động xoá bản cũ:** khi chạy installer phiên bản mới trên máy đã cài bản cũ, electron-builder tự gọi trình gỡ cài đặt bản cũ ở chế độ im lặng (`/S ... --updated`, kể cả khi bản cũ nằm ở thư mục khác như `D:\Privacy Guard`), rồi cài bản mới — **chỉ còn một phiên bản duy nhất**, không để lại thư mục cũ. Dữ liệu người dùng trong `%APPDATA%\Privacy Guard` (mật khẩu/khuôn mặt/whitelist/nhật ký) được **giữ nguyên**.
- **Cờ bảo trì `update.lock`:** `build/installer.nsh` ghi cờ này (kèm PID của tiến trình cài đặt/gỡ cài đặt) khi installer/uninstaller khởi chạy; guardian và app đang khóa thấy cờ hợp lệ sẽ tự thoát êm để nhường đường thay vì khóa phiên Windows hay mở lại màn hình khóa. Cờ chỉ có hiệu lực khi PID ghi cờ còn sống (tối đa 30 phút) nên không thể lạm dụng để mở khóa.
- `scripts/prune-dist.mjs` (chạy trước mỗi lần `npm run dist` / `dist:dir`) tự xoá các tệp `Privacy-Guard-Setup-*.exe` cũ trong `dist/`, chỉ giữ installer của phiên bản hiện tại.
- `requestedExecutionLevel: asInvoker` — app không xin quyền admin khi chạy.
- `deleteAppDataOnUninstall: false` — gỡ cài đặt **không xoá** dữ liệu người dùng trong `%APPDATA%\Privacy Guard`; muốn xoá sạch hãy xoá thủ công thư mục này sau khi gỡ.
- **Chưa ký số:** bản build từ mã nguồn này không có chứng chỉ Authenticode nên Windows SmartScreen có thể cảnh báo “Unknown publisher”. Muốn phân phối rộng rãi, hãy cấu hình chứng chỉ ký số (`CSC_LINK` / `CSC_KEY_PASSWORD`) khi chạy `npm run dist`.
- Đã kiểm thử thực tế: cài im lặng `/S /D=D:\Privacy Guard`, gỡ im lặng `/currentuser /S`, **nâng cấp tại chỗ** (cài bản mới lên bản cũ ở thư mục khác → thư mục cũ bị xoá tự động, registry/shortcut trỏ bản mới, dữ liệu giữ nguyên).

---

## 6. Hướng dẫn sử dụng nhanh

1. **Mở app** (lần đầu chạy dev: `npm run dev`; bản cài: shortcut *Privacy Guard*). App nằm trong khay hệ thống; bấm icon khay để mở Dashboard.
2. **Đặt mật khẩu ứng dụng** tại tab **Face Lock → Mật khẩu ứng dụng** (6–128 ký tự). Đây là cách mở khóa chính, dùng để xác nhận khi đổi/xoá mật khẩu, xoá khuôn mặt hoặc thoát app từ overlay, và **bắt buộc phải có trước khi tự động khóa / “Khóa ngay” hoạt động** (khi chưa đặt, app báo lỗi và không khóa). Nên đặt mật khẩu ngay sau khi cài.
3. **(Tuỳ chọn) Đăng ký khuôn mặt** tại tab **Face Lock → Đăng ký khuôn mặt**: bấm *Bắt đầu đăng ký*, giữ khuôn mặt trong khung, bấm *Chụp mẫu 1/2/3* (đổi góc hơi nhẹ giữa các mẫu), rồi *Hoàn tất đăng ký*. Face Lock sẽ tự bật. Có thể tắt/bật lại bằng toggle hoặc *Xoá dữ liệu khuôn mặt*. Mật khẩu ứng dụng vẫn luôn dùng được làm phương án dự phòng khi không nhận diện được khuôn mặt.
4. **Tự động khóa**: bật *Tự động khóa khi không hoạt động* và chọn ngưỡng thời gian ở tab **Chung** (mặc định 180 giây). Nút **Khóa ngay** (sidebar, tab Chung hoặc menu khay) khóa thủ công. **Khi đang khóa, không thể thoát app bằng menu khay/taskkill thông thường** — xem mục *Chống tắt*.
5. **Mở khóa**: tại overlay, app tự quét khuôn mặt (nếu bật Face Lock); hoặc nhập **Mật khẩu ứng dụng**. Không còn tùy chọn mật khẩu Windows.
6. **Thoát / tạm dừng**: dùng menu khay (*Tạm dừng bảo vệ*, *Thoát Privacy Guard*) khi chưa khóa, hoặc nút *Thoát Privacy Guard* trên overlay (yêu cầu xác nhận bằng mật khẩu ứng dụng). Nút *Tạm dừng* ở sidebar cũng tạm ngưng tự khóa và các watcher.
   - **Chống tắt khi đang khóa:** ai đó tắt tiến trình `Privacy Guard` trong Task Manager khi màn hình đang khóa → tiến trình canh gác sẽ **khóa ngay phiên Windows** (màn hình đăng nhập Windows) và **mở lại Privacy Guard ở màn hình khóa**. Nếu guardian bị tắt, tiến trình chính tự sinh lại. Xem thêm mục 8.
7. **Cảnh báo bảo mật / camera-mic**: xem trong tab **Quét bảo mật** và **Camera & Mic**; mỗi cảnh báo có thể *Mở Task Manager*, *Bỏ qua* (tắt cảnh báo đó) hoặc *Thêm vào whitelist*. Tab General hiển thị badge số cảnh báo đang chờ và liên kết nhanh.
8. **Whitelist**: thêm tên tiến trình (ví dụ `chrome.exe` hoặc `chrome`), tuỳ chọn đánh dấu **Nhạy cảm**. Cơ chế *Đóng ứng dụng nhạy cảm khi nhập sai mật khẩu* mặc định TẮT — chỉ bật khi bạn thực sự muốn.
9. **Khởi động cùng Windows**: bật toggle ở tab **Chung**. Khi bật, app được đăng ký trong Startup Apps chuẩn của Windows (có thể tắt lại ở đó bất cứ lúc nào).

### Gỡ cài đặt

- **Settings → Apps → Privacy Guard → Uninstall**, hoặc Start Menu → *Uninstall Privacy Guard*, hoặc chạy `Uninstall Privacy Guard.exe` trong thư mục cài. Không có cơ chế chống gỡ.
- Khi đang chạy, bạn cũng có thể chọn *Thoát Privacy Guard* trong menu khay để thoát hẳn.

---

## 7. Dữ liệu & quyền riêng tư

Tất cả dữ liệu nằm trong `%APPDATA%\Privacy Guard\` (hoặc thư mục `--user-data-dir` nếu bạn truyền):

| Tệp | Nội dung |
| --- | --- |
| `vault/vault.key` | Khoá chính 32 byte ngẫu nhiên, **được bọc bằng Electron `safeStorage` (DPAPI của Windows)** — chỉ tài khoản Windows hiện tại trên máy này giải mã được. |
| `vault/vault.dat` | Kho mã hoá **AES-256-GCM** (gắn dữ liệu xác thực, ghi nguyên tử): hash scrypt của mật khẩu ứng dụng, vector khuôn mặt 128 chiều, API key VirusTotal (nếu có). **Không lưu ảnh khuôn mặt, không lưu mật khẩu gốc, không lưu mật khẩu Windows.** |
| `settings.json` | Cài đặt không bí mật (ngưỡng idle, bật/tắt tính năng, whitelist, chu kỳ quét…). |
| `activity.json` | Nhật ký hoạt động (tối đa 500 mục). |
| `lock-state.json` | **Chỉ tồn tại khi màn hình đang khóa** (hoặc vừa khôi phục sau khi bị tắt ngang): cho biết đang khóa + PID tiến trình chính. Bị xoá/ghi `locked:false` ngay khi mở khóa hợp lệ. |
| `guardian.log` | Nhật ký của tiến trình canh gác (bắt đầu/dừng canh gác, phát hiện tắt ngang, khóa phiên Windows, khởi động lại). |
| `update.lock` | Cờ bảo trì tạm thời do trình cài đặt/gỡ cài đặt tạo (kèm PID, tự hết hạn sau 30 phút); không chứa bí mật. |

- **Không telemetry, không máy chủ của Privacy Guard.** Khuôn mặt được xử lý hoàn toàn trong tiến trình renderer bằng model đóng gói sẵn; không có ảnh hay vector nào rời khỏi máy.
- **VirusTotal (tuỳ chọn, mặc định TẮT):** chỉ hoạt động sau khi bạn dán API key và bật toggle; khi đó app gửi **duy nhất SHA-256 hash** của tiến trình (không gửi tên tệp, không gửi nội dung tệp) tới `https://www.virustotal.com/api/v3/files/{hash}`. Tắt toggle để dừng hoàn toàn.
- **Camera:** chỉ mở khi bạn đăng ký khuôn mặt, khi app kiểm tra hiện diện lúc đạt ngưỡng idle (tối đa vài giây, có thể tắt Face Lock để không mở camera), và khi overlay khóa đang quét khuôn mặt (nếu bật Face Lock). Có thể dùng mật khẩu để bỏ qua quét khuôn mặt.
- **Xoá dữ liệu:** *Xoá dữ liệu khuôn mặt* / *Xoá mật khẩu ứng dụng* trong tab Face Lock; *Xoá nhật ký* trong tab Chung; hoặc gỡ app rồi xoá thư mục `%APPDATA%\Privacy Guard`.

---

## 8. Giới hạn & lưu ý an toàn

- **Không phải Windows Lock Screen (khi chưa bị can thiệp):** Lock Overlay là cửa sổ của app (luôn nổi, toàn màn hình), không khóa tài khoản Windows. `Ctrl+Alt+Del` vẫn dùng được; app không ẩn khỏi Task Manager. **Ngoại lệ duy nhất:** khi màn hình đang khóa mà tiến trình chính bị tắt ngang, guardian sẽ gọi `LockWorkStation` của Windows để bảo vệ phiên — lúc đó cần mật khẩu/PIN Windows để quay lại desktop, sau đó màn hình khóa của Privacy Guard vẫn chờ mật khẩu ứng dụng.
- **Chống tắt — phạm vi thực tế:** cơ chế canh gác chạy ở quyền người dùng (không driver, không service ẩn, không xin admin). Nó chống được các cách tắt thông thường khi đang khóa: Alt+F4, Task Manager → End task tiến trình chính (guardian khóa phiên Windows + mở lại app), tắt guardian (tiến trình chính sinh lại), `taskkill`, gọi `app.quit()`, khởi động lại app (đọc `lock-state.json` vào thẳng màn hình khóa). **Không thể chống** người có quyền admin/quyền hệ thống cố tình kết thúc cả hai tiến trình cùng lúc hoặc xoá tệp dữ liệu — không phần mềm user-mode nào chống được điều đó. Việc **gỡ cài đặt** luôn hoạt động (không chống gỡ) và cờ `update.lock` giúp nâng cấp/gỡ cài đặt không bị guardian cản.
- **Face Lock chỉ là tiện lợi:** nhận diện khuôn mặt cục bộ (model nhẹ, chạy CPU/WASM) có thể sai số với người trông giống, ánh sáng kém hoặc ảnh in. Không dùng làm lớp xác thực duy nhất cho dữ liệu quan trọng — hãy đặt mật khẩu ứng dụng mạnh.
- **Không phải phần mềm diệt virus:** *Quét bảo mật* chỉ đối chiếu tên tiến trình/hash với danh sách IOC mẫu cục bộ (`resources/data/local-iocs.json`) và (tuỳ chọn) VirusTotal. App **không bao giờ tự đóng/kill tiến trình** vì lý do bảo mật.
- **Đóng ứng dụng nhạy cảm:** chỉ áp dụng cho mục trong whitelist do người dùng thêm, có đánh dấu *Nhạy cảm*, khi người dùng đã bật cơ chế (mặc định TẮT); là lệnh đóng mềm (`taskkill` không `/F`) nên ứng dụng có thể hỏi lưu dữ liệu trước khi thoát. Tiến trình hệ thống và của chính Privacy Guard luôn bị loại trừ.
- **Cảnh báo camera/mic:** đọc registry `CapabilityAccessManager\ConsentStore` của Windows; một số ứng dụng/trình duyệt có thể không xuất hiện tuỳ phiên bản Windows; app chỉ cảnh báo, không chặn.
- **Không dùng mật khẩu Windows:** từ phiên bản 1.1.0, Privacy Guard đã bỏ hoàn toàn xác thực bằng mật khẩu tài khoản Windows (đã xoá `windowsAuth.ts` và `verify-windows-password.ps1`). Chỉ dùng mật khẩu ứng dụng và khuôn mặt. Nếu quên mật khẩu ứng dụng, xem bảng xử lý sự cố bên dưới.
- **Chưa ký số:** xem mục 5.

---

## 9. Kiểm thử

```powershell
# 61 unit test (Vitest): kho mã hoá, xác thực mật khẩu ứng dụng, IOC, whitelist/protected,
# LockController (khóa bắt buộc có mật khẩu app, bỏ mật khẩu Windows, khôi phục khóa),
# LockStateStore + guardian (vòng lặp canh gác, cờ bảo trì), watchers, processCloser…
npm test

# E2E giao diện + luồng khóa/mở khóa trên bản dev (cần out/ mới: npm run build)
node tests/make-face-video.mjs     # tạo lại tests/fixtures/face.y4m (camera giả có khuôn mặt) nếu bị xoá
node tests/e2e-full.mjs            # kiểm tra: chưa có mật khẩu thì không khóa được, không còn mật khẩu Windows,
                                   # đặt mật khẩu, đăng ký khuôn mặt, khóa/mở khóa, thoát, whitelist, lưu trữ sau khởi động lại
node tests/e2e-tamper.mjs          # kiểm tra chống tắt khi đang khóa: app.quit() bị từ chối, guardian bị tắt thì
                                   # tiến trình chính sinh lại, SIGKILL tiến trình chính -> guardian mở lại app vào màn hình khóa,
                                   # cờ bảo trì update.lock cho app + guardian tự thoát

# E2E trên bản đóng gói (sau npm run dist:dir)
node tests/e2e-packaged.mjs        # kiểm tra trên dist/win-unpacked/Privacy Guard.exe (gồm guardian + từ chối thoát khi khóa)
```

- Các script E2E dùng `playwright-core` + Electron thật, hồ sơ `--user-data-dir` trong thư mục tạm (không đụng dữ liệu thật) và **camera giả** của Chromium (`--use-fake-device-for-media-stream --use-file-for-fake-video-capture=tests/fixtures/face.y4m`). Không cần webcam thật.
- Ảnh chụp minh chứng và log được ghi vào `tests/artifacts/`.
- `tests/e2e-full.mjs` và `tests/e2e-tamper.mjs` tự tắt `autoLockEnabled` trong hồ sơ tạm để không bị khóa do idle ngoài ý muốn trong lúc test. `e2e-tamper.mjs` đặt biến môi trường `PRIVACY_GUARD_TEST_NO_LOCK=1` để guardian **không gọi `LockWorkStation` thật** khi test tắt tiến trình chính; biến này **chỉ có tác dụng ở bản dev**, bản đóng gói luôn khóa phiên Windows thật khi bị tắt ngang.

---

## 10. Xử lý sự cố thường gặp

| Tình huống | Cách xử lý |
| --- | --- |
| Quên mật khẩu ứng dụng | **Không có cách khôi phục** (app không dùng mật khẩu Windows và không lưu mật khẩu gốc). Cách xử lý: chạy trình gỡ cài đặt **Privacy Guard** trong Settings → Apps (trình gỡ cài đặt luôn hoạt động — guardian tự nhường đường qua cờ `update.lock`), xoá thư mục `%APPDATA%\Privacy Guard\vault` (hoặc toàn bộ `%APPDATA%\Privacy Guard` nếu muốn đặt lại từ đầu), rồi cài lại và đặt mật khẩu mới. |
| Không mở được camera khi đăng ký khuôn mặt | Kiểm tra Windows Settings → Privacy → Camera cho phép app, đóng ứng dụng khác đang chiếm camera, hoặc bỏ qua Face Lock và dùng mật khẩu. |
| Camera bị mở bất ngờ | Đó là bước kiểm tra hiện diện khi đạt ngưỡng idle (chỉ khi Face Lock bật) hoặc overlay đang quét khuôn mặt. Tắt Face Lock nếu không muốn. |
| App không tự khóa / không “Khóa ngay” được | Kiểm tra **đã đặt mật khẩu ứng dụng** chưa (bắt buộc từ 1.1.0 — app báo lỗi “Hãy đặt mật khẩu ứng dụng trước khi khóa màn hình” nếu chưa có), đang không ở trạng thái *Tạm dừng*, toggle *Tự động khóa* đang bật, và Face Lock đúng là chưa nhận diện thấy chủ máy (khi Face Lock bật, app cố tình không khóa nếu thấy chủ máy). |
| Đã khóa rồi, làm sao tắt app khi không nhớ mật khẩu? | Bạn không thể tắt ngang khi đang khóa (guardian sẽ khóa phiên Windows và mở lại màn hình khóa) — đây là chủ ý “chống tắt”. Lối thoát hợp lệ duy nhất khi quên mật khẩu là **gỡ cài đặt** Privacy Guard (Settings → Apps → Uninstall; guardian tự nhường đường) rồi xoá dữ liệu như mục “Quên mật khẩu ứng dụng”. |
| Cập nhật lên bản mới | Chạy installer phiên bản mới (ví dụ `Privacy-Guard-Setup-1.1.0.exe`): bản cũ tự động được gỡ (kể cả khi cài ở thư mục khác như `D:\Privacy Guard`), bản mới cài thay thế, dữ liệu và cài đặt được giữ nguyên. Không cần gỡ thủ công trước. |
| “Không quét được danh sách tiến trình” | Lần quét đầu có thể chậm do PowerShell khởi động nguội; app đã tăng timeout (25 giây) và tự quét lại theo chu kỳ. Kiểm tra PowerShell hoạt động bình thường. |
| Muốn gỡ sạch dữ liệu | Gỡ cài đặt theo chuẩn, sau đó xoá thư mục `%APPDATA%\Privacy Guard` (vault, cài đặt, nhật ký). |

---

## 11. Giấy phép

MIT (xem [`LICENSE`](./LICENSE) và trường `license` trong `package.json`). Nhật ký chi tiết quá trình xây dựng, các quyết định kỹ thuật và kết quả kiểm thử nằm trong [`nhiemvu.md`](./nhiemvu.md).

Hướng dẫn đưa mã nguồn lên GitHub mà không lộ thông tin cá nhân (đường dẫn máy, email thật, log/ảnh kiểm thử, token…) nằm trong [`docs/PUBLISHING.md`](./docs/PUBLISHING.md). Trước mỗi lần push, chạy `npm run check:public`.
