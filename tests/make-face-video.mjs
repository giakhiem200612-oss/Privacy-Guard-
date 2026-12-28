import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

// Video Y4M 640x480 từ một khuôn mặt trong ảnh mẫu face-api (chỉ dùng cho E2E camera giả).
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'node_modules/@vladmandic/face-api/demo/sample6.jpg')
const outDir = join(root, 'tests/fixtures')
mkdirSync(outDir, { recursive: true })
const W = 640
const H = 480
const { data, info } = await sharp(source)
  .extract({ left: 520, top: 230, width: 500, height: 375 })
  .resize(W, H, { fit: 'cover' })
  .removeAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true })

const yPlane = Buffer.alloc(W * H)
const uPlane = Buffer.alloc((W / 2) * (H / 2))
const vPlane = Buffer.alloc((W / 2) * (H / 2))
const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)))
const px = (x, y) => {
  const i = (y * info.width + x) * info.channels
  return [data[i], data[i + 1], data[i + 2]]
}
for (let y = 0; y < H; y += 1) {
  for (let x = 0; x < W; x += 1) {
    const [r, g, b] = px(x, y)
    yPlane[y * W + x] = clamp(16 + 0.257 * r + 0.504 * g + 0.098 * b)
  }
}
for (let y = 0; y < H; y += 2) {
  for (let x = 0; x < W; x += 2) {
    let r = 0, g = 0, b = 0
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const [pr, pg, pb] = px(x + dx, y + dy)
      r += pr / 4; g += pg / 4; b += pb / 4
    }
    const idx = (y / 2) * (W / 2) + x / 2
    uPlane[idx] = clamp(128 - 0.148 * r - 0.291 * g + 0.439 * b)
    vPlane[idx] = clamp(128 + 0.439 * r - 0.368 * g - 0.071 * b)
  }
}
const header = Buffer.from(`YUV4MPEG2 W${W} H${H} F30:1 Ip A1:1 C420jpeg\nFRAME\n`)
writeFileSync(join(outDir, 'face.y4m'), Buffer.concat([header, yPlane, uPlane, vPlane]))
console.log('Đã tạo tests/fixtures/face.y4m')

