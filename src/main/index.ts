import { existsSync, statSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { app, net, protocol, session } from 'electron'
import { PrivacyGuardApplication } from './application'
import { registerIpcHandlers } from './ipc'
import { APP_USER_MODEL_ID } from './paths'
import { isDevServer } from './windowUrls'

// Custom scheme phục vụ giao diện đã build (app://bundle/...) để fetch model cục bộ hoạt động
// và không cần bật file:// hay mở kết nối mạng cho renderer.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
  }
])

function setupAppProtocol(): void {
  const rendererDir = resolve(__dirname, '../renderer')
  protocol.handle('app', async (request) => {
    try {
      const url = new URL(request.url)
      if (url.host !== 'bundle') return new Response('Not found', { status: 404 })
      let relative = decodeURIComponent(url.pathname).replace(/^\/+/, '')
      if (!relative) relative = 'index.html'
      const target = resolve(rendererDir, relative)
      if (target !== rendererDir && !target.startsWith(rendererDir + sep)) {
        return new Response('Forbidden', { status: 403 })
      }
      if (!existsSync(target) || statSync(target).isDirectory()) return new Response('Not found', { status: 404 })
      return net.fetch(pathToFileURL(target).toString())
    } catch {
      return new Response('Bad request', { status: 400 })
    }
  })
}

function isTrustedUrl(rawUrl: string): boolean {
  if (rawUrl.startsWith('app://bundle/')) return true
  const dev = process.env.ELECTRON_RENDERER_URL
  if (dev && rawUrl.startsWith(dev.replace(/\/+$/, ''))) return true
  return false
}

function setupSessionSecurity(): void {
  const ses = session.defaultSession
  ses.setPermissionRequestHandler((webContents, permission, callback) => {
    const url = webContents?.getURL() ?? ''
    callback(permission === 'media' && isTrustedUrl(url))
  })
  ses.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    return permission === 'media' && isTrustedUrl(requestingOrigin)
  })

  if (!isDevServer()) {
    const csp = [
      "default-src 'self'",
      "script-src 'self' 'wasm-unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "media-src 'self' blob: mediastream:",
      "font-src 'self' data:",
      "connect-src 'self' blob: data:",
      "worker-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'none'",
      "frame-ancestors 'none'"
    ].join('; ')
    ses.webRequest.onHeadersReceived((details, callback) => {
      if (!details.url.startsWith('app://bundle/')) {
        callback({ responseHeaders: details.responseHeaders })
        return
      }
      callback({
        responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] }
      })
    })
  }
}

app.setName('Privacy Guard')
if (process.platform === 'win32') app.setAppUserModelId(APP_USER_MODEL_ID)

let mainApp: PrivacyGuardApplication | null = null
const gotSingleInstanceLock = app.requestSingleInstanceLock()

if (!gotSingleInstanceLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    mainApp?.showDashboard()
  })

  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event, url) => {
      if (url !== contents.getURL()) event.preventDefault()
    })
    contents.on('will-attach-webview', (event) => event.preventDefault())
  })

  app.on('window-all-closed', () => {
    // Ứng dụng khay tiếp tục chạy cho tới khi người dùng chọn Thoát hoặc hệ điều hành tắt máy.
  })

  // Không cho đóng app bằng tín hiệu ngoài (Task Manager → End task, taskkill không /F, đăng xuất mềm)
  // khi màn hình đang khóa. KHÔNG chặn Task Manager, KHÔNG ẩn tiến trình: đây chỉ là yêu cầu hoãn thoát
  // êm; nếu bị buộc tắt, tiến trình canh gác (guardian) sẽ khóa phiên Windows và mở lại màn hình khóa.
  app.on('before-quit', (event) => {
    if (mainApp?.shouldDeferQuit()) {
      event.preventDefault()
      mainApp.handleQuitAttempt()
      return
    }
    mainApp?.prepareToQuit()
  })

  void app.whenReady().then(() => {
    setupAppProtocol()
    setupSessionSecurity()
    const application = new PrivacyGuardApplication()
    mainApp = application
    registerIpcHandlers(application)
    const startedHidden = process.argv.includes('--hidden')
    application.init(startedHidden)
  })
}


