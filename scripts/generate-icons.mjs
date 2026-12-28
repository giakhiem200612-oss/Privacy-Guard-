import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import pngToIco from 'png-to-ico'

// Sinh bộ icon PNG/ICO cho app và tray từ SVG. Chạy lại bằng: npm run icons
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = resolve(root, 'resources/icons')
await mkdir(outDir, { recursive: true })

const appIconSvg = `
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0B1D26"/>
      <stop offset="0.55" stop-color="#0F3D3E"/>
      <stop offset="1" stop-color="#0D9488"/>
    </linearGradient>
    <linearGradient id="shield" x1="0.2" y1="0" x2="0.8" y2="1">
      <stop offset="0" stop-color="#F8FFFD"/>
      <stop offset="1" stop-color="#A7F3E4"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.25" cy="0.15" r="0.9">
      <stop offset="0" stop-color="#5EEAD4" stop-opacity="0.55"/>
      <stop offset="1" stop-color="#5EEAD4" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" rx="116" fill="url(#bg)"/>
  <rect width="512" height="512" rx="116" fill="url(#glow)"/>
  <path d="M256 78 L414 140 V262 C414 352 348 422 256 446 C164 422 98 352 98 262 V140 Z" fill="url(#shield)"/>
  <path d="M256 108 L386 159 V260 C386 335 332 393 256 414 C180 393 126 335 126 260 V159 Z" fill="none" stroke="#0F766E" stroke-opacity="0.28" stroke-width="10"/>
  <circle cx="256" cy="232" r="46" fill="#0B2B2C"/>
  <path d="M235 264 H277 L268 352 Q266 370 254 370 Q243 370 241 352 Z" fill="#0B2B2C"/>
  <path d="M200 320 C188 294 196 262 222 246" fill="none" stroke="#0D9488" stroke-width="14" stroke-linecap="round" opacity="0.55"/>
  <path d="M312 320 C324 294 316 262 290 246" fill="none" stroke="#0D9488" stroke-width="14" stroke-linecap="round" opacity="0.55"/>
</svg>`

const traySvg = (accent, mark) => `
<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <path d="M32 5 L55 14 V33 C55 46.5 45.5 55.5 32 60 C18.5 55.5 9 46.5 9 33 V14 Z" fill="${accent}"/>
  ${mark}
</svg>`

const trayActive = traySvg(
  '#14B8A6',
  `<circle cx="32" cy="27" r="6.2" fill="#062A2B"/><path d="M29.2 31.5 H34.8 L33.9 45 Q33.6 47.6 32 47.6 Q30.4 47.6 30.1 45 Z" fill="#062A2B"/>`
)
const trayPaused = traySvg(
  '#8A9AA3',
  `<rect x="23" y="21" width="6.5" height="22" rx="2.2" fill="#0B1D26"/><rect x="34.5" y="21" width="6.5" height="22" rx="2.2" fill="#0B1D26"/>`
)
const trayAlert = traySvg(
  '#F59E0B',
  `<rect x="28.8" y="16" width="6.4" height="20" rx="3.2" fill="#2A1A02"/><circle cx="32" cy="43.5" r="3.8" fill="#2A1A02"/>`
)

async function png(svg, size, file) {
  await sharp(Buffer.from(svg)).resize(size, size).png().toFile(resolve(outDir, file))
}

await png(appIconSvg, 512, 'icon.png')
await png(appIconSvg, 256, 'icon-256.png')
await png(trayActive, 32, 'tray-active.png')
await png(trayPaused, 32, 'tray-paused.png')
await png(trayAlert, 32, 'tray-alert.png')
await png(trayActive, 64, 'tray-active@2x.png')

// ICO gồm nhiều kích thước để Windows hiển thị đẹp ở taskbar, explorer, shortcut.
const icoSizes = [16, 24, 32, 48, 64, 128, 256]
const icoBuffers = await Promise.all(
  icoSizes.map((size) => sharp(Buffer.from(appIconSvg)).resize(size, size).png().toBuffer())
)
await writeFile(resolve(outDir, 'icon.ico'), await pngToIco(icoBuffers))
await writeFile(resolve(outDir, 'icon.svg'), appIconSvg)

console.log('Đã tạo icon trong', outDir)
