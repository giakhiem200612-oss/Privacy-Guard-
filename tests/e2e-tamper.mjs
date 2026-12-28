import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron } from 'playwright-core'

// Kiểm thử "chống tắt" khi đang khóa (bản dev):
// - Gọi app.quit() khi đang khóa bị hoãn lại (không thoát được).
// - Tắt tiến trình canh gác (guardian) → tiến trình chính tự sinh lại guardian.
// - Tắt ngang tiến trình chính (SIGKILL) → guardian khởi động lại app, app đọc lock-state.json
//   và mở lại màn hình khóa (có ghi nhật ký "Đã khôi phục màn hình khóa").
// Lưu ý: PRIVACY_GUARD_TEST_NO_LOCK=1 chỉ có tác dụng ở bản dev để không khóa phiên Windows thật
// trong lúc chạy kiểm thử tự động; bản đóng gói luôn gọi LockWorkStation.
const root = process.cwd()
const appdata = mkdtempSync(join(tmpdir(), 'pg-tamper-'))
const userData = join(appdata, 'userData')
const lockStatePath = join(userData, 'lock-state.json')
const guardianLog = join(userData, 'guardian.log')
const activityPath = join(userData, 'activity.json')
const env = { ...process.env, PRIVACY_GUARD_TEST_NO_LOCK: '1' }
const args = ['.', `--user-data-dir=${userData}`]
const errors = []
let app = await electron.launch({ args, cwd: root, env })
const check = (cond, message) => {
  console.log(cond ? '  ok  ' : ' FAIL ', message)
  if (!cond) errors.push(message)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const waitUntil = async (fn, timeout = 20000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    try {
      if (await fn()) return true
    } catch {
      // thử lại
    }
    await sleep(200)
  }
  return false
}
const isAlive = (pid) => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}
const readText = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '')
const guardianPids = () => [...readText(guardianLog).matchAll(/\[guardian (\d+)\] Bắt đầu canh gác/g)].map((m) => Number(m[1]))
const finish = async (code) => {
  // Dọn dẹp an toàn: tạo cờ bảo trì để guardian/app tự thoát, rồi buộc tắt nếu còn sót.
  try {
    writeFileSync(join(userData, 'update.lock'), JSON.stringify({ reason: 'e2e-cleanup', pid: process.pid }))
  } catch {
    // bỏ qua
  }
  await sleep(2500)
  const state = (() => {
    try {
      return JSON.parse(readText(lockStatePath))
    } catch {
      return null
    }
  })()
  for (const pid of [state?.pid, ...guardianPids()].filter((p) => typeof p === 'number' && p > 0)) {
    if (isAlive(pid)) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        // bỏ qua
      }
    }
  }
  await app.close().catch(() => {})
  console.log('RESULT:', code === 0 ? 'PASS' : 'FAIL', JSON.stringify(errors))
  process.exit(code)
}

let dash = null
for (let i = 0; i < 150 && !dash; i += 1) {
  dash = app.windows().find((p) => p.url().includes('index.html')) || null
  if (!dash) await sleep(120)
}
check(!!dash, 'Dashboard mo')
if (!dash) await finish(1)
await dash.waitForSelector('aside nav button')
await dash.evaluate(() => window.privacyGuard.updateSettings({ autoLockEnabled: false }))
await dash.evaluate(() => window.privacyGuard.setAppPassword({ newPassword: 'Tamper@123' }))
const state = () => dash.evaluate(() => window.privacyGuard.getDashboardData())
check(await waitUntil(async () => (await state()).state.hasAppPassword, 8000), 'Dat mat khau ung dung')

console.log('== 1. Khoa ngay: guardian duoc sinh cung luc ==')
// Lưu ý: app.process() của Playwright là tiến trình cha (node), không phải Electron main.
const mainPid = await app.evaluate(() => process.pid)
await dash.evaluate(() => window.privacyGuard.lockNow())
check(await waitUntil(async () => (await state()).state.status.locked, 8000), 'Da vao trang thai khoa')
check(await waitUntil(async () => (await state()).state.guardianActive, 8000), 'Guardian dang chay (guardianActive=true)')
check(await waitUntil(() => existsSync(lockStatePath) && JSON.parse(readText(lockStatePath)).locked === true, 5000), 'lock-state.json ghi locked=true')
check(await waitUntil(() => guardianPids().length === 1, 5000), 'Co 1 tien trinh guardian')
const guardian1 = guardianPids()[0]
check(typeof guardian1 === 'number' && isAlive(guardian1), `Guardian pid ${guardian1} dang song`)

console.log('== 2. Yeu cau thoat em (app.quit) khi dang khoa bi tu choi ==')
let quitResolved = false
await Promise.race([
  app.evaluate(({ app: electronApp }) => electronApp.quit()).then(() => {
    quitResolved = true
  }),
  sleep(4000)
])
check(quitResolved, 'app.quit() khong lam treo tien trinh chinh')
await sleep(1500)
check(isAlive(mainPid), 'Tien trinh chinh van song sau app.quit()')
check(await state().then((d) => d.state.status.locked).catch(() => false), 'Man hinh van dang khoa sau app.quit()')
check(await state().then((d) => d.state.guardianActive).catch(() => false), 'Guardian van dang chay sau app.quit()')
const activityAfterQuit = readText(activityPath)
check(activityAfterQuit.includes('yêu cầu thoát khi đang khóa') || activityAfterQuit.includes('nỗ lực thoát'), 'Nhat ky ghi nhan no luc thoat khi dang khoa')

console.log('== 3. Tat guardian khi dang khoa -> tien trinh chinh tu sinh guardian moi ==')
try {
  process.kill(guardian1, 'SIGTERM')
} catch {
  // bỏ qua
}
const respawned = await waitUntil(() => {
  const pids = guardianPids()
  return pids.length >= 2 && pids[pids.length - 1] !== guardian1 && isAlive(pids[pids.length - 1])
}, 12000)
check(respawned, 'Guardian duoc sinh lai sau khi bi tat')
const guardian2 = guardianPids()[guardianPids().length - 1]

console.log('== 4. Tat ngang tien trinh chinh (SIGKILL) -> guardian khoi dong lai app vao man hinh khoa ==')
try {
  process.kill(mainPid, 'SIGKILL')
} catch {
  // bỏ qua
}
const relaunched = await waitUntil(() => {
  const s = JSON.parse(readText(lockStatePath) || 'null')
  return Boolean(s && s.locked === true && typeof s.pid === 'number' && s.pid !== mainPid && isAlive(s.pid))
}, 25000)
check(relaunched, 'App duoc khoi dong lai va ghi lock-state.json (locked=true, pid moi)')
const newState = JSON.parse(readText(lockStatePath) || 'null')
console.log('   pid cu:', mainPid, '-> pid moi:', newState?.pid)
const restored = await waitUntil(() => readText(activityPath).includes('khôi phục màn hình khóa'), 10000)
check(restored, 'Nhat ky co "Đã khôi phục màn hình khóa" (app vao thang man hinh khoa)')
const logText = readText(guardianLog)
check(/khóa phiên Windows/i.test(logText) && /Bỏ qua khóa phiên Windows \(chế độ kiểm thử/.test(logText), 'Guardian da goi khoa phien Windows (bi bo qua trong che do test)')
check(/khởi động lại|Dừng canh gác \(killed\)/.test(logText), 'Guardian da khoi dong lai app')
const guardian3 = guardianPids()[guardianPids().length - 1]
console.log('   guardian hien tai:', guardian2, '->', guardian3)
check(await waitUntil(() => guardianPids().length >= 3 && isAlive(guardianPids()[guardianPids().length - 1]), 10000), 'App moi sinh guardian moi de tiep tuc canh gac')

console.log('== 5. Don dep: co bao tri (update.lock) -> app va guardian tu thoat ==')
writeFileSync(join(userData, 'update.lock'), JSON.stringify({ reason: 'e2e-cleanup', pid: process.pid }))
const cleaned = await waitUntil(() => {
  const s = JSON.parse(readText(lockStatePath) || 'null')
  const gpid = guardianPids()[guardianPids().length - 1]
  return (!s?.pid || !isAlive(s.pid)) && (!gpid || !isAlive(gpid))
}, 15000)
check(cleaned, 'App va guardian tu thoat khi co co bao tri')
await finish(errors.length > 0 ? 1 : 0)
