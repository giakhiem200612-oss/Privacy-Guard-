# Đưa mã nguồn Privacy Guard lên GitHub an toàn

Tài liệu này hướng dẫn đưa mã nguồn lên GitHub mà **không lộ thông tin cá nhân** (tên tài khoản Windows, đường dẫn máy, email thật, ảnh chụp màn hình, log kiểm thử, dữ liệu người dùng…).

> Chỉ đưa **mã nguồn** lên GitHub. Không bao giờ commit `node_modules/`, `out/`, `dist/`, `tests/artifacts/`, `tests/fixtures/*.y4m`, `.env`, thư mục `vault/`, `settings.json`, `activity.json`, `lock-state.json`, `guardian.log`, `update.lock`.
> Các tệp này đã nằm trong `.gitignore`; nếu lỡ bị force-add, `npm run check:public` sẽ báo lỗi.

## 1. Chuẩn bị (chỉ làm một lần)

### 1.1. Lệnh `git` trên máy này

Máy hiện tại có một tệp rỗng `C:\Windows\System32\git` che mất `git.exe` thật trong PATH. Trong PowerShell hãy dùng đường dẫn đầy đủ (hoặc dùng **Git Bash**):

```powershell
$git = 'C:\Program Files\Git\cmd\git.exe'
& $git --version
```

Các lệnh bên dưới đều viết dạng `& $git ...`; nếu bạn dùng Git Bash hoặc `git` chạy bình thường thì thay bằng `git`.

### 1.2. Danh tính commit — chỉ dùng email noreply

Email trong commit sẽ công khai vĩnh viễn. Kiểm tra cấu hình hiện tại:

```powershell
& $git config --global user.name
& $git config --global user.email
```

Yêu cầu: `user.email` phải có dạng `...@users.noreply.github.com` (GitHub noreply), **không dùng email thật**. Nếu chưa đúng, vào GitHub → **Settings → Emails → Keep my email addresses private**, rồi đặt lại:

```powershell
& $git config --global user.email "<ID>+<username>@users.noreply.github.com"
```

(Máy này đã cấu hình sẵn đúng dạng noreply — không cần sửa.)

Script `npm run check:public` sẽ từ chối nếu `user.email` không phải noreply.

### 1.3. Đăng nhập GitHub CLI (`gh`)

Máy đã cài `gh` nhưng chưa đăng nhập:

```powershell
gh auth login
```

Chọn: `GitHub.com` → `HTTPS` → `Login with a web browser` (hoặc dán token một lần khi được hỏi; token được lưu trong Windows Credential Manager, **không** đưa vào tệp hay URL remote). Sau đó kiểm tra:

```powershell
gh auth status
```

Không cần tạo file chứa token, không đặt token trong `.env`, không nhúng vào remote URL.

## 2. Đẩy lần đầu lên GitHub

Repo local đã được khởi tạo sẵn trên nhánh `main`. Trước khi đẩy, luôn chạy kiểm tra an toàn:

```powershell
npm run check:public
& $git status --short
& $git log -1 --format="%an <%ae>"
```

`check:public` phải báo **OK**. Script sẽ quét: đường dẫn `C:\Users\<tên>...`, email, token/khóa bí mật, tên tài khoản Windows/tên máy hiện tại, và chặn các thư mục/tệp không được commit.

### Cách A — dùng `gh` (khuyến nghị)

```powershell
# Nên tạo private trước để xem lại trên GitHub, khi ổn mới đổi sang public
gh repo create privacy-guard --private --source=. --remote=origin --push
```

Muốn công khai ngay: đổi `--private` thành `--public`. Nếu muốn repo public sau khi xem lại: vào GitHub → repo → **Settings → General → Change repository visibility → Change to public**.

Tên repo có thể đổi tuỳ ý (`privacy-guard`, `Privacy-Guard`…).

### Cách B — tạo repo thủ công trên github.com

1. Vào <https://github.com/new>, đặt tên repo, chọn **Public/Private**.
2. **Không** tích *Add a README*, *Add .gitignore*, *Choose a license* (để repo trống, tránh xung đột commit đầu tiên).
3. Chạy:

```powershell
& $git remote add origin https://github.com/<username>/<repo>.git
& $git push -u origin main
```

Khi được hỏi mật khẩu, dùng trình quản lý thông tin đăng nhập của Git (browser hoặc Personal Access Token nhập một lần) — không đưa token vào URL.

Sau khi push thành công, có thể bật thêm trong **Settings → Code security**: Secret scanning, Push protection, Dependabot alerts.

## 3. Cập nhật phiên bản mới (quy trình mỗi lần sửa code)

```powershell
# 1) Sửa code, chạy kiểm thử
npm run typecheck
npm test

# 2) Kiểm tra an toàn trước khi commit
npm run check:public

# 3) Xem lại thay đổi và commit
& $git status --short
& $git add -A
& $git diff --cached --stat
& $git commit -m "Privacy Guard 1.2.0: mô tả ngắn thay đổi"
& $git push
```

Khi tăng phiên bản: sửa `version` trong `package.json`, cập nhật `README.md` và `nhiemvu.md`, chạy `npm run dist` (installer nằm trong `dist/`, **không** commit), rồi có thể đính kèm installer vào GitHub Releases:

```powershell
gh release create v1.2.0 "dist/Privacy-Guard-Setup-1.2.0.exe" --title "Privacy Guard 1.2.0" --notes "Mô tả thay đổi"
```

- Chỉ đính kèm installer đã build sạch; không đính kèm log build, ảnh chụp kiểm thử hay thư mục `dist/win-unpacked`.
- Installer chưa ký số có thể khiến SmartScreen cảnh báo "Unknown publisher" — ghi rõ trong ghi chú release.

## 4. Nếu lỡ đưa thông tin nhạy cảm lên GitHub

- **Chưa push:** gỡ khỏi index (`git restore --staged <file>` hoặc `git reset --soft HEAD~1`), thêm vào `.gitignore`, chạy lại `check:public` rồi commit lại.
- **Đã push:** coi như dữ liệu đã bị lộ công khai. Việc xoá trong commit mới là **không đủ** (vẫn còn trong lịch sử, fork, cache).
  1. Thu hồi/đổi ngay khoá bí mật, mật khẩu, token liên quan.
  2. Xoá khỏi toàn bộ lịch sử bằng `git filter-repo` hoặc BFG Repo-Cleaner, sau đó `git push --force`.
  3. Nhờ GitHub Support xoá cache nếu repo đã public lâu; chấp nhận rằng bản sao/fork cũ có thể vẫn còn.

## 5. Checklist trước khi bấm push

- [ ] `npm run check:public` báo **OK**.
- [ ] `git ls-files` không có `dist/`, `out/`, `node_modules/`, `tests/artifacts/`, `tests/fixtures/*.y4m`, `.env`, `*.log`, dữ liệu người dùng.
- [ ] `git log -1 --format="%an <%ae>"` dùng email noreply.
- [ ] Đã xem lại `README.md`, `nhiemvu.md` và tài liệu: không có tên thật, tên máy, đường dẫn `C:\Users\<tên bạn>...`.
- [ ] Remote không chứa token/mật khẩu.
- [ ] Hiểu rằng với repo **public**, tên tài khoản GitHub của chủ repo và lịch sử commit là công khai — nếu muốn ẩn danh hoàn toàn, hãy dùng tài khoản GitHub riêng và danh tính commit trung tính (ví dụ `Privacy Guard <privacy-guard@users.noreply.github.com>`).

## 6. Vì sao không sợ lộ dữ liệu người dùng?

- Ứng dụng chỉ lưu dữ liệu thật trong `%APPDATA%\Privacy Guard` (ngoài thư mục dự án) — không nằm trong repo.
- `tests/artifacts/` (ảnh chụp màn hình, log kiểm thử có đường dẫn máy và tên tiến trình) đã được `.gitignore` loại bỏ.
- `tests/fixtures/face.y4m` được tạo từ ảnh mẫu của gói `@vladmandic/face-api` bằng `node tests/make-face-video.mjs`; không commit video/ảnh vào repo.
- Không có API key, email hay mật khẩu thật trong mã nguồn; mật khẩu ứng dụng/khuôn mặt được mã hoá trong vault nằm ở `%APPDATA%`, ngoài repo.
