import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron } from 'playwright-core'

const root = process.cwd()
const artifacts = join(root, 'tests/artifacts')
mkdirSync(artifacts, { recursive: true })
const appdata = mkdtempSync(join(tmpdir(), 'pg-e2e-'))
const env = { ...process.env, APPDATA: appdata, ELECTRON_ENABLE_LOGGING: '1', PRIVACY_GUARD_TEST_NO_LOCK: '1' }
const args = [
  '.',
  // Cách ly hoàn toàn dữ liệu thử nghiệm khỏi hồ sơ thật của người dùng.
  `--user-data-dir=${join(appdata, 'userData')}`,
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  `--use-file-for-fake-video-capture=${resolve(root, 'tests/fixtures/face.y4m')}`
]
const app = await electron.launch({ args, cwd: root, env })
const errors = []
const closeAll = async (code = 0) => {
  console.log('RESULT:', code === 0 ? 'PASS' : 'FAIL', JSON.stringify(errors))
  await app.close().catch(() => {})
  process.exit(code)
}
const check = (cond, message) => {
  console.log(cond ? '  ok  ' : ' FAIL ', message)
  if (!cond) errors.push(message)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const dash = await app.firstWindow()
dash.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
dash.on('console', (m) => {
  if (m.type() === 'error') errors.push(`console: ${m.text()}`)
})
await dash.waitForSelector('aside nav button')
await dash.evaluate(() => window.privacyGuard.updateSettings({ autoLockEnabled: false }))
const state = () => dash.evaluate(() => window.privacyGuard.getDashboardData())
const waitUntil = async (fn, timeout = 20000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if (await fn()) return true
    await sleep(200)
  }
  return false
}

console.log('== 1. Chua dat mat khau: Khong the khoa / Khong co mat khau Windows / giao dien khoa ==')
const findWindow = async (substr, timeout = 15000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    const found = app.windows().find((page) => page.url().includes(substr))
    if (found) return found
    await sleep(120)
  }
  return null
}
await dash.locator('aside button').filter({ hasText: 'Khóa ngay' }).first().click()
const body0 = await dash.locator('body').innerText()
check(body0.includes('Hãy đặt mật khẩu ứng dụng trước khi khóa màn hình'), 'Bao loi khi khoa ma chua dat mat khau')
check(!(await state()).state.status.locked, 'Khong vao trang thai khoa khi chua co mat khau')
await dash.locator('aside button').filter({ hasText: 'Face Lock' }).click()
const faceText = await dash.locator('body').innerText()
check(!/mật khẩu Windows/i.test(faceText.replace(/không dùng mật khẩu Windows/gi, '').replace(/khôi phục bằng mật khẩu Windows/gi, '')), 'Tab Face Lock khong con tuy chon/duong khoi phuc mat khau Windows')
check(faceText.includes('Chưa đặt mật khẩu'), 'Hien trang thai chua dat mat khau')

console.log('== 2. Dat mat khau ung dung qua UI ==')
await dash.locator('#face-new-password').fill('AppPass@123')
await dash.locator('#face-confirm-password').fill('AppPass@123')
await dash.getByRole('button', { name: 'Đặt mật khẩu', exact: true }).click()
check(await waitUntil(async () => (await state()).state.hasAppPassword), 'Dat mat khau ung dung thanh cong')
await dash.screenshot({ path: join(artifacts, 'e2e-01-password.png') })

console.log('== 2b. Chi mat khau ung dung: khong co che do Windows tren overlay ==')
await dash.evaluate(() => window.privacyGuard.updateSettings({ face: { enabled: false } }))
await dash.locator('aside button').filter({ hasText: 'Khóa ngay' }).first().click()
const lockW = await findWindow('lock.html?primary=1', 15000)
check(!!lockW, 'Overlay khoa xuat hien')
if (lockW) {
  await lockW.locator('#lock-password').waitFor({ state: 'visible', timeout: 10000 })
  const lockText = await lockW.locator('body').innerText()
  check(!/Windows/i.test(lockText), 'Overlay khoa khong con tuy chon mat khau Windows')
  await lockW.locator('#lock-password').fill('AppPass@123')
  await lockW.locator('button[type=submit]').click()
  check(await waitUntil(async () => !(await state()).state.status.locked, 15000), 'Mo khoa bang mat khau ung dung')
  check(await waitUntil(async () => !app.windows().some((p) => p.url().includes('lock.html?primary=1')), 8000), 'Overlay dong sau khi mo khoa')
}
await dash.evaluate(() => window.privacyGuard.updateSettings({ face: { enabled: true } }))

console.log('== 2. Dang ky khuon mat 3 mau bang camera gia ==')
await dash.locator('aside nav button').filter({ hasText: 'Face Lock' }).click()
await dash.getByRole('button', { name: 'Bắt đầu đăng ký', exact: true }).click()
const cap1 = dash.getByRole('button', { name: 'Chụp mẫu 1', exact: true })
check(await cap1.waitFor({ state: 'visible', timeout: 20000 }).then(() => true, () => false), 'Khung dang ky mo')
await waitUntil(async () => cap1.isEnabled().catch(() => false), 60000)
check(await cap1.isEnabled().catch(() => false), 'Camera + model san sang')
await sleep(1500)
await cap1.click()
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
  await btn.click()
  check(
    await waitUntil(async () => {
      const text = await bodyText()
      return n === 3 ? text.includes('Đã đủ 3 mẫu') : text.includes(`Đã chụp mẫu ${n}/3`)
    }, 60000),
    `Chup mau ${n}/3`
  )
}
await dash.screenshot({ path: join(artifacts, 'e2e-02-samples.png') })
await dash.getByRole('button', { name: 'Hoàn tất đăng ký', exact: true }).click()
check(await waitUntil(async () => (await state()).state.face.enrolled, 30000), 'Dang ky khuon mat thanh cong')
check((await state()).state.settings.face.enabled, 'Face Lock tu bat sau dang ky')
await dash.screenshot({ path: join(artifacts, 'e2e-03-enrolled.png') })

const watchErrors = (page, tag) => {
  page.on('pageerror', (e) => errors.push(`${tag} pageerror: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${tag} console: ${m.text()}`)
  })
}

console.log('== 3. Khoa ngay -> overlay -> tu mo khoa bang khuon mat ==')
await dash.locator('aside button').filter({ hasText: 'Khóa ngay' }).first().click()
const lockA = await findWindow('lock.html?primary=1', 15000)
check(!!lockA, 'Overlay khoa chinh xuat hien')
if (lockA) {
  watchErrors(lockA, 'lockA')
  await lockA.screenshot({ path: join(artifacts, 'e2e-04-lock-face.png') }).catch(() => {})
}
check(await waitUntil(async () => (await state()).state.status.locked, 8000), 'Trang thai da chuyen sang dang khoa')
check(await waitUntil(async () => !(await state()).state.status.locked, 40000), 'Tu mo khoa bang khuon mat')
check(await waitUntil(async () => !app.windows().some((p) => p.url().includes('lock.html?primary=1')), 8000), 'Overlay khoa dong sau khi mo khoa')
await sleep(500)
await dash.screenshot({ path: join(artifacts, 'e2e-05-after-face-unlock.png') })

console.log('== 4. Khoa lai (tat Face Lock) -> sai mat khau -> dung mat khau ung dung ==')
await dash.evaluate(() => window.privacyGuard.updateSettings({ face: { enabled: false } }))
check(!(await state()).state.settings.face.enabled, 'Da tat Face Lock de kiem thu mat khau')
await dash.locator('aside button').filter({ hasText: 'Khóa ngay' }).first().click()
const lockB = await findWindow('lock.html?primary=1', 15000)
check(!!lockB, 'Overlay khoa xuat hien (che do mat khau)')
if (lockB) {
  watchErrors(lockB, 'lockB')
  await lockB.locator('#lock-password').waitFor({ state: 'visible', timeout: 10000 })
  await sleep(400)
  check(!(await lockB.getByRole('button', { name: 'Thoát khẩn cấp' }).isVisible().catch(() => false)), 'Khong hien nut thoat khan cap khi con mat khau')
  await lockB.screenshot({ path: join(artifacts, 'e2e-06-lock-password.png') })
  await lockB.locator('#lock-password').fill('SaiMatKhau!1')
  await lockB.locator('button[type=submit]').click()
  const alert = lockB.locator('[role="alert"]')
  check(await alert.first().waitFor({ state: 'visible', timeout: 10000 }).then(() => true, () => false), 'Bao loi khi sai mat khau')
  console.log('   alert:', (await alert.first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 160))
  await lockB.screenshot({ path: join(artifacts, 'e2e-07-wrong-password.png') })
  check((await state()).state.status.locked, 'Van dang khoa sau khi nhap sai')
  await lockB.locator('#lock-password').fill('AppPass@123')
  await lockB.locator('button[type=submit]').click()
}
check(await waitUntil(async () => !(await state()).state.status.locked, 15000), 'Mo khoa bang mat khau ung dung')
check(await waitUntil(async () => !app.windows().some((p) => p.url().includes('lock.html?primary=1')), 8000), 'Overlay khoa dong sau khi nhap mat khau')
await dash.evaluate(() => window.privacyGuard.updateSettings({ face: { enabled: true } }))
check((await state()).state.settings.face.enabled, 'Da bat lai Face Lock')

console.log('== 5. Kiem tra luong "Thoat Privacy Guard" (huy roi mo khoa) ==')
await dash.evaluate(() => window.privacyGuard.updateSettings({ face: { enabled: false } }))
await dash.locator('aside button').filter({ hasText: 'Khóa ngay' }).first().click()
const lockC = await findWindow('lock.html?primary=1', 15000)
check(!!lockC, 'Overlay khoa xuat hien lan 2')
if (lockC) {
  watchErrors(lockC, 'lockC')
  await lockC.locator('#lock-password').waitFor({ state: 'visible', timeout: 10000 })
  await lockC.getByRole('button', { name: 'Thoát Privacy Guard', exact: true }).click()
  check(await lockC.getByRole('heading', { name: 'Thoát Privacy Guard?' }).waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false), 'Man hinh xac nhan thoat')
  await sleep(300)
  await lockC.screenshot({ path: join(artifacts, 'e2e-08-exit-confirm.png') })
  await lockC.getByRole('button', { name: 'Quay lại màn hình khóa', exact: true }).click()
  check(await lockC.getByRole('heading', { name: 'Chào mừng trở lại' }).waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false), 'Huy thoat quay ve man hinh khoa')
  check((await state()).state.status.locked, 'Van dang khoa sau khi huy thoat')
  await lockC.locator('#lock-password').fill('AppPass@123')
  await lockC.locator('button[type=submit]').click()
}
check(await waitUntil(async () => !(await state()).state.status.locked, 15000), 'Mo khoa sau khi huy thoat')
await dash.evaluate(() => window.privacyGuard.updateSettings({ face: { enabled: true } }))

console.log('== 6. Whitelist qua UI ==')
await dash.locator('aside nav button').filter({ hasText: 'Whitelist' }).click()
const nameInput = dash.locator('#whitelist-name')
const sensAdd = dash.getByRole('switch', { name: 'Đánh dấu ứng dụng nhạy cảm' })
await nameInput.fill('explorer.exe')
await sleep(150)
check(await sensAdd.isDisabled(), 'Khong the danh dau tien trinh he thong la nhay cam')
await nameInput.fill('notepad')
await sleep(150)
check(await sensAdd.isEnabled(), 'Co the danh dau ung dung thuong la nhay cam')
await sensAdd.click()
await dash.getByRole('button', { name: 'Thêm vào whitelist', exact: true }).click()
check(
  await waitUntil(async () => (await state()).state.settings.whitelist.some((e) => e.name === 'notepad.exe' && e.sensitive), 8000),
  'Them notepad.exe (nhay cam) vao whitelist'
)
await nameInput.fill('mspaint.exe')
await dash.getByRole('button', { name: 'Thêm vào whitelist', exact: true }).click()
check(
  await waitUntil(async () => (await state()).state.settings.whitelist.some((e) => e.name === 'mspaint.exe' && !e.sensitive), 8000),
  'Them mspaint.exe (khong nhay cam) vao whitelist'
)
const closeToggle = dash.getByRole('switch', { name: 'Đóng ứng dụng nhạy cảm sau N lần nhập sai mật khẩu' })
check((await closeToggle.getAttribute('aria-checked')) === 'false', 'Co che dong ung dung nhay cam mac dinh TAT')
await closeToggle.click()
check(await waitUntil(async () => (await state()).state.settings.lock.closeSensitiveOnFailEnabled, 6000), 'Bat duoc co che dong ung dung nhay cam')
await closeToggle.click()
check(await waitUntil(async () => !(await state()).state.settings.lock.closeSensitiveOnFailEnabled, 6000), 'Tat lai duoc co che')
await dash.getByRole('switch', { name: 'Đánh dấu mspaint.exe là nhạy cảm' }).click()
check(await waitUntil(async () => (await state()).state.settings.whitelist.some((e) => e.name === 'mspaint.exe' && e.sensitive), 6000), 'Bat nhan cho mspaint.exe')
await dash.getByRole('button', { name: 'Xoá notepad.exe khỏi whitelist' }).click()
check(await waitUntil(async () => !(await state()).state.settings.whitelist.some((e) => e.name === 'notepad.exe'), 6000), 'Xoa notepad.exe khoi whitelist')
await sleep(300)
await dash.screenshot({ path: join(artifacts, 'e2e-09-whitelist.png') })

console.log('== 7. Khoi dong lai ung dung -> kiem tra luu tru ==')
await app.close().catch(() => {})
const app2 = await electron.launch({ args, cwd: root, env })
let dash2 = null
for (let i = 0; i < 150 && !dash2; i += 1) {
  // Khi khởi động lại, cửa sổ scanner ẩn có thể được tạo trước dashboard.
  dash2 = app2.windows().find((p) => p.url().includes('index.html')) || null
  if (!dash2) await sleep(120)
}
check(!!dash2, 'Dashboard mo sau khi khoi dong lai')
if (!dash2) {
  console.log('WINDOWS:', app2.windows().map((p) => p.url()))
  await app2.close().catch(() => {})
  await closeAll(1)
}
dash2.on('pageerror', (e) => errors.push(`dash2 pageerror: ${e.message}`))
dash2.on('console', (m) => {
  if (m.type() === 'error') errors.push(`dash2 console: ${m.text()}`)
})
await dash2.waitForSelector('aside nav button')
const state2 = () => dash2.evaluate(() => window.privacyGuard.getDashboardData())
const snap2 = await state2()
check(snap2.state.hasAppPassword, 'Mat khau ung dung duoc giu sau khi khoi dong lai')
check(snap2.state.face.enrolled, 'Du lieu khuon mat duoc giu sau khi khoi dong lai')
check(snap2.state.settings.whitelist.some((e) => e.name === 'mspaint.exe' && e.sensitive), 'Whitelist duoc giu sau khi khoi dong lai')
check((await state2()).state.status.locked === false, 'Khong tu khoa ngay sau khi khoi dong lai')
await dash2.evaluate(() => window.privacyGuard.updateSettings({ autoLockEnabled: false, face: { enabled: false } }))

console.log('== 8. Thoat Privacy Guard tu overlay sau khi xac nhan mat khau ==')
await sleep(300)
await dash2.locator('aside button').filter({ hasText: 'Khóa ngay' }).first().click()
let lockD = null
for (let i = 0; i < 120 && !lockD; i += 1) {
  lockD = app2.windows().find((p) => p.url().includes('lock.html?primary=1')) || null
  if (!lockD) await sleep(120)
}
check(!!lockD, 'Overlay khoa xuat hien sau khi khoi dong lai')
if (lockD) {
  await lockD.locator('#lock-password').waitFor({ state: 'visible', timeout: 10000 })
  await lockD.getByRole('button', { name: 'Thoát Privacy Guard', exact: true }).click()
  await lockD.getByRole('heading', { name: 'Thoát Privacy Guard?' }).waitFor({ state: 'visible', timeout: 5000 })
  await sleep(250)
  await lockD.locator('#lock-password').fill('AppPass@123')
  await lockD.locator('button[type=submit]').click()
}
const closed = await Promise.race([
  app2.waitForEvent('close').then(() => 'closed'),
  sleep(12000).then(() => 'timeout')
])
check(closed === 'closed', 'Thoat Privacy Guard sau khi xac nhan mat khau')
if (closed !== 'closed') await app2.close().catch(() => {})
await closeAll(errors.length > 0 ? 1 : 0)
