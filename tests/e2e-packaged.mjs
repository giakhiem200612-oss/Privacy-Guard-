import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright-core'

// Kiểm thử bản đóng gói (dist/win-unpacked/Privacy Guard.exe) với hồ sơ tạm + camera giả.
const root = process.cwd()
const artifacts = join(root, 'tests/artifacts')
mkdirSync(artifacts, { recursive: true })
const appdata = mkdtempSync(join(tmpdir(), 'pg-packaged-'))
const env = { ...process.env, ELECTRON_ENABLE_LOGGING: '1' }
const args = [
  `--user-data-dir=${join(appdata, 'userData')}`,
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  `--use-file-for-fake-video-capture=${resolve(root, 'tests/fixtures/face.y4m')}`
]
const app = await electron.launch({
  executablePath: join(root, 'dist/win-unpacked/Privacy Guard.exe'),
  args,
  cwd: root,
  env
})
const errors = []
const check = (cond, message) => {
  console.log(cond ? '  ok  ' : ' FAIL ', message)
  if (!cond) errors.push(message)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const waitUntil = async (fn, timeout = 20000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await fn()) return true
    await sleep(200)
  }
  return false
}
const closeAll = async (code = 0) => {
  console.log('RESULT:', code === 0 ? 'PASS' : 'FAIL', JSON.stringify(errors))
  await app.close().catch(() => {})
  process.exit(code)
}
let dash = null
for (let i = 0; i < 150 && !dash; i += 1) {
  dash = app.windows().find((p) => p.url().includes('index.html')) || null
  if (!dash) await sleep(120)
}
check(!!dash, 'Dashboard ban dong goi mo')
if (!dash) await closeAll(1)
dash.on('pageerror', (e) => errors.push(`dash pageerror: ${e.message}`))
dash.on('console', (m) => {
  if (m.type() === 'error') errors.push(`dash console: ${m.text()}`)
})
await dash.waitForSelector('aside nav button', { timeout: 20000 })
const state = () => dash.evaluate(() => window.privacyGuard.getDashboardData())
await dash.evaluate(() => window.privacyGuard.updateSettings({ autoLockEnabled: false }))
const initial = await state()
check(initial.state.isPackaged, 'Chay o che do dong goi (app.isPackaged)')
check(initial.state.vaultAvailable, 'Kho ma hoa san sang tren ban dong goi')
check(!!initial.state.appVersion, `Phien ban: ${initial.state.appVersion}`)

console.log('== Mat khau + quet tien trinh (PowerShell tu resources) ==')
await dash.locator('aside button').filter({ hasText: 'Face Lock' }).click()
const packagedFaceText = await dash.locator('body').innerText()
check(packagedFaceText.includes('Chưa đặt mật khẩu'), 'Ban dong goi: chua dat mat khau')
check(!/Mật khẩu Windows/i.test(packagedFaceText.replace(/không dùng mật khẩu Windows/gi, '').replace(/khôi phục bằng mật khẩu Windows/gi, '')), 'Ban dong goi: khong con mat khau Windows')
await dash.evaluate(() => window.privacyGuard.setAppPassword({ newPassword: 'PackPass@123' }))
check(await waitUntil(async () => (await state()).state.hasAppPassword, 10000), 'Dat mat khau ung dung')
await dash.evaluate(() => window.privacyGuard.scanNow())
const scanned = await waitUntil(async () => {
  const s = (await state()).state.status
  return !s.processScanRunning && !s.cameraMicScanRunning && s.lastProcessScanAt !== null
}, 45000)
check(scanned, 'Quet tien trinh + camera/mic chay tren ban dong goi')
const afterScan = await state()
console.log('   lastProcessScanAt:', afterScan.state.status.lastProcessScanAt, '| alerts:', afterScan.state.activeAlerts.length)

console.log('== Dang ky khuon mat tren ban dong goi (model trong app.asar) ==')
await dash.locator('aside button').filter({ hasText: 'Face Lock' }).click()
await dash.getByRole('button', { name: 'Bắt đầu đăng ký', exact: true }).click()
const cap1 = dash.getByRole('button', { name: 'Chụp mẫu 1', exact: true })
check(await cap1.waitFor({ state: 'visible', timeout: 20000 }).then(() => true, () => false), 'Khung dang ky mo')
await waitUntil(async () => cap1.isEnabled().catch(() => false), 60000)
check(await cap1.isEnabled().catch(() => false), 'Camera + model cuc bo san sang')
await cap1.click({ timeout: 180000 })
const bodyText = () => dash.locator('body').innerText()
check(
  await waitUntil(async () => {
    const text = await bodyText()
    return text.includes('Đã chụp mẫu 1/3') || text.includes('Đã đủ 3 mẫu')
  }, 60000),
  'Chup mau 1/3'
)
for (const n of [2, 3]) {
  await sleep(900)
  const btn = dash.getByRole('button', { name: `Chụp mẫu ${n}`, exact: true })
  await waitUntil(async () => btn.isEnabled().catch(() => false), 20000)
  await btn.click({ timeout: 180000 })
  check(
    await waitUntil(async () => {
      const text = await bodyText()
      return n === 3 ? text.includes('Đã đủ 3 mẫu') : text.includes(`Đã chụp mẫu ${n}/3`)
    }, 60000),
    `Chup mau ${n}/3`
  )
}
await dash.getByRole('button', { name: 'Hoàn tất đăng ký', exact: true }).click()
check(await waitUntil(async () => (await state()).state.face.enrolled, 30000), 'Dang ky khuon mat thanh cong')
await dash.screenshot({ path: join(artifacts, 'packaged-01-enrolled.png') })

const findLock = async () => {
  for (let i = 0; i < 150; i += 1) {
    const found = app.windows().find((p) => p.url().includes('lock.html?primary=1'))
    if (found) return found
    await sleep(120)
  }
  return null
}

console.log('== Khoa bang khuon mat tren ban dong goi ==')
await dash.locator('aside button').filter({ hasText: 'Khóa ngay' }).first().click()
const lockA = await findLock()
check(!!lockA, 'Overlay khoa xuat hien')
console.log('   -- trong luc dang khoa: guardian chay + yeu cau thoat bi tu choi --')
check(await waitUntil(async () => (await state()).state.status.locked, 8000), 'Trang thai dang khoa (ban dong goi)')
check(await waitUntil(async () => (await state()).state.guardianActive, 8000), 'Guardian dang chay khi man hinh khoa (ban dong goi)')
const pkgMainPid = await app.evaluate(() => process.pid)
await Promise.race([app.evaluate(({ app: electronApp }) => electronApp.quit()).catch(() => undefined), sleep(1200)])
await sleep(1000)
let pkgMainAlive = true
try {
  process.kill(pkgMainPid, 0)
} catch (error) {
  pkgMainAlive = error.code === 'EPERM'
}
check(pkgMainAlive, 'app.quit() khi dang khoa khong lam thoat tien trinh chinh (ban dong goi)')
check((await state()).state.status.locked, 'Van dang khoa sau app.quit() (ban dong goi)')
check(await waitUntil(async () => !(await state()).state.status.locked, 45000), 'Tu mo khoa bang khuon mat')
await sleep(400)
check(!app.windows().some((p) => p.url().includes('lock.html?primary=1')), 'Overlay khoa da dong')

console.log('== Khoa bang mat khau + thoat ung dung tren ban dong goi ==')
await dash.evaluate(() => window.privacyGuard.updateSettings({ face: { enabled: false } }))
await sleep(300)
await dash.locator('aside button').filter({ hasText: 'Khóa ngay' }).first().click()
const lockB = await findLock()
check(!!lockB, 'Overlay khoa xuat hien (mat khau)')
if (lockB) {
  await lockB.locator('#lock-password').waitFor({ state: 'visible', timeout: 10000 })
  await lockB.locator('#lock-password').fill('sai-mat-khau')
  await lockB.locator('button[type=submit]').click()
  check(await lockB.locator('[role="alert"]').first().waitFor({ state: 'visible', timeout: 10000 }).then(() => true, () => false), 'Bao loi khi sai mat khau')
  await lockB.locator('#lock-password').fill('PackPass@123')
  await lockB.locator('button[type=submit]').click()
}
check(await waitUntil(async () => !(await state()).state.status.locked, 15000), 'Mo khoa bang mat khau ung dung')
await sleep(400)
await dash.evaluate(() => window.privacyGuard.updateSettings({ face: { enabled: false } }))
await dash.locator('aside button').filter({ hasText: 'Khóa ngay' }).first().click()
const lockC = await findLock()
check(!!lockC, 'Overlay khoa xuat hien (xac nhan thoat)')
if (lockC) {
  await lockC.locator('#lock-password').waitFor({ state: 'visible', timeout: 10000 })
  await lockC.getByRole('button', { name: 'Thoát Privacy Guard', exact: true }).click()
  await lockC.getByRole('heading', { name: 'Thoát Privacy Guard?' }).waitFor({ state: 'visible', timeout: 5000 })
  await lockC.locator('#lock-password').fill('PackPass@123')
  await lockC.locator('button[type=submit]').click()
}
let closed = await Promise.race([
  app.waitForEvent('close').then(() => 'closed'),
  sleep(12000).then(() => 'timeout')
])
check(closed === 'closed', 'Thoat hoan toan ung dung ban dong goi')
await closeAll(errors.length > 0 ? 1 : 0)
