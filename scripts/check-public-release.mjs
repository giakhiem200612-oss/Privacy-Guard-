#!/usr/bin/env node
// Kiểm tra an toàn trước khi đưa mã nguồn Privacy Guard lên GitHub.
// Chạy: npm run check:public   (hoặc: node scripts/check-public-release.mjs)
//
// Script chỉ ĐỌC: liệt kê các tệp sẽ được git đưa lên (tracked + chưa track nhưng không bị .gitignore),
// rồi tìm đường dẫn chứa tên người dùng Windows, email, khoá bí mật, tên tài khoản/máy cục bộ,
// đồng thời chặn các thư mục/tệp không bao giờ được commit (artifacts, dist, .env, fixture video...).
// Nếu phát hiện vấn đề, script in ra tệp + số dòng và thoát với mã 1.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { hostname, userInfo } from 'node:os'
import { extname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const issues = []

function runGit(args) {
  const candidates = [
    process.env.GIT_BIN,
    'C:\\Program Files\\Git\\cmd\\git.exe',
    'C:\\Program Files\\Git\\bin\\git.exe',
    'git'
  ].filter(Boolean)
  let lastError = null
  for (const exe of candidates) {
    try {
      return execFileSync(exe, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    } catch (error) {
      lastError = error
    }
  }
  throw lastError ?? new Error('Không tìm thấy git')
}

function listCandidateFiles() {
  try {
    const out = runGit(['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
    return out
      .split('\0')
      .filter(Boolean)
      .filter((file) => existsSync(join(root, file)))
      .map((file) => file.split('\\').join('/'))
  } catch (error) {
    console.error('Không đọc được danh sách tệp từ git. Hãy chắc chắn đã chạy script trong thư mục dự án đã `git init`.')
    console.error(String(error.stderr || error.message).trim().split('\n')[0])
    process.exit(2)
  }
}

const files = [...new Set(listCandidateFiles())].sort()

// ---------------------------------------------------------------------------
// 1. Tệp / thư mục không bao giờ được đưa lên GitHub
// ---------------------------------------------------------------------------
const forbiddenPaths = [
  {
    re: /^(node_modules|out|dist|tests\/artifacts|coverage|\.vite)\//,
    why: 'thư mục phụ thuộc / build / ảnh chụp & log kiểm thử'
  },
  {
    re: /(^|\/)\.env(\.|$)/,
    why: 'tệp .env có thể chứa khoá bí mật'
  },
  {
    re: /\.(log|tmp|y4m|exe|msi|blockmap|pem|key|pfx|p12|crt|cer|tsbuildinfo)$/i,
    why: 'tệp log / video test / chứng chỉ / build không được commit'
  },
  {
    re: /(^|\/)(vault|settings\.json|activity\.json|lock-state\.json|guardian\.log|update\.lock)(\/|$)/,
    why: 'dữ liệu cục bộ của người dùng'
  }
]
for (const file of files) {
  for (const rule of forbiddenPaths) {
    if (rule.re.test(file)) {
      issues.push({ file, line: 0, text: '', why: `không được đưa lên GitHub (${rule.why})` })
    }
  }
  const size = statSync(join(root, file)).size
  if (size > 10 * 1024 * 1024) {
    issues.push({ file, line: 0, text: `${(size / 1024 / 1024).toFixed(1)} MB`, why: 'tệp quá lớn (> 10 MB) — kiểm tra lại có phải binary/build không' })
  }
}

// ---------------------------------------------------------------------------
// 2. Quét nội dung văn bản
// ---------------------------------------------------------------------------
const allowEmail = /@(users\.noreply\.github\.com|noreply\.github\.com|example\.(com|org))$/i
const contentRules = [
  {
    name: 'đường dẫn hồ sơ người dùng Windows',
    re: /[A-Za-z]:[\\/]+Users[\\/]+(?!<|%|\$|\.)[^\\/\s"'`<>]+/gi
  },
  {
    name: 'đường dẫn thư mục home (Linux/macOS)',
    re: /(?:^|[\s"'`(])\/(?:home|Users)\/(?!<|%|\$|\.)[A-Za-z0-9._-]+\//g
  },
  {
    name: 'địa chỉ email',
    re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g,
    accept: (match) => {
      if (allowEmail.test(match)) return true
      // Bỏ qua tên tệp có ký tự @ như ảnh @2x: đuôi tệp không phải TLD
      const tld = match.split('.').pop().toLowerCase()
      return ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico', 'json', 'js', 'ts', 'tsx', 'css', 'html', 'md', 'txt', 'exe', 'dll', 'bin', 'log', 'y4m', 'map', 'woff', 'woff2', 'ttf'].includes(tld)
    }
  },
  {
    name: 'khoá / token bí mật',
    re: /\b(?:ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-[A-Za-z0-9_-]{24,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})\b|-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g
  }
]

// Tên tài khoản Windows / tên máy cục bộ: nếu vô tình lọt vào tài liệu/log thì cảnh báo.
const commonNames = new Set([
  'user', 'users', 'admin', 'administrator', 'runner', 'runneradmin', 'root', 'home', 'pc',
  'windows', 'win', 'guest', 'test', 'tester', 'owner', 'default', 'ubuntu', 'codespace'
])
const localWords = new Set()
try {
  const user = userInfo().username.trim().toLowerCase()
  if (user.length >= 4 && !commonNames.has(user)) localWords.add(user)
} catch {
  // bỏ qua
}
try {
  const host = hostname().trim().toLowerCase()
  if (host.length >= 5 && !commonNames.has(host)) localWords.add(host)
} catch {
  // bỏ qua
}

const binaryExt = new Set([
  '.png', '.jpg', '.jpeg', '.ico', '.webp', '.gif', '.woff', '.woff2', '.ttf', '.otf', '.eot',
  '.bin', '.wasm', '.y4m', '.exe', '.dll', '.zip', '.gz', '.7z', '.pdf'
])

let scanned = 0
for (const file of files) {
  const abs = join(root, ...file.split('/'))
  const stat = statSync(abs)
  if (stat.size > 1.5 * 1024 * 1024) continue
  if (binaryExt.has(extname(file).toLowerCase())) continue
  let text
  try {
    text = readFileSync(abs, 'utf8')
  } catch {
    continue
  }
  if (text.includes('\u0000')) continue
  scanned += 1
  const lines = text.split(/\r?\n/)
  const lower = text.toLowerCase()
  for (const word of localWords) {
    if (lower.includes(word)) {
      const lineNo = lines.findIndex((line) => line.toLowerCase().includes(word)) + 1
      issues.push({ file, line: lineNo, text: lines[lineNo - 1]?.trim() ?? '', why: `chứa tên tài khoản/máy cục bộ ("${word}")` })
    }
  }
  for (const rule of contentRules) {
    // package-lock.json có metadata email công khai của maintainer npm — không phải email cá nhân của bạn
    if (file === 'package-lock.json' && rule.name === 'địa chỉ email') continue
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      rule.re.lastIndex = 0
      let match
      while ((match = rule.re.exec(line)) !== null) {
        if (rule.accept && rule.accept(match[0])) continue
        issues.push({ file, line: i + 1, text: line.trim(), why: `có ${rule.name}: ${match[0].slice(0, 60)}` })
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 3. Danh tính commit & remote không chứa thông tin nhạy cảm
// ---------------------------------------------------------------------------
try {
  const email = runGit(['config', 'user.email']).trim()
  if (!email) {
    issues.push({ file: '.git/config', line: 0, text: '', why: 'chưa cấu hình user.email — hãy dùng email noreply của GitHub' })
  } else if (!/@users\.noreply\.github\.com$/i.test(email)) {
    issues.push({ file: '.git/config', line: 0, text: email, why: 'user.email không phải địa chỉ noreply của GitHub (có thể lộ email thật trong lịch sử commit)' })
  }
} catch {
  issues.push({ file: '.git/config', line: 0, text: '', why: 'không đọc được git config user.email' })
}
try {
  const remote = runGit(['remote', 'get-url', 'origin']).trim()
  if (/\/\/[^/@\s]+:[^/@\s]+@/.test(remote) || /(ghp_|github_pat_)/.test(remote)) {
    issues.push({ file: '.git/config', line: 0, text: '', why: 'remote origin đang chứa token/mật khẩu — hãy xoá và dùng credential manager hoặc gh auth login' })
  }
} catch {
  // chưa có remote: bình thường trước lần push đầu tiên
}

// ---------------------------------------------------------------------------
// Kết quả
// ---------------------------------------------------------------------------
const unique = [...new Map(issues.map((item) => [`${item.file}:${item.line}:${item.why}`, item])).values()]
if (unique.length > 0) {
  console.error(`\n[check:public] PHÁT HIỆN ${unique.length} VẤN ĐỀ — CHƯA AN TOÀN ĐỂ PUSH:\n`)
  for (const item of unique) {
    const snippet = item.text ? ` — ${item.text.slice(0, 140)}` : ''
    console.error(`  - ${item.file}${item.line ? `:${item.line}` : ''}: ${item.why}${snippet}`)
  }
  console.error('\nHãy sửa các mục trên (hoặc bổ sung vào .gitignore nếu là tệp cục bộ) rồi chạy lại `npm run check:public`.')
  process.exit(1)
}

console.log(`[check:public] OK — ${files.length} tệp sẽ đưa lên GitHub (${scanned} tệp văn bản đã quét), không phát hiện thông tin cá nhân / bí mật.`)
console.log('[check:public] Lưu ý: script chỉ kiểm tra tự động các mẫu phổ biến; hãy xem lại `git status` và nội dung tài liệu trước khi push.')
