// Dọn các installer cũ trong dist/ TRƯỚC khi electron-builder đóng gói bản mới.
// Giữ lại đúng installer của phiên bản hiện tại trong package.json (và các tệp .blockmap của nó),
// xoá các bản Privacy-Guard-Setup-*.exe cũ hơn để người dùng không cài nhầm bản cũ.
// Lưu ý: electron-builder cũng tự gỡ bản cài cũ trên máy khi chạy installer mới (xem build/installer.nsh).
import { existsSync, readdirSync, readFileSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const current = `Privacy-Guard-Setup-${pkg.version}.exe`
const keep = new Set([current, `${current}.blockmap`])

if (!existsSync(dist)) {
  console.log('[prune-dist] chưa có thư mục dist/ — bỏ qua.')
  process.exit(0)
}

let removed = 0
for (const name of readdirSync(dist)) {
  if (!name.startsWith('Privacy-Guard-Setup-')) continue
  if (keep.has(name)) continue
  if (!/\.(exe|blockmap)$/i.test(name)) continue
  try {
    unlinkSync(join(dist, name))
    removed += 1
    console.log(`[prune-dist] đã xoá installer cũ: ${name}`)
  } catch (error) {
    console.warn(`[prune-dist] không xoá được ${name}: ${error.message}`)
  }
}
if (removed === 0) console.log(`[prune-dist] không có installer cũ cần xoá (giữ ${current}).`)
