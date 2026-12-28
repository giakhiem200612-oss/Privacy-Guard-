# Nhiệm vụ xây dựng Privacy Guard

Tài liệu này ghi lại tiến trình thực hiện dự án theo từng hạng mục nhỏ. Mọi mục đều được cập nhật ngay sau khi hoàn thành.

## [2026-12-26 14:08] Khởi tạo dự án & lập kế hoạch
- Trạng thái: Đang làm
- Việc đã làm: Khảo sát thư mục trống, kiểm tra môi trường (Node.js 22, npm 10, không có .NET SDK). Chọn stack Electron + React + TypeScript + Vite vì phù hợp giao diện desktop hiện đại, có API hệ thống (powerMonitor, Tray, Notification, safeStorage/DPAPI) và đóng gói NSIS.
- Kiến trúc dự kiến:
  - Main process (Electron): SettingsStore, SecretsVault (AES-256-GCM + DPAPI), AuthService, FaceService, ActivityLog, SecurityWatcher (IOC + VirusTotal tuỳ chọn), CameraMicWatcher (registry CapabilityAccessManager), LockController (idle + overlay), Tray, AutoStart.
  - Preload cầu nối IPC an toàn (contextIsolation, không bật nodeIntegration cho renderer).
  - Renderer đa trang: Dashboard (Settings 6 tab), Lock Overlay, Scanner ẩn cho bước kiểm tra hiện diện trước khi khoá.
  - Nhận diện khuôn mặt cục bộ bằng @vladmandic/face-api + model đóng gói sẵn, không gọi cloud.
- Kế hoạch điều chỉnh so với gợi ý:
  1. Khởi tạo project, cấu hình build, icon, tài liệu.
  2. Shared types/settings, SecretsVault, AuthService, ActivityLog, IPC nền + preload.
  3. Tray, Dashboard window, Idle Detection + trạng thái tạm dừng.
  4. Lock Overlay + xác thực mật khẩu ứng dụng / mật khẩu Windows + đóng app nhạy cảm trong whitelist khi nhập sai N lần (mặc định TẮT).
  5. Face Engine + đăng ký khuôn mặt + nhận diện trong luồng idle/lock.
  6. SecurityWatcher: quét tiến trình theo IOC cục bộ, VirusTotal tuỳ chọn (chỉ gửi hash khi người dùng bật + nhập API key).
  7. CameraMicWatcher: đọc registry, cảnh báo ứng dụng lạ.
  8. Settings Panel hoàn chỉnh + nhật ký hoạt động + thông báo.
  9. Khởi động cùng hệ thống, đóng gói installer NSIS.
  10. Kiểm thử tự động, kiểm thử giao diện, README, tổng kết.
- File liên quan: `nhiemvu.md`
- Vấn đề gặp phải: Chưa có.
- Việc tiếp theo: Tạo `package.json`, cấu hình electron-vite/TypeScript/Tailwind, cài dependencies.

## [2026-12-26 14:13] Khởi tạo project, cấu hình build & bộ icon
- Trạng thái: Hoàn thành
- Việc đã làm:
  - Tạo `package.json` với Electron 45.8.2, electron-vite 6, Vite 8, React 19, TypeScript 5.9, Tailwind CSS 4, @vladmandic/face-api 1.7.15, Vitest, Playwright-core (phục vụ kiểm thử UI), electron-builder 26.
  - Cài dependencies thành công (384 packages).
  - Tạo `electron.vite.config.ts` cho 3 tiến trình main/preload/renderer và 3 trang HTML; `tsconfig.node.json`, `tsconfig.web.json`, `vitest.config.ts`.
  - Chép 6 file model nhận diện khuôn mặt (tiny_face_detector, face_landmark_68, face_recognition) vào `src/renderer/public/models` để chạy hoàn toàn cục bộ.
  - Viết `scripts/generate-icons.mjs` (sharp + png-to-ico), sinh `icon.png`, `icon.ico` đa kích thước, các icon tray active/paused/alert.
- File liên quan: `package.json`, `electron.vite.config.ts`, `tsconfig*.json`, `vitest.config.ts`, `scripts/generate-icons.mjs`, `resources/icons/*`, `src/renderer/public/models/*`.
- Vấn đề gặp phải: Package `@fontsource-variable/be-vietnam-pro` không tồn tại trên npm; chuyển sang `@fontsource/be-vietnam-pro` (static weights, hỗ trợ tiếng Việt đầy đủ). Không có .NET SDK nên chốt stack Electron + Node.
- Việc tiếp theo: Xây dựng shared types/settings mặc định và lớp lưu trữ mã hoá (SecretsVault, AuthService, ActivityLog).

## [2026-12-26 14:21] Lớp lõi: shared settings, kho bí mật mã hoá, xác thực, face core, nhật ký + helper PowerShell
- Trạng thái: Hoàn thành
- Việc đã làm:
  - `src/shared/types.ts`, `src/shared/settings.ts`: định nghĩa toàn bộ kiểu dữ liệu dùng chung, giới hạn cấu hình, mặc định (idle 180s, Face Lock TẮT, đóng app nhạy cảm TẮT, VirusTotal TẮT), chuẩn hoá tên ứng dụng, bảo vệ tiến trình hệ thống khỏi bị đóng, hàm kiểm tra whitelist.
  - `SecretsVault`: mã hoá AES-256-GCM, khoá chính 32 byte bọc bởi `SecretProtector` (Electron safeStorage/DPAPI), ghi file nguyên tử; phát hiện dữ liệu bị sửa/thiếu khoá; không ghi đè khi dịch vụ mã hoá không khả dụng.
  - `AuthService`: hash mật khẩu ứng dụng bằng scrypt (N=16384, salt 16 byte, so sánh timing-safe); đổi/xoá cần mật khẩu hiện tại hoặc mật khẩu Windows (đường khôi phục).
  - `FaceService`: kiểm tra descriptor 128 chiều, trung bình 3 mẫu, kiểm tra nhất quán mẫu, so khớp Euclidean theo ngưỡng; không lưu ảnh.
  - `ActivityLog`: nhật ký cục bộ tối đa 500 mục, không ghi bí mật; `SettingsStore` tự tạo mặc định và giữ bản sao file lỗi.
  - Helper PowerShell: `verify-windows-password.ps1` (LogonUserW cho chính tài khoản đang đăng nhập, mật khẩu truyền qua stdin), `list-processes.ps1`, `capability-access.ps1`; dữ liệu IOC mẫu `resources/data/local-iocs.json`.
  - Viết 17 unit test cho settings/whitelist, vault (mã hoá, tamper, unavailable), auth, face, activity, settings store, windows auth; tất cả đạt.
- File liên quan: `src/shared/*`, `src/main/services/{secretsVault,authService,faceService,activityLog,settingsStore,windowsAuth}.ts`, `src/main/utils/*`, `resources/scripts/*`, `resources/data/local-iocs.json`, `tests/core.test.ts`.
- Vấn đề gặp phải: Script PowerShell gốc dùng `List[object]` với `ConvertTo-Json -InputObject @($list)` cho ra output rỗng trên Windows PowerShell 5.1; đã chuyển sang mảng `@()` và kiểm tra thực tế (264 tiến trình, verify sai mật khẩu trả errorCode 1326).
- Việc tiếp theo: Viết watcher tiến trình (IOC + VirusTotal tuỳ chọn), watcher camera/mic, bộ đóng ứng dụng whitelist nhạy cảm, rồi đến LockController / cửa sổ / tray / IPC.

## [2026-12-26 14:29] Watcher tiến trình (IOC + VirusTotal tuỳ chọn), watcher Camera/Mic & đóng ứng dụng nhạy cảm
- Trạng thái: Hoàn thành
- Việc đã làm:
  - `iocMatcher.ts`: parse/chuẩn hoá file IOC (tên tiến trình + SHA-256), gom PID theo tên, bỏ qua whitelist, lọc ứng viên băm file.
  - `processCollector.ts`: chạy helper PowerShell cố định, parse danh sách tiến trình, băm SHA-256 theo luồng.
  - `virusTotal.ts`: client chỉ gửi hash, cache kết quả, xếp hàng tuần tự giãn cách 15 giây (4 request/phút), xử lý 404/401/403/429/lỗi mạng, backoff khi API key bị từ chối.
  - `alertManager.ts`: gộp cảnh báo trùng, lưu firstSeen/lastSeen, ghi nhật ký, "Bỏ qua" trong phiên, gỡ cảnh báo khi tiến trình dừng/whitelist.
  - `securityWatcher.ts`: quét định kỳ (mặc định 20s, 5–30s), IOC tên + hash, VirusTotal chỉ khi người dùng bật + có API key; bỏ qua thư mục Windows, tiến trình Privacy Guard và whitelist; tự gỡ cảnh báo; không bao giờ kill tiến trình.
  - `capabilityAccess.ts` + `cameraMicWatcher.ts`: đọc registry qua helper, chỉ giữ mục đang hoạt động (start > 0, stop = 0), bỏ qua thành phần vỏ Windows mặc định + whitelist + chính app; cảnh báo ứng dụng lạ dùng camera/mic, tự gỡ khi đóng/whitelist.
  - `processCloser.ts`: chỉ đóng mềm (`taskkill /IM <name> /T`, KHÔNG `/F`) các mục whitelist có `sensitive=true`, bỏ qua tiến trình bảo vệ/hệ thống, chỉ chạy khi cơ chế sau N lần nhập sai được bật.
  - Bổ sung 18 test (tổng 35 test đạt) cho parser IOC, camera/mic, đóng ứng dụng, VirusTotal, SecurityWatcher, CameraMicWatcher.
- File liên quan: `src/main/services/{iocMatcher,processCollector,virusTotal,alertManager,securityWatcher,capabilityAccess,cameraMicWatcher,processCloser}.ts`, `tests/watchers.test.ts`.
- Vấn đề gặp phải: `Set-Content` của PowerShell 5.1 làm hỏng encoding tiếng Việt của file test; đã khôi phục nguyên vẹn bằng script chuyển mã và từ đó chỉ dùng công cụ edit/write. Một test ban đầu gõ thiếu chữ "s" trong tên package mẫu, đã sửa.
- Việc tiếp theo: LockController (idle detection, presence check, quản lý overlay đa màn hình, xác thực, đếm nhập sai, đóng app nhạy cảm), quản lý cửa sổ + scanner ẩn, tray icon, IPC + preload.

## [2026-12-26 14:42] LockController, overlay đa màn hình, scanner ẩn, tray, IPC/preload & main process
- Trạng thái: Hoàn thành phần main process; 18 test LockController đạt (tổng 53 test); typecheck node đạt.
- Việc đã làm: LockController (idle → kiểm tra hiện diện → khóa; mở khóa mật khẩu/khuôn mặt; đếm sai; đóng mềm whitelist nhạy cảm đúng 1 lần tại ngưỡng khi bật; lối thoát khẩn cấp), LockWindowManager (overlay toàn màn hình mọi display, luôn on-top, chặn Alt+Tab/Win/Alt+F4, tự phục hồi khi renderer crash), PresenceScanner (cửa sổ ẩn quét khuôn mặt), TrayManager, PrivacyGuardApplication, IPC có kiểm tra sender, preload contextIsolation, protocol app:// + CSP + quyền media nội bộ, helper khởi động cùng Windows.
- File liên quan: `src/main/{application,index,ipc,lockController,lockWindowManager,presenceScanner,tray,autostart,windowUrls}.ts`, `src/preload/index.ts`, `src/shared/api.ts`, `tests/lockController.test.ts`.
- Vấn đề: Giới hạn độ dài phản hồi khiến phải chia nhỏ từng lần ghi file; chưa ảnh hưởng code.
- Việc tiếp theo: Renderer (Dashboard, Lock Overlay, Scanner ẩn, Face Engine) + build + kiểm thử UI.

## [2026-12-27 14:16] Renderer: Lock Overlay, Scanner ẩn, Face Engine & Dashboard 6 tab
- Trạng thái: Hoàn thành (typecheck node + web đạt, electron-vite build thành công)
- Việc đã làm:
  - `faceEngine.ts`: nạp model cục bộ, mở/đóng camera, phát hiện khuôn mặt + descriptor 128D, kiểm tra bố cục mẫu đăng ký, thông báo lỗi camera tiếng Việt.
  - `scanner/main.ts`: cửa sổ ẩn nhận yêu cầu, quét hiện diện theo timeout, huỷ giữa chừng, báo kết quả qua IPC.
  - `lock/LockScreen.tsx`: overlay toàn màn hình dark glass, đồng hồ, vòng quét camera, tự nhận diện khuôn mặt, chuyển chế độ mật khẩu ứng dụng/Windows, ẩn/hiện mật khẩu, thông báo số lần sai & đóng ứng dụng nhạy cảm, luồng "Thoát Privacy Guard" cần xác nhận mật khẩu, lối thoát khẩn cấp khi không còn phương thức xác thực.
  - `dashboard/App.tsx` + 6 tab (`GeneralTab`, `FaceTab`, `SecurityTab`, `PrivacyTab`, `WhitelistTab`, `AboutTab`): sidebar tối, titlebar frameless, toast, trạng thái trực tiếp, cài đặt, đăng ký khuôn mặt 3 mẫu qua camera, quản lý mật khẩu ứng dụng, VirusTotal, whitelist, nhật ký, giới thiệu.
  - `styles.css`: Tailwind v4 + font Be Vietnam Pro/JetBrains Mono + bộ component card/btn/input/notice/animations.
- File liên quan: `src/renderer/src/**`, `src/renderer/*.html`, `electron-builder.yml`, `.gitignore`.
- Vấn đề gặp phải: Subagent làm UI bị cắt ở bước tổng kết do giới hạn output, nhưng toàn bộ file đã ghi xong và typecheck/build đạt.
- Việc tiếp theo: Chạy Electron thật, kiểm thử E2E giao diện + luồng khóa/mở khóa, sửa lỗi phát hiện, đóng gói installer, viết README.

## [2026-12-27 14:54] Kiểm thử E2E toàn trình bằng Electron thật + camera giả lập
- Trạng thái: Hoàn thành (42/42 kiểm tra đạt; 53 unit test vẫn đạt; typecheck node + web và build đạt)
- Việc đã làm:
  - Tạo video Y4M `tests/fixtures/face.y4m` từ ảnh mẫu của `@vladmandic/face-api` (`tests/make-face-video.mjs`) để Chromium giả lập webcam có khuôn mặt thật khi test.
  - Viết `tests/e2e-full.mjs` (playwright-core + Electron) với hồ sơ `--user-data-dir` tạm, kiểm thử: đặt mật khẩu ứng dụng; đăng ký khuôn mặt 3 mẫu qua camera giả; khóa ngay → overlay → tự mở khóa bằng khuôn mặt; khóa lại (tắt Face Lock) → nhập sai mật khẩu báo lỗi, không hiện nút thoát khẩn cấp khi còn mật khẩu → nhập đúng mở khóa; luồng “Thoát Privacy Guard” (xác nhận → quay lại → mở khóa); whitelist (chặn đánh dấu nhạy cảm cho tiến trình hệ thống, thêm/xóa, bật/tắt nhãn nhạy cảm, bật/tắt cơ chế đóng ứng dụng nhạy cảm mặc định TẮT); khởi động lại giữ nguyên mật khẩu/khuôn mặt/whitelist; thoát hẳn ứng dụng từ overlay sau khi xác nhận mật khẩu.
  - Sửa lỗi thực tế phát hiện khi test: `processCollector` timeout 12s → 25s và `cameraMicWatcher` 12s → 20s (lần quét PowerShell đầu chậm do khởi động nguội từng báo “Không quét được danh sách tiến trình”); CSP bỏ `'unsafe-eval'` chỉ giữ `'wasm-unsafe-eval'` cho face-api WASM (hết cảnh báo bảo mật Electron); `faceEngine` bỏ gọi `tf.setBackend/ready` không tồn tại trong bundle; `LockScreen.tsx` hoàn thiện (video camera, bảng trạng thái, form mật khẩu, thông báo).
  - Phát hiện Electron trên Windows không nhận biến `APPDATA` để đổi hồ sơ; test dùng `--user-data-dir` để cách ly. Các lần chạy sớm lỡ ghi vào `%APPDATA%\Privacy Guard` thật (dữ liệu test) — sẽ dọn sạch sau khi hoàn tất.
  - Ảnh chụp minh chứng: `tests/artifacts/e2e-01…09*.png`, log `tests/artifacts/e2e-full.log`.
- File liên quan: `tests/e2e-full.mjs`, `tests/make-face-video.mjs`, `tests/fixtures/face.y4m`, `src/main/services/processCollector.ts`, `src/main/services/cameraMicWatcher.ts`, `src/main/index.ts`, `src/renderer/src/lib/faceEngine.ts`, `src/renderer/src/lock/LockScreen.tsx`, `src/renderer/src/dashboard/**`.
- Vấn đề gặp phải: Khi khởi động lại, cửa sổ scanner ẩn được tạo trước dashboard nên `firstWindow()` không phải dashboard → test tìm cửa sổ theo URL `index.html`. Các bước 1–6 đạt ngay sau khi cách ly hồ sơ.
- Việc tiếp theo: Đóng gói thử `electron-builder` (bản thư mục và installer NSIS), chạy thử bản đóng gói, viết `README.md`, dọn dữ liệu test và tổng kết `nhiemvu.md`.

## [2026-12-27 15:06] Đóng gói Windows: bản thư mục + installer NSIS và kiểm thử bản đóng gói
- Trạng thái: Hoàn thành
- Việc đã làm:
  - Hoàn thiện `electron-builder.yml`: `appId: com.privacyguard.app`, `productName`/`executableName: Privacy Guard`, `asar: true`, `extraResources` chép `resources` → `resources/resources` (đúng `resourcePath()`), `win.requestedExecutionLevel: asInvoker` (không xin admin), NSIS `oneClick: false`, `perMachine: false` (cài theo người dùng, không cần UAC), tạo shortcut Desktop + Start Menu, `deleteAppDataOnUninstall: false`, `artifactName: Privacy-Guard-Setup-${version}.${ext}`.
  - `npm run dist:dir` → `dist/win-unpacked/Privacy Guard.exe` (kèm `resources/app.asar` và `resources/resources/{scripts,data,icons}`).
  - Viết `tests/e2e-packaged.mjs` (playwright-core trỏ `executablePath` vào exe đóng gói, hồ sơ `--user-data-dir` tạm, camera giả): 25/25 kiểm tra đạt — dashboard, `isPackaged`, kho mã hoá, quét tiến trình + camera/mic bằng script PowerShell từ `extraResources`, đăng ký khuôn mặt (model nạp từ trong `app.asar`), khóa → tự mở khóa bằng khuôn mặt, khóa → sai mật khẩu báo lỗi → đúng mật khẩu mở khóa, xác nhận thoát ứng dụng. Ảnh: `tests/artifacts/packaged-01-enrolled.png`, log `tests/artifacts/e2e-packaged.log`.
  - `npm run dist` → `dist/Privacy-Guard-Setup-1.0.0.exe` (121,5 MB; chưa ký số vì không có chứng chỉ code signing — Windows SmartScreen sẽ cảnh báo bản unsigned).
  - Kiểm thử cài/gỡ thực tế (im lặng, đúng chuẩn NSIS): cài `/S` (mã thoát 0) → có `%LOCALAPPDATA%\Programs\Privacy Guard\Privacy Guard.exe`, shortcut Start Menu + Desktop, khoá gỡ cài `HKCU\...\Uninstall` tên “Privacy Guard” với lệnh gỡ chuẩn; gỡ `/currentuser /S` → mất thư mục cài, shortcut, khoá registry, không còn tiến trình nào.
  - Ghi nhận: lần chạy bản đóng gói đầu tiên `click` mẫu khuôn mặt đầu tiên bị Playwright timeout 30s (lần detect đầu chậm hơn 30s trong asar) → tăng timeout thao tác chụp mẫu lên 180s, chạy lại đạt toàn bộ.
- File liên quan: `electron-builder.yml`, `package.json`, `tests/e2e-packaged.mjs`, `dist/Privacy-Guard-Setup-1.0.0.exe`, `dist/win-unpacked/**`, `tests/artifacts/*`.
- Vấn đề gặp phải: Chưa có chứng chỉ ký số nên installer/bản chạy chưa được ký; cần chứng chỉ Authenticode nếu muốn phân phối không bị SmartScreen cảnh báo.
- Việc tiếp theo: Viết `README.md`, làm sạch dữ liệu test còn sót, rà soát nguyên tắc minh bạch và chốt tổng kết `nhiemvu.md`.

## [2026-12-27 15:09] README.md, dọn dữ liệu kiểm thử và rà soát nguyên tắc minh bạch
- Trạng thái: Hoàn thành
- Việc đã làm:
  - Viết `README.md` (tiếng Việt, 11 mục): giới thiệu, bảng tính năng, kiến trúc + cây thư mục, yêu cầu hệ thống, lệnh cài/chạy/build/test, đóng gói & gỡ cài, hướng dẫn sử dụng theo tab, dữ liệu & quyền riêng tư (`%APPDATA%\Privacy Guard\vault\{vault.key,vault.dat}`, `settings.json`, `activity.json`), giới hạn an toàn, kiểm thử, xử lý sự cố, giấy phép.
  - Dọn dữ liệu kiểm thử: xoá `tests/_probe.mjs`, `tests/_debug-relaunch.mjs`, `tests/e2e-smoke.mjs` và ảnh/log thăm dò cũ; xoá 19 thư mục tạm `pg-*` trong `%TEMP%`; xoá `%APPDATA%\Privacy Guard` do các lần chạy test đầu (trước khi cách ly `--user-data-dir`) tạo ra — đã đối chiếu `settings.json`/`activity.json` xác nhận 100% là dữ liệu test (mật khẩu `AppPass@123` giả lập, whitelist rỗng). Không còn tiến trình, shortcut, khoá Startup/Run hay thư mục cài nào của Privacy Guard sót lại trên máy.
  - Rà soát mã nguồn theo nguyên tắc bắt buộc: không có `RunAs`/`elevate`/`requireAdministrator`; không có `taskkill /F` hay `Stop-Process` (chỉ `taskkill /IM <tên> /T` không `/F` trong `processCloser.ts`, chỉ gọi cho mục whitelist có nhãn nhạy cảm khi người dùng bật cơ chế); khởi động cùng Windows chỉ qua `app.setLoginItemSettings` (registry Run công khai, có `--hidden` để thu về tray); overlay `skipTaskbar: false`; cửa sổ scanner ẩn chỉ là helper nội bộ cho bước kiểm tra hiện diện; IPC kiểm tra người gửi; CSP không còn `'unsafe-eval'`; không telemetry.
  - Chạy lại xác nhận: `vitest` 53/53 đạt; `npm run typecheck` (node + web) thoát mã 0.
- File liên quan: `README.md`, `nhiemvu.md`, `tests/**`, `src/main/**`, `resources/scripts/**`.
- Vấn đề gặp phải: Không có.
- Việc tiếp theo: Chốt tổng kết dự án.

## [2026-12-27 15:09] Tổng kết dự án Privacy Guard
- Trạng thái: Hoàn thành toàn bộ hạng mục bắt buộc
- Việc đã làm (đối chiếu 10 bước kế hoạch):
  1. Khởi tạo dự án Electron + React + TypeScript + Vite, chọn stack, cấu hình electron-vite/TS/Vitest/Tailwind v4, icon, model khuôn mặt cục bộ — xong.
  2. Idle Detection + Tray app: `LockController` dùng `powerMonitor`, `tray.ts` có menu mở/khóa ngay/tạm dừng/quét ngay/thoát, luôn hiện icon khay — xong (và tích hợp sâu hơn: watcher, idle, pause).
  3. Lock Overlay + xác thực mật khẩu ứng dụng (scrypt trong vault) và mật khẩu Windows (`LogonUserW`), overlay mọi màn hình, chặn Alt+F4, nút thoát khẩn cấp — xong.
  4. Face Registration + Face Recognition cục bộ (3 mẫu, vector 128D trung bình, mã hoá), quét hiện diện trước khi khóa, tự mở khóa bằng khuôn mặt — xong.
  5. Cảnh báo tiến trình nghi ngờ: IOC cục bộ + VirusTotal tuỳ chọn (chỉ hash SHA-256), chỉ cảnh báo, không kill, có bỏ qua/whitelist/mở Task Manager — xong.
  6. Cảnh báo truy cập Camera/Mic qua registry ConsentStore, chu kỳ 8 giây, chỉ cảnh báo — xong.
  7. Settings Panel 6 tab (Chung, Face Lock, Quét bảo mật, Camera & Mic, Whitelist, Giới thiệu) kết nối toàn bộ module, nhật ký hoạt động, toast, giao diện frameless tiếng Việt — xong.
  8. Khởi động cùng Windows qua `setLoginItemSettings` + đóng gói NSIS (`dist/Privacy-Guard-Setup-1.0.0.exe`, 121,5 MB, cài theo người dùng không cần admin, đã test cài/gỡ thực tế) — xong.
  9. Kiểm thử tổng thể (53 unit test, 42 kiểm tra E2E bản dev, 25 kiểm tra E2E bản đóng gói, tất cả đạt) + `README.md` — xong.
  10. Tổng kết trong `nhiemvu.md` (mục này) — xong.
- Sản phẩm bàn giao: toàn bộ mã nguồn trong `src/`, `resources/`, `scripts/`, cấu hình build; `out/` (bản build), `dist/win-unpacked/Privacy Guard.exe` + `dist/Privacy-Guard-Setup-1.0.0.exe`; `README.md`; `nhiemvu.md`; bộ test `tests/` kèm ảnh/log minh chứng trong `tests/artifacts/`.
- Hạn chế đã biết: installer chưa ký Authenticode (SmartScreen có thể cảnh báo); Face Lock là tiện lợi, không thay thế bảo mật mạnh; cảnh báo camera/mic phụ thuộc dữ liệu ConsentStore của Windows; kiểm thử khuôn mặt dùng camera giả lập — nên thử thêm với webcam thật và nhiều điều kiện ánh sáng trước khi dùng thực tế; chưa kiểm thử trên màn hình vật lý thứ hai (overlay nhiều màn hình mới được unit test/logic).
- Việc tiếp theo (gợi ý): ký số installer khi có chứng chỉ; thử nghiệm thực tế với webcam thật; bổ sung tuỳ chọn ngôn ngữ nếu cần.

## [2026-12-27 15:34] Chuyển nơi cài đặt Privacy Guard từ ổ C: sang ổ D: (theo yêu cầu người dùng)
- Trạng thái: Hoàn thành
- Việc đã làm:
  - Kiểm tra hiện trạng: bản cài theo người dùng nằm tại `%LOCALAPPDATA%\Programs\Privacy Guard` (khoá gỡ cài `HKCU\...\Uninstall\7c435a80-...`), shortcut Desktop + Start Menu trỏ vào C:, ứng dụng đang chạy (4 tiến trình), chưa có mục Startup/Run; dữ liệu người dùng ở `%APPDATA%\Privacy Guard` (~8 MB, chưa có vault).
  - Gỡ bản cài trên C: bằng `Uninstall Privacy Guard.exe /currentuser /S` → ứng dụng đang chạy tự đóng, thư mục cài, shortcut và khoá Uninstall trên C: được xoá sạch; dữ liệu `%APPDATA%\Privacy Guard` được giữ nguyên.
  - Cài lại vào ổ D: bằng `dist\Privacy-Guard-Setup-1.0.0.exe /S /D=D:\Privacy Guard` (mã thoát 0) → có `D:\Privacy Guard\Privacy Guard.exe` (239,6 MB) + `Uninstall Privacy Guard.exe`; shortcut Desktop/Start Menu và lệnh gỡ cài đều trỏ `D:\Privacy Guard`; `resources\resources\scripts` và `app.asar` đầy đủ; không còn thư mục cài trên C:.
  - Chạy lại ứng dụng từ D: (`Privacy Guard.exe --hidden`, đúng 4 tiến trình, đường dẫn `D:\Privacy Guard\Privacy Guard.exe`), dữ liệu cũ trong `%APPDATA%\Privacy Guard` vẫn được dùng.
  - Lệnh tái sử dụng cho lần sau: `Privacy-Guard-Setup-1.0.0.exe /S /D=D:\Privacy Guard` (tham số `/D=` đặt cuối, không đặt trong dấu ngoặc kép).
- File liên quan: `dist\Privacy-Guard-Setup-1.0.0.exe`, `D:\Privacy Guard\**`, `%APPDATA%\Privacy Guard\**`.
- Vấn đề gặp phải: Dữ liệu người dùng (cài đặt, vault, nhật ký) vẫn nằm ở `%APPDATA%\Privacy Guard` trên ổ C: do thiết kế Electron; dung lượng nhỏ. Có thể chuyển sang D: bằng junction nếu người dùng muốn.
- Việc tiếp theo: Không có (chờ yêu cầu tiếp theo của người dùng).

## [2026-12-27 21:12] Yêu cầu mới: chống tắt khi khóa, chỉ dùng mật khẩu ứng dụng, cập nhật tự xóa bản cũ (v1.1.0)
- Trạng thái: Đang làm
- Việc đã làm (kế hoạch):
  1. Chống tắt: lưu trạng thái khóa (`lock-state.json`), tiến trình guardian công khai (`--guardian`) canh tiến trình chính; bị tắt khi đang khóa → khóa phiên Windows + khởi động lại app vào thẳng màn hình khóa; app canh guardian; chặn Thoát/mở dashboard khi khóa; ghi rõ thay đổi nguyên tắc "không chống tắt" trong tài liệu (vẫn minh bạch, không chống gỡ cài đặt).
  2. Bỏ hoàn toàn mật khẩu Windows (`windowsAuth.ts`, `verify-windows-password.ps1`, tab Windows trên overlay); bắt buộc đặt mật khẩu ứng dụng trước khi khóa.
  3. Cập nhật: bump 1.1.0; nâng cấp tại chỗ bằng NSIS (tự gỡ bản cũ, giữ dữ liệu) + cờ `update.lock`; dọn installer cũ trong `dist/`; kiểm thử nâng cấp thực tế.
- File liên quan (dự kiến): `src/main/**`, `src/shared/**`, `src/renderer/src/**`, `build/installer.nsh`, `scripts/prune-dist.mjs`, `tests/**`, `README.md`.
- Vấn đề gặp phải: Yêu cầu "chống tắt" trái nguyên tắc ban đầu; thực hiện theo yêu cầu mới nhưng giữ minh bạch.
- Việc tiếp theo: Sửa shared types/api → authService → lockController → tamperGuard → application/index → renderer → tests → build/test → đóng gói.

## [2026-12-27 21:36] v1.1.0 — Main process: guardian chống tắt, bỏ mật khẩu Windows, khóa bắt buộc có mật khẩu app
- Trạng thái: Hoàn thành phần main + unit test (61/61 đạt, typecheck node sạch)
- Việc đã làm:
  - `lockStateStore.ts` (mới): lưu `lock-state.json` (đang khóa + pid + dấu tamper) và cờ bảo trì `update.lock` (hết hạn 30 phút).
  - `guardian.ts` (mới): tiến trình canh gác chạy bằng chính exe ở chế độ Node (`ELECTRON_RUN_AS_NODE`), hiện công khai trong Task Manager; thấy màn hình khóa + tiến trình chính chết → gọi `LockWorkStation` (khóa phiên Windows) và khởi động lại app (app đọc `lock-state.json` vào thẳng màn hình khóa). Dừng khi mở khóa hợp lệ hoặc có cờ bảo trì.
  - `tamperGuard.ts` (mới): phía main sinh guardian khi khóa, tự sinh lại nếu guardian bị tắt (cách 1,2 giây), dừng khi mở khóa/bảo trì; thêm entry `guardian` vào `electron.vite.config.ts`.
  - `lockController.ts`: thêm `lockState`/`onTamperDetected`/`flagExternalTamper`; khôi phục màn hình khóa khi `lock-state.json` đang khóa; **bắt buộc có mật khẩu ứng dụng** mới cho tự động khóa / "Khóa ngay"; bỏ nhánh Windows; `emergencyExitWithoutAuth` chỉ còn phụ thuộc app password + Face Lock.
  - `authService.ts`: bỏ hoàn toàn xác thực mật khẩu Windows (chỉ còn mật khẩu ứng dụng); xóa `windowsAuth.ts` và `resources/scripts/verify-windows-password.ps1`.
  - `application.ts` + `index.ts`: chặn mở dashboard/Thoát khi đang khóa (`shouldDeferQuit`, `handleQuitAttempt`), `lockNow()` báo lỗi rõ nếu chưa đặt mật khẩu, `getLockInfo()` không cần tham số primary, `guardianActive` trong state, nhường đường khi trình cài đặt/gỡ cài đặt đang chạy (cờ bảo trì).
  - Cập nhật `tests/core.test.ts`, `tests/lockController.test.ts`, thêm `tests/guardian.test.ts` (7 test cho guardian/lock state; tổng 61 test).
- File liên quan: `src/main/lockStateStore.ts`, `src/main/guardian.ts`, `src/main/tamperGuard.ts`, `src/main/lockController.ts`, `src/main/services/authService.ts`, `src/main/application.ts`, `src/main/index.ts`, `src/main/ipc.ts`, `src/main/lockWindowManager.ts`, `src/shared/types.ts`, `src/shared/api.ts`, `electron.vite.config.ts`, `tests/guardian.test.ts`, `tests/core.test.ts`, `tests/lockController.test.ts`.
- Vấn đề gặp phải: Yêu cầu "chống tắt" trái nguyên tắc ban đầu; đã thực hiện theo yêu cầu mới, giữ minh bạch (tiến trình guardian hiện trong Task Manager, không chống gỡ cài đặt, trình cài đặt/gỡ cài đặt có cờ bảo trì để không bị cản).
- Việc tiếp theo: Cập nhật renderer (LockScreen bỏ tab mật khẩu Windows; FaceTab/GeneralTab bỏ văn bản mật khẩu Windows; cảnh báo chưa đặt mật khẩu app), rồi build/test E2E và đóng gói 1.1.0 với cơ chế tự gỡ bản cũ.

## [2026-12-27 22:28] v1.1.0 — Renderer (chỉ mật khẩu ứng dụng), kiểm thử chống tắt & E2E bản đóng gói
- Trạng thái: Hoàn thành (61 unit test; e2e-full 49/49; e2e-tamper 19/19; e2e-packaged 26/26)
- Việc đã làm:
  - `LockScreen.tsx`: bỏ hoàn toàn tab/chế độ mật khẩu Windows; chỉ còn mật khẩu ứng dụng + khuôn mặt; thông báo rõ khi chưa có mật khẩu (kèm nút Thoát khẩn cấp), không hiện nút "Dùng mật khẩu" nếu không có mật khẩu app.
  - `FaceTab.tsx`: cảnh báo "chưa đặt mật khẩu ứng dụng" cho mọi trường hợp; bỏ cảnh báo/đường khôi phục bằng mật khẩu Windows; cập nhật mô tả, placeholder, thông báo xoá mật khẩu.
  - `GeneralTab.tsx` + `App.tsx`: cảnh báo chưa đặt mật khẩu → tự động khóa/"Khóa ngay" tạm ngưng; cảnh báo khi kho mã hoá không khả dụng (không còn nói tự động khóa bằng mật khẩu Windows); hiển thị trạng thái "đang khóa + guardian" và ghi chú minh bạch về cơ chế canh gác.
  - Sửa lỗi thực tế trong quá trình test: (1) `lockController.start()` khi khôi phục khóa lỗi thời phải ghi `tamper='console'` trước khi xóa cờ để guardian cũ không khóa phiên Windows oan; (2) `isProcessAlive` trên Windows bổ sung xác nhận bằng `tasklist` khi `process.kill(pid, 0)` báo chết nhầm; (3) guardian phải được spawn `detached: true` để sống sót khi tiến trình chính bị Task Manager/SIGKILL tắt ngang; (4) khởi động lại app bằng `cmd /c start` để không kế thừa job object của tiến trình cha; (5) cờ bảo trì `update.lock` chỉ hợp lệ khi tệp còn mới ≤ 30 phút VÀ PID ghi kèm còn sống; (6) `handleQuitAttempt` không đặt cờ 'console' (tránh bỏ qua khóa phiên Windows nếu sau đó bị tắt ngang).
  - Kiểm thử: `tests/e2e-full.mjs` cập nhật cho hành vi mới; thêm `tests/e2e-tamper.mjs` (chống tắt đầu-cuối: từ chối `app.quit()` khi khóa, tắt guardian → tiến trình chính sinh lại, SIGKILL tiến trình chính → guardian gọi LockWorkStation (bỏ qua ở chế độ test) + mở lại app vào thẳng màn hình khóa, cờ bảo trì → app + guardian tự thoát); `tests/e2e-packaged.mjs` kiểm tra thêm guardian chạy trên bản đóng gói và từ chối thoát khi đang khóa.
- File liên quan: `src/renderer/src/lock/LockScreen.tsx`, `src/renderer/src/dashboard/tabs/FaceTab.tsx`, `src/renderer/src/dashboard/tabs/GeneralTab.tsx`, `src/renderer/src/dashboard/App.tsx`, `src/main/guardian.ts`, `src/main/tamperGuard.ts`, `src/main/lockStateStore.ts`, `src/main/lockController.ts`, `src/main/application.ts`, `src/main/index.ts`, `tests/e2e-full.mjs`, `tests/e2e-tamper.mjs`, `tests/e2e-packaged.mjs`, `tests/guardian.test.ts`, `tests/core.test.ts`, `tests/lockController.test.ts`.
- Vấn đề gặp phải: `app.process().pid` của Playwright là tiến trình cha (node), không phải Electron main → test lấy PID main qua `app.evaluate(() => process.pid)`. Guardian phải chạy `detached` mới sống sót khi tiến trình chính bị tắt ngang trong môi trường test.
- Việc tiếp theo: Đóng gói 1.1.0 (script dọn installer cũ, NSIS include cờ bảo trì), kiểm thử nâng cấp thực tế tự gỡ bản cũ, cập nhật README và tổng kết.

## [2026-12-27 22:28] v1.1.0 — Đóng gói installer, nâng cấp tự động gỡ bản cũ, hoàn thiện tài liệu
- Trạng thái: Hoàn thành
- Việc đã làm:
  - Bump `package.json` lên `1.1.0`; thêm `scripts/prune-dist.mjs` (chạy trước `npm run dist`/`dist:dir`, tự xoá `Privacy-Guard-Setup-*.exe` cũ trong `dist/`, chỉ giữ bản hiện tại); thêm `build/installer.nsh` (hook `customInit`/`customUnInit` ghi cờ `update.lock` kèm PID của installer/uninstaller) và khai báo `nsis.include` trong `electron-builder.yml`.
  - Build thành công `dist/Privacy-Guard-Setup-1.1.0.exe` (121,5 MB, x64, per-user, asInvoker, chưa ký số); installer 1.0.0 cũ trong `dist/` đã tự bị dọn.
  - Kiểm thử nâng cấp thực tế: cài 1.1.0 vào `D:\Privacy Guard` → cài lại vào `D:\_pg_upgrade_new` (không gỡ thủ công) → thư mục cũ `D:\Privacy Guard` bị xoá tự động, registry/shortcut trỏ bản mới, mã thoát 0; gỡ `D:\_pg_upgrade_new` sạch; cài lại 1.1.0 vào `D:\Privacy Guard` và chạy `--hidden` (tiến trình `D:\Privacy Guard\Privacy Guard.exe` đang chạy).
  - Cập nhật `README.md` theo 1.1.0: bỏ mật khẩu Windows, bắt buộc mật khẩu ứng dụng trước khi khóa, mục "Chống tắt khi đang khóa" (guardian, LockWorkStation, lock-state.json, update.lock, giới hạn thực tế), quy trình cập nhật tự xoá bản cũ, dữ liệu `lock-state.json`/`guardian.log`/`update.lock`, kiểm thử mới (61 unit, e2e-full, e2e-tamper, e2e-packaged), xử lý sự cố quên mật khẩu/cập nhật.
- File liên quan: `package.json`, `electron-builder.yml`, `build/installer.nsh`, `scripts/prune-dist.mjs`, `README.md`, `dist/Privacy-Guard-Setup-1.1.0.exe`, `dist/win-unpacked/**`, `tests/artifacts/*`.
- Vấn đề gặp phải: (1) NSIS báo lỗi "install function not referenced" khi build uninstaller → bọc hàm ghi cờ trong `!ifndef/!ifdef BUILD_UNINSTALLER`; (2) Khi test nâng cấp, dữ liệu `%APPDATA%\Privacy Guard` (do chính các lần test trước tạo) đã được dọn sạch trước khi cài để tránh lẫn dữ liệu test — bản cài 1.1.0 trên D: hiện dùng dữ liệu mặc định mới; (3) Installer vẫn chưa ký số (SmartScreen có thể cảnh báo).
- Việc tiếp theo: Chốt tổng kết v1.1.0 vào `nhiemvu.md`.

## [2026-12-27 22:30] Tổng kết v1.1.0 (chống tắt khi khóa, chỉ mật khẩu ứng dụng, cập nhật tự xoá bản cũ)
- Trạng thái: Hoàn thành
- Việc đã làm (đối chiếu 3 yêu cầu mới):
  1. **Chống tắt khi đang khóa:** `lock-state.json` lưu trạng thái khóa bền vững; `guardian.ts` (tiến trình canh gác công khai trong Task Manager, chạy bằng chính exe ở chế độ Node) + `tamperGuard.ts` (phía main sinh/giám sát guardian). Khi đang khóa: `app.quit()`/Thoát bị từ chối và ghi nhật ký; tắt guardian → tiến trình chính sinh lại sau ~1,2 giây; tắt ngang tiến trình chính → guardian gọi `LockWorkStation` (khóa phiên Windows) và khởi động lại app (app đọc `lock-state.json` vào thẳng màn hình khóa kèm nhật ký "Đã khôi phục màn hình khóa"); mở lại app thủ công cũng vào màn hình khóa; dashboard không mở đè khi đang khóa. Vẫn minh bạch: không ẩn tiến trình, không chống gỡ cài đặt (trình cài đặt/gỡ cài đặt ghi cờ `update.lock` kèm PID để guardian nhường đường), chỉ chống tắt trong lúc đang khóa.
  2. **Chỉ dùng mật khẩu ứng dụng, không dùng mật khẩu Windows:** đã xóa `windowsAuth.ts`, `verify-windows-password.ps1`, bỏ tab mật khẩu Windows trên Lock Overlay, bỏ nhánh xác thực/khôi phục bằng mật khẩu Windows trong `authService`, `lockController`, `application`, `ipc`, `preload`, `types`, UI FaceTab/GeneralTab/LockScreen. Bắt buộc đặt mật khẩu ứng dụng trước khi khóa: tự động khóa và "Khóa ngay" không chạy khi chưa có mật khẩu (báo lỗi rõ ràng, có cảnh báo trong tab Chung/Face Lock); "Thoát khẩn cấp" chỉ còn dành cho trường hợp không có cả mật khẩu ứng dụng lẫn Face Lock.
  3. **Cập nhật tự xoá bản cũ:** installer 1.1.0 dùng luồng nâng cấp của electron-builder (tự chạy uninstaller bản cũ im lặng với `--updated`, kể cả khi bản cũ ở thư mục khác), giữ dữ liệu người dùng; `scripts/prune-dist.mjs` tự xoá installer cũ trong `dist/` trước khi build bản mới.
- Kiểm thử cuối: **61 unit test** (Vitest, 4 tệp) đạt; `npm run typecheck` (node + web) đạt; **e2e-full 49/49**; **e2e-tamper 19/19** (chống tắt đầu-cuối, có chế độ test không khóa phiên Windows thật); **e2e-packaged 26/26** trên `dist/win-unpacked/Privacy Guard.exe`; kiểm thử cài/gỡ/nâng cấp thực tế trên ổ D: đạt (bản cũ `D:\Privacy Guard` tự bị xoá khi cài sang thư mục mới, không còn thư mục cũ, registry/shortcut trỏ đúng bản mới).
- Trạng thái máy hiện tại: bản 1.1.0 đã cài tại `D:\Privacy Guard`, đang chạy `--hidden` (tray); dữ liệu `%APPDATA%\Privacy Guard` mới (chưa có mật khẩu ứng dụng, chưa có `vault`); các thư mục test tạm và tiến trình test đã dọn sạch; installer `dist/Privacy-Guard-Setup-1.1.0.exe` (121,5 MB, chưa ký số) sẵn sàng.
- Hạn chế đã biết: cơ chế chống tắt chạy ở quyền người dùng — người có quyền admin/kết thúc đồng thời cả tiến trình chính và guardian hoặc xoá tệp dữ liệu vẫn vượt qua được (giới hạn cố hữu của phần mềm không driver/service, không xin admin); quên mật khẩu ứng dụng thì cách duy nhất là gỡ cài đặt và xoá dữ liệu (không còn khôi phục bằng mật khẩu Windows); nhận diện khuôn mặt vẫn chỉ được kiểm thử bằng camera giả lập; installer chưa ký số.
- Việc tiếp theo (gợi ý): người dùng nên mở app đặt mật khẩu ứng dụng ngay; thử nghiệm thực tế webcam thật và kịch bản tắt ngang trên máy thật (guardian sẽ khóa phiên Windows thật); ký số installer khi có chứng chỉ.

## [2026-12-28 21:49] Đánh giá độ nhẹ & khả năng chuyển sang Rust/Tauri (chưa đổi mã nguồn)
- Trạng thái: Hoàn thành (đo hiện trạng, chờ người dùng chọn hướng)
- Việc đã làm:
  - Đo bản đóng gói 1.1.0: installer 121,5 MB; thư mục cài đặt 369 MB (trong đó `Privacy Guard.exe` 239,6 MB, `locales/` 48,8 MB/55 ngôn ngữ, `resources/app.asar` 9,5 MB — phần mã + model khuôn mặt chỉ ~9,5 MB); 100% thư viện chạy là Electron/Chromium.
  - Đo RAM (tổng Working Set các tiến trình, hồ sơ tạm, bản `dist/win-unpacked`): chạy ẩn trong tray 4 tiến trình ~218 MB (private ~85 MB); mở dashboard 4 tiến trình ~371 MB (private ~189 MB); mở thêm camera/Face Lock ~600 MB.
  - Đo mã nguồn: main 4.469 dòng TS, renderer 11.919 dòng TS/TSX, shared 482 dòng, preload 75 dòng. Phần lớn khối lượng UI (React + Tailwind) có thể tái sử dụng nếu chuyển sang Tauri 2 + Rust; toàn bộ main process, face engine, vault, guardian, watcher, IPC phải viết lại bằng Rust.
- File liên quan: `package.json`, `electron-builder.yml`, `src/main/**`, `src/renderer/**`, `dist/Privacy-Guard-Setup-1.1.0.exe` (không sửa mã nguồn).
- Vấn đề gặp phải: không có; đã dọn tiến trình/thư mục đo thử, app cài tại `D:\Privacy Guard` vẫn đang chạy bình thường.
- Việc tiếp theo: (A) tối ưu Electron (bỏ locale thừa, huỷ dashboard khi đóng thay vì ẩn, giảm RAM/proc) hoặc (B) viết lại backend bằng Rust + Tauri 2, giữ giao diện React — ước tính installer ~10–15 MB, RAM tray ~15–35 MB; cần người dùng chốt hướng.

## [2026-12-28 21:59] Chuẩn bị đưa mã nguồn lên GitHub an toàn (không lộ thông tin cá nhân)
- Trạng thái: Hoàn thành (repo local sẵn sàng, chưa đẩy lên GitHub vì `gh` chưa đăng nhập)
- Việc đã làm:
  - Rà soát toàn bộ mã nguồn/tài liệu: chỉ có 1 chỗ chứa tên người dùng Windows (`C:\Users\<tên>\AppData\Local\Programs\Privacy Guard` trong `nhiemvu.md`) đã thay bằng `%LOCALAPPDATA%\Programs\Privacy Guard`; không có email thật, token hay khoá bí mật trong mã nguồn.
  - Mở rộng `.gitignore`: bỏ qua `node_modules/`, `out/`, `dist/`, `coverage/`, `tests/artifacts/`, `tests/fixtures/*.y4m`, `.env*`, `*.pem`/`*.key`/`*.pfx`, `*.log`, dữ liệu cục bộ (`vault/`, `settings.json`, `activity.json`, `lock-state.json`, `guardian.log`, `update.lock`), `.vscode/`/`.idea/`.
  - Thêm `.gitattributes` (chuẩn hoá LF, đánh dấu binary), `LICENSE` MIT với bản quyền "Privacy Guard contributors" (không ghi tên cá nhân).
  - Thêm `scripts/check-public-release.mjs` + lệnh `npm run check:public`: quét các tệp sẽ push (tracked + untracked không bị ignore) tìm đường dẫn hồ sơ người dùng, email, token/khoá bí mật, tên tài khoản Windows/tên máy hiện tại, tệp > 10 MB, tệp/thư mục cấm, email git không phải noreply, remote chứa token. Đã thử cài lỗi giả (đường dẫn người dùng + token) → phát hiện đúng và thoát mã 1; repo sạch → OK.
  - Thêm `docs/PUBLISHING.md`: hướng dẫn đăng nhập `gh`, tạo repo private/public, push lần đầu, quy trình cập nhật phiên bản, đính kèm installer qua GitHub Releases, xử lý khi lỡ lộ dữ liệu, checklist trước khi push. README mục 11 trỏ tới tài liệu này.
  - Khởi tạo git repo local (`git init -b main`), `git add -A`, kiểm tra danh sách tệp: không có `dist/` (489 MB), `out/`, `node_modules/`, `tests/artifacts/` (log/ảnh chụp), `tests/fixtures/face.y4m`; email git toàn cục đã là dạng noreply `...@users.noreply.github.com`.
- File liên quan: `.gitignore`, `.gitattributes`, `LICENSE`, `scripts/check-public-release.mjs`, `docs/PUBLISHING.md`, `package.json` (thêm `check:public`), `README.md`, `nhiemvu.md`, `.git/` (repo local mới).
- Vấn đề gặp phải: (1) Máy có tệp rỗng `C:\Windows\System32\git` che `git.exe` thật → dùng đường dẫn đầy đủ `C:\Program Files\Git\cmd\git.exe` (đã ghi trong tài liệu); (2) `gh` đã cài nhưng chưa đăng nhập nên chưa thể tạo/push repo thay người dùng; (3) script quét ban đầu báo nhầm email trong metadata `package-lock.json`, tên tệp `@2x.png`, model 6,1 MB — đã tinh chỉnh bộ lọc (bỏ qua email trong `package-lock.json`, bỏ qua đuôi tệp ảnh, ngưỡng 10 MB).
- Việc tiếp theo: Người dùng chạy `gh auth login` rồi `gh repo create privacy-guard --private --source=. --remote=origin --push` (hoặc làm theo `docs/PUBLISHING.md`); sau mỗi lần sửa code chạy `npm run check:public` trước khi commit/push. Hướng tối ưu Electron hay Tauri + Rust vẫn chờ người dùng chọn.

## [2026-12-28 22:05] Tách bản sao sẵn sàng đưa lên GitHub (giữ nguyên thư mục gốc)
- Trạng thái: Hoàn thành
- Việc đã làm:
  - Tạo thư mục bản sao riêng chỉ gồm 94 tệp mã nguồn đã qua kiểm duyệt, khởi tạo git repo riêng trên nhánh `main` và commit đầu tiên; không chứa `node_modules/`, `dist/`, `out/`, `tests/artifacts/`, `tests/fixtures/face.y4m`, dữ liệu người dùng hay log.
  - Hoàn nguyên thư mục dự án gốc về nguyên trạng trước khi chuẩn bị GitHub: trả lại `nhiemvu.md`, `README.md`, `package.json`, `.gitignore`; bỏ khỏi thư mục gốc các tệp do bước chuẩn bị GitHub thêm vào (`.git/`, `LICENSE`, `docs/PUBLISHING.md`, `scripts/check-public-release.mjs`, `.gitattributes`). Toàn bộ tệp gốc, `dist/`, `out/`, `tests/artifacts/`, `tests/fixtures/face.y4m`, `node_modules/` vẫn còn nguyên trong thư mục gốc.
  - Chạy lại `npm run check:public` trên bản sao: OK — không phát hiện thông tin cá nhân / bí mật.
- File liên quan: thư mục bản sao `Protect privacy - GitHub` (94 tệp, ~8 MB) và thư mục gốc `Protect privacy` (giữ nguyên).
- Vấn đề gặp phải: lần trước đã chuẩn bị git/commit trực tiếp trong thư mục gốc và sửa một số tệp tài liệu ở đó; đã khắc phục bằng cách chuyển toàn bộ bản sạch sang thư mục riêng và hoàn nguyên thư mục gốc.
- Việc tiếp theo: `cd` vào thư mục bản sao, chạy `gh auth login` rồi `gh repo create privacy-guard --private --source=. --remote=origin --push` (xem `docs/PUBLISHING.md`).
