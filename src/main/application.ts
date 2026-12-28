import { spawn } from 'node:child_process'
import { existsSync, readFileSync, renameSync } from 'node:fs'
import { hostname, tmpdir, userInfo } from 'node:os'
import { join } from 'node:path'
import {
  app,
  BrowserWindow,
  Notification,
  powerMonitor,
  safeStorage
} from 'electron'
import { normalizeAppName, isProtectedAppName } from '../shared/settings'
import type {
  ActivityEntry,
  AppStateSnapshot,
  DashboardData,
  DashboardTab,
  FaceVerifyResult,
  Finding,
  LockInfo,
  UnlockAttemptResult,
  UnlockIntent,
  WhitelistEntry
} from '../shared/types'
import { isAutoStartEnabled, setAutoStartEnabled } from './autostart'
import { LockController } from './lockController'
import { LockWindowManager } from './lockWindowManager'
import { LockStateStore } from './lockStateStore'
import { TamperGuard } from './tamperGuard'
import { resourcePath, userDataPath } from './paths'
import { PresenceScanner } from './presenceScanner'
import { TrayManager } from './tray'
import { rendererUrl } from './windowUrls'
import { ActivityLog } from './services/activityLog'
import { AlertManager } from './services/alertManager'
import { AuthService } from './services/authService'
import { CameraMicWatcher, createCapabilityLister } from './services/cameraMicWatcher'
import { FaceService } from './services/faceService'
import { createEmptyIocFile, parseIocFile, type ProcessInfo } from './services/iocMatcher'
import { closeSensitiveWhitelistedApps, runTaskkillGraceful } from './services/processCloser'
import { createProcessCollector, hashFileSha256 } from './services/processCollector'
import { SecretsVault, VaultError, createElectronProtector } from './services/secretsVault'
import { SecurityWatcher } from './services/securityWatcher'
import { SettingsStore } from './services/settingsStore'
import { VirusTotalClient } from './services/virusTotal'

/**
 * Bộ điều phối trung tâm của Privacy Guard. Chứa toàn bộ nghiệp vụ và là nơi duy nhất
 * thay đổi trạng thái; IPC chỉ là lớp vỏ mỏng gọi vào các phương thức công khai ở đây.
 */
export class PrivacyGuardApplication {
  private readonly preloadPath = join(__dirname, '../preload/index.js')
  private readonly iconPng = resourcePath('icons', 'icon.png')

  private settingsStore!: SettingsStore
  private vault!: SecretsVault
  private authService!: AuthService
  private faceService!: FaceService
  private activityLog!: ActivityLog
  private alertManager!: AlertManager
  private vtClient!: VirusTotalClient
  private securityWatcher!: SecurityWatcher
  private cameraMicWatcher!: CameraMicWatcher
  private lockWindowManager!: LockWindowManager
  private presenceScanner!: PresenceScanner
  private lockController!: LockController
  private processCollector!: () => Promise<ProcessInfo[]>
  private lockState!: LockStateStore
  private tamperGuard: TamperGuard | null = null

  private tray: TrayManager | null = null
  private dashboard: BrowserWindow | null = null
  private quitting = false
  private preparedToQuit = false
  private closeHintShown = false
  private vaultAvailable = true
  private autoStartEnabled = false
  private initialized = false
  private userDataDir = ''

  init(startedHidden: boolean): void {
    this.userDataDir = app.getPath('userData')
    this.lockState = new LockStateStore(this.userDataDir)
    // Cờ bảo trì chỉ dành cho tiến trình đang chạy lúc cài đặt/gỡ cài đặt; app vừa khởi động
    // nghĩa là quá trình đó đã xong → dọn cờ cũ để không tự thoát oan.
    this.lockState.clearMaintenance()
    this.settingsStore = new SettingsStore(userDataPath('settings.json'))
    this.settingsStore.load()
    this.activityLog = new ActivityLog(userDataPath('activity.json'))
    this.activityLog.load()
    this.activityLog.setListener((entry) => this.sendToDashboard('activity:new', entry))

    this.initVault()
    this.initServices()
    this.initLocking()
    this.initTray()
    this.initWatchers()
    this.initialized = true

    if (!startedHidden) this.showDashboard()
  }

  private initVault(): void {
    const directory = userDataPath('vault')
    const protector = createElectronProtector(safeStorage)
    const fresh = (): SecretsVault => {
      const vault = new SecretsVault(directory, protector)
      vault.load()
      return vault
    }
    try {
      this.vault = fresh()
      this.vaultAvailable = true
    } catch (error) {
      if (error instanceof VaultError && error.code === 'CORRUPT') {
        this.backupCorruptVault(directory)
        this.vault = fresh()
        this.vaultAvailable = true
        this.activityLog.append({
          type: 'system',
          level: 'critical',
          title: 'Kho bí mật cục bộ bị hỏng',
          detail: 'Đã sao lưu file lỗi và tạo kho mới. Cần đặt lại mật khẩu ứng dụng/đăng ký lại khuôn mặt/API key nếu trước đó có dùng.'
        })
      } else {
        // Không có dịch vụ mã hoá an toàn: chạy tạm trong bộ nhớ, tuyệt đối không ghi bí mật ra đĩa.
        this.vaultAvailable = false
        const ephemeral = new SecretsVault(join(tmpdir(), `pg-ephemeral-${process.pid}-${Date.now()}`), protector)
        ephemeral.load()
        this.vault = ephemeral
        this.activityLog.append({
          type: 'system',
          level: 'critical',
          title: 'Không truy cập được dịch vụ mã hoá an toàn',
          detail: 'Mật khẩu ứng dụng, khuôn mặt và API key tạm thời không khả dụng. Tự khóa vẫn hoạt động với mật khẩu Windows.'
        })
      }
    }
  }

  private backupCorruptVault(directory: string): void {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    for (const name of ['vault.key', 'vault.dat']) {
      const source = join(directory, name)
      if (!existsSync(source)) continue
      try {
        renameSync(source, join(directory, `${name}.corrupt-${stamp}`))
      } catch {
        // bỏ qua
      }
    }
  }

  private initServices(): void {
    this.authService = new AuthService(this.vault)
    this.faceService = new FaceService(this.vault)
    this.alertManager = new AlertManager(this.activityLog, {
      onChange: () => this.handleStateChanged(),
      onNewFinding: (finding) => this.notifyFinding(finding)
    })

    let ioc = createEmptyIocFile()
    try {
      ioc = parseIocFile(JSON.parse(readFileSync(resourcePath('data', 'local-iocs.json'), 'utf8')))
    } catch {
      this.activityLog.append({
        type: 'security',
        level: 'warning',
        title: 'Không đọc được danh sách IOC cục bộ',
        detail: 'Tính năng đối chiếu tên/hash IOC sẽ tạm trống; các cảnh báo khác vẫn hoạt động.'
      })
    }

    this.processCollector = createProcessCollector(resourcePath('scripts', 'list-processes.ps1'))
    this.vtClient = new VirusTotalClient()
    this.securityWatcher = new SecurityWatcher({
      settingsStore: this.settingsStore,
      activityLog: this.activityLog,
      alerts: this.alertManager,
      ioc,
      listProcesses: this.processCollector,
      hashFile: hashFileSha256,
      vtClient: this.vtClient,
      getVirusTotalApiKey: () => this.vault.getVirusTotalApiKey(),
      onStateChanged: () => this.handleStateChanged()
    })

    this.cameraMicWatcher = new CameraMicWatcher({
      settingsStore: this.settingsStore,
      activityLog: this.activityLog,
      alerts: this.alertManager,
      listActive: createCapabilityLister(resourcePath('scripts', 'capability-access.ps1')),
      onStateChanged: () => this.handleStateChanged()
    })
  }

  private initLocking(): void {
    this.lockWindowManager = new LockWindowManager(this.preloadPath, this.iconPng)
    this.presenceScanner = new PresenceScanner(this.preloadPath)
    let accountName = 'Người dùng Windows'
    try {
      accountName = userInfo().username || accountName
    } catch {
      // giữ mặc định
    }

    this.lockController = new LockController({
      settingsStore: this.settingsStore,
      authService: this.authService,
      faceService: this.faceService,
      activityLog: this.activityLog,
      lockUi: this.lockWindowManager,
      presenceScanner: this.presenceScanner,
      idleProvider: () => powerMonitor.getSystemIdleTime(),
      accountName,
      machineName: hostname(),
      closeSensitiveApps: () => this.closeSensitiveApps(),
      lockState: this.lockState,
      onTamperDetected: (kind) => this.handleTamperDetected(kind),
      onStateChanged: () => this.handleStateChanged(),
      requestQuit: () => this.quitApp()
    })
    this.tamperGuard = new TamperGuard({
      guardianScript: join(__dirname, 'guardian.js'),
      execPath: process.execPath,
      relaunchArgs: [
        ...(app.isPackaged ? [] : [app.getAppPath()]),
        `--user-data-dir=${this.userDataDir}`
      ],
      // Kiểm thử tự động ở bản dev có thể tắt khóa phiên Windows thật; bản đóng gói luôn bật.
      allowSessionLock: app.isPackaged || process.env.PRIVACY_GUARD_TEST_NO_LOCK !== '1',
      userDataDir: this.userDataDir,
      lockState: this.lockState,
      onMaintenance: () => this.handleMaintenance(),
      log: (line) => this.activityLog.append({ type: 'system', level: 'warning', title: 'Canh gác màn hình khóa', detail: line })
    })
  }

  /** Guardian phát hiện tiến trình chính bị tắt ngang / người khác cố gỡ khóa. */
  private handleTamperDetected(kind: 'killed' | 'console'): void {
    if (kind === 'console') {
      this.lockState.markTamper('console')
      this.activityLog.append({
        type: 'lock',
        level: 'warning',
        title: 'Phát hiện nỗ lực thoát/mở khóa khi đang khóa',
        detail: 'Một tiến trình khác cố đóng Privacy Guard khi màn hình đang khóa. Ứng dụng vẫn giữ nguyên màn hình khóa; chỉ mở khóa được bằng mật khẩu ứng dụng hoặc khuôn mặt.'
      })
      app.focus({ steal: true })
      if (process.platform === 'win32') {
        const win = this.lockWindowManager.getPrimaryWindow()
        win?.flashFrame(true)
      }
      return
    }
    this.activityLog.append({
      type: 'lock',
      level: 'warning',
      title: 'Phát hiện yêu cầu thoát khi đang khóa',
      detail: 'Yêu cầu thoát ứng dụng khi màn hình đang khóa đã bị từ chối; màn hình khóa vẫn được giữ. Nếu ứng dụng bị tắt ngang, tiến trình canh gác sẽ khóa phiên Windows và mở lại màn hình khóa.'
    })
  }

  /** Trình cài đặt/gỡ cài đặt đang chạy: thoát êm để nhường chỗ, không chống lại. */
  private handleMaintenance(): void {
    if (this.quitting) return
    try {
      this.quitApp()
    } catch {
      app.quit()
    }
  }

  private async closeSensitiveApps() {
    const settings = this.settingsStore.get()
    // Phòng thủ nhiều lớp: dù bị gọi nhầm, chỉ chạy khi cấu hình cho phép và chỉ với mục sensitive.
    if (!settings.lock.closeSensitiveOnFailEnabled) return { attempted: [], closed: [] }
    return closeSensitiveWhitelistedApps(settings.whitelist, {
      listProcesses: this.processCollector,
      taskkill: runTaskkillGraceful
    })
  }

  private initTray(): void {
    this.autoStartEnabled = isAutoStartEnabled()
    this.tray = new TrayManager(
      {
        active: resourcePath('icons', 'tray-active.png'),
        paused: resourcePath('icons', 'tray-paused.png'),
        alert: resourcePath('icons', 'tray-alert.png')
      },
      {
        onOpen: () => this.showDashboard(),
        onOpenAlerts: () => this.showDashboard('security'),
        onLockNow: () => this.lockController.lockNow(),
        onTogglePause: () => this.togglePause(),
        onScanNow: () => void this.scanNow(),
        onQuit: () => this.quitApp()
      }
    )
    this.tray.update(this.buildState())
  }

  private initWatchers(): void {
    this.securityWatcher.refreshSchedule(true)
    this.cameraMicWatcher.refreshSchedule(true)
    const settings = this.settingsStore.get()
    if (settings.face.enabled && this.faceService.getInfo().enrolled) this.presenceScanner.warmUp()
    this.tamperGuard?.start()
    this.lockController.start()
  }

  private togglePause(): void {
    const next = !this.settingsStore.get().paused
    try {
      this.updateSettings({ paused: next })
    } catch {
      // bỏ qua
    }
  }

  buildState(): AppStateSnapshot {
    const settings = this.settingsStore.get()
    let hasVirusTotalKey = false
    try {
      hasVirusTotalKey = Boolean(this.vault.getVirusTotalApiKey())
    } catch {
      hasVirusTotalKey = false
    }
    return {
      settings,
      face: this.faceService.getInfo(),
      hasAppPassword: this.authService.hasAppPassword(),
      hasVirusTotalKey,
      autoStartEnabled: this.autoStartEnabled,
      vaultAvailable: this.vaultAvailable,
      appVersion: app.getVersion(),
      isPackaged: app.isPackaged,
      platform: process.platform,
      status: {
        locked: this.lockController.isLocked,
        checkingPresence: this.lockController.isCheckingPresence,
        lastProcessScanAt: this.securityWatcher.lastScanAt,
        lastCameraMicScanAt: this.cameraMicWatcher.lastScanAt,
        processScanRunning: this.securityWatcher.isScanning,
        cameraMicScanRunning: this.cameraMicWatcher.isScanning
      },
      activeAlerts: this.alertManager.list(),
      guardianActive: Boolean(this.tamperGuard?.isGuardianRunning)
    }
  }

  getDashboardData(): DashboardData {
    return { state: this.buildState(), activity: this.activityLog.list(100) }
  }

  private handleStateChanged(): void {
    if (!this.initialized) {
      if (this.tray) this.tray.update(this.buildState())
      return
    }
    this.broadcastState()
  }

  broadcastState(): void {
    const state = this.buildState()
    this.tray?.update(state)
    this.sendToDashboard('state:changed', state)
  }

  private sendToDashboard(channel: string, payload: unknown): void {
    const win = this.dashboard
    if (!win || win.isDestroyed() || win.webContents.isDestroyed() || win.webContents.isLoading()) return
    try {
      win.webContents.send(channel, payload)
    } catch {
      // bỏ qua
    }
  }

  showDashboard(tab?: DashboardTab): void {
    // Không mở dashboard đè lên màn hình khóa (nếu không, nội dung riêng tư sẽ lộ ra sau lớp khóa).
    if (this.lockController && (this.lockController.isLocked || this.lockState.isLockedNow())) return
    if (!this.initialized || this.quitting) return
    const existing = this.dashboard
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore()
      existing.show()
      existing.focus()
      if (tab) {
        if (existing.webContents.isLoading()) existing.webContents.once('did-finish-load', () => existing.webContents.send('navigate', tab))
        else existing.webContents.send('navigate', tab)
      }
      return
    }
    this.createDashboardWindow(tab)
  }

  private createDashboardWindow(tab?: DashboardTab): void {
    const win = new BrowserWindow({
      width: 1280,
      height: 850,
      minWidth: 1080,
      minHeight: 720,
      show: false,
      frame: false,
      center: true,
      backgroundColor: '#F2F5F2',
      title: 'Privacy Guard',
      icon: this.iconPng,
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false
      }
    })
    this.dashboard = win
    win.setMenu(null)
    win.once('ready-to-show', () => {
      if (this.quitting || win.isDestroyed()) return
      win.show()
      win.focus()
    })
    win.on('close', (event) => {
      if (this.quitting) return
      event.preventDefault()
      win.hide()
      if (!this.closeHintShown) {
        this.closeHintShown = true
        this.tray?.notify(
          'Privacy Guard vẫn đang bảo vệ',
          'Ứng dụng tiếp tục chạy trong khay hệ thống. Nhấp đúp biểu tượng khay để mở lại, hoặc chọn "Thoát Privacy Guard" để thoát hoàn toàn.'
        )
      }
    })
    win.on('closed', () => {
      if (this.dashboard === win) this.dashboard = null
    })
    const query = tab ? `?tab=${encodeURIComponent(tab)}` : ''
    void win.loadURL(rendererUrl('index.html', query))
  }

  private notifyFinding(finding: Finding): void {
    const tab: DashboardTab = finding.source === 'camera' || finding.source === 'microphone' ? 'privacy' : 'security'
    if (Notification.isSupported()) {
      try {
        const notification = new Notification({ title: finding.title, body: finding.detail, icon: this.iconPng })
        notification.on('click', () => this.showDashboard(tab))
        notification.show()
        return
      } catch {
        // rơi xuống balloon
      }
    }
    this.tray?.notify(finding.title, finding.detail)
  }

  updateSettings(patch: unknown): AppStateSnapshot {
    const wantsVt = typeof patch === 'object' && patch !== null && (patch as { security?: { virusTotalEnabled?: unknown } }).security?.virusTotalEnabled === true
    if (wantsVt && !this.vault.getVirusTotalApiKey()) {
      throw new Error('Hãy nhập API key VirusTotal trước khi bật tính năng này.')
    }
    const before = this.settingsStore.get()
    const after = this.settingsStore.updatePatch(patch)
    const changes = this.describeSettingChanges(before, after)
    if (changes.length > 0) {
      this.activityLog.append({ type: 'settings', level: 'info', title: 'Đã cập nhật cài đặt', detail: changes.join('; ') })
    }
    this.afterSettingsChanged(after)
    return this.buildState()
  }

  private describeSettingChanges(before: ReturnType<SettingsStore['get']>, after: ReturnType<SettingsStore['get']>): string[] {
    const parts: string[] = []
    if (before.paused !== after.paused) parts.push(after.paused ? 'Tạm dừng bảo vệ' : 'Bật lại bảo vệ')
    if (before.autoLockEnabled !== after.autoLockEnabled) parts.push(after.autoLockEnabled ? 'Bật tự động khóa' : 'Tắt tự động khóa')
    if (before.idleSeconds !== after.idleSeconds) parts.push(`Thời gian chờ ${after.idleSeconds} giây`)
    if (before.face.enabled !== after.face.enabled) parts.push(after.face.enabled ? 'Bật Face Lock' : 'Tắt Face Lock')
    if (before.face.presenceTimeoutMs !== after.face.presenceTimeoutMs) parts.push(`Thời gian kiểm tra hiện diện ${after.face.presenceTimeoutMs} ms`)
    if (before.security.processScanEnabled !== after.security.processScanEnabled) parts.push(after.security.processScanEnabled ? 'Bật quét tiến trình' : 'Tắt quét tiến trình')
    if (before.security.processScanIntervalSeconds !== after.security.processScanIntervalSeconds) parts.push(`Chu kỳ quét tiến trình ${after.security.processScanIntervalSeconds} giây`)
    if (before.security.cameraMicWatchEnabled !== after.security.cameraMicWatchEnabled) parts.push(after.security.cameraMicWatchEnabled ? 'Bật cảnh báo camera/mic' : 'Tắt cảnh báo camera/mic')
    if (before.security.cameraMicIntervalSeconds !== after.security.cameraMicIntervalSeconds) parts.push(`Chu kỳ kiểm tra camera/mic ${after.security.cameraMicIntervalSeconds} giây`)
    if (before.security.virusTotalEnabled !== after.security.virusTotalEnabled) parts.push(after.security.virusTotalEnabled ? 'Bật tra cứu VirusTotal (gửi hash)' : 'Tắt tra cứu VirusTotal')
    if (before.lock.closeSensitiveOnFailEnabled !== after.lock.closeSensitiveOnFailEnabled) parts.push(after.lock.closeSensitiveOnFailEnabled ? 'Bật đóng ứng dụng nhạy cảm sau N lần nhập sai' : 'Tắt đóng ứng dụng nhạy cảm sau N lần nhập sai')
    if (before.lock.failedAttemptsThreshold !== after.lock.failedAttemptsThreshold) parts.push(`Ngưỡng nhập sai ${after.lock.failedAttemptsThreshold} lần`)
    return parts
  }

  private afterSettingsChanged(settings: ReturnType<SettingsStore['get']>): void {
    this.lockController.notifySettingsChanged()
    this.securityWatcher.refreshSchedule()
    this.cameraMicWatcher.refreshSchedule()
    if (settings.face.enabled && this.faceService.getInfo().enrolled) this.presenceScanner.warmUp()
    this.broadcastState()
  }

  setAutoStart(enabled: boolean): AppStateSnapshot {
    const actual = setAutoStartEnabled(Boolean(enabled))
    this.autoStartEnabled = actual
    this.activityLog.append({
      type: 'settings',
      level: 'info',
      title: actual ? 'Đã bật khởi động cùng Windows' : 'Đã tắt khởi động cùng Windows',
      detail: 'Đăng ký qua mục Startup chuẩn của Windows (hiển thị công khai trong Settings > Apps > Startup).'
    })
    this.broadcastState()
    return this.buildState()
  }

  async setAppPassword(input: { currentPassword?: string; newPassword: string }): Promise<AppStateSnapshot> {
    const hadPassword = this.authService.hasAppPassword()
    const current = typeof input?.currentPassword === 'string' ? input.currentPassword : undefined
    await this.authService.setAppPassword(current, input?.newPassword)
    this.lockState.clearTamper()
    this.activityLog.append({
      type: 'settings',
      level: 'success',
      title: hadPassword ? 'Đã đổi mật khẩu ứng dụng' : 'Đã đặt mật khẩu ứng dụng',
      detail: 'Mật khẩu được băm bằng scrypt với salt riêng và lưu trong kho mã hoá cục bộ; không lưu mật khẩu gốc.'
    })
    this.lockController.notifySettingsChanged()
    this.broadcastState()
    return this.buildState()
  }

  async removeAppPassword(input: { currentPassword: string }): Promise<AppStateSnapshot> {
    await this.authService.removeAppPassword(typeof input?.currentPassword === 'string' ? input.currentPassword : '')
    this.activityLog.append({
      type: 'settings',
      level: 'info',
      title: 'Đã xoá mật khẩu ứng dụng',
      detail: 'Chưa có mật khẩu ứng dụng thì tự động khóa và "Khóa ngay" tạm ngưng; hãy đặt mật khẩu mới để bật lại.'
    })
    this.lockController.notifySettingsChanged()
    this.broadcastState()
    return this.buildState()
  }

  enrollFace(input: { descriptors: number[][]; model: string }): AppStateSnapshot {
    this.faceService.enroll(input?.descriptors, input?.model)
    this.settingsStore.updatePatch({ face: { enabled: true } })
    this.activityLog.append({
      type: 'face',
      level: 'success',
      title: 'Đã đăng ký khuôn mặt',
      detail: `Lưu ${this.faceService.getInfo().sampleCount} mẫu vector đặc trưng (không lưu ảnh), mã hoá cục bộ bằng AES-256-GCM + DPAPI.`
    })
    this.lockController.notifySettingsChanged()
    this.presenceScanner.warmUp()
    this.broadcastState()
    return this.buildState()
  }

  removeFace(): AppStateSnapshot {
    this.faceService.remove()
    this.settingsStore.updatePatch({ face: { enabled: false } })
    this.activityLog.append({
      type: 'face',
      level: 'info',
      title: 'Đã xoá dữ liệu khuôn mặt',
      detail: 'Mẫu vector khuôn mặt đã bị xoá khỏi kho mã hoá cục bộ và Face Lock đã tắt.'
    })
    this.lockController.notifySettingsChanged()
    this.broadcastState()
    return this.buildState()
  }

  setVirusTotalKey(input: { apiKey: string }): AppStateSnapshot {
    const key = typeof input?.apiKey === 'string' ? input.apiKey.trim() : ''
    if (!/^[A-Za-z0-9_-]{16,256}$/.test(key)) {
      throw new Error('API key VirusTotal không hợp lệ (chỉ gồm chữ, số, dấu gạch; dài 16–256 ký tự).')
    }
    this.vault.setVirusTotalApiKey(key)
    this.activityLog.append({
      type: 'settings',
      level: 'info',
      title: 'Đã lưu API key VirusTotal',
      detail: 'Khoá được mã hoá cục bộ. Chỉ khi bạn bật tra cứu, SHA-256 của file thực thi mới được gửi tới VirusTotal.'
    })
    this.broadcastState()
    return this.buildState()
  }

  clearVirusTotalKey(): AppStateSnapshot {
    const settings = this.settingsStore.get()
    if (settings.security.virusTotalEnabled) this.settingsStore.updatePatch({ security: { virusTotalEnabled: false } })
    this.vault.clearVirusTotalApiKey()
    this.activityLog.append({
      type: 'settings',
      level: 'info',
      title: 'Đã xoá API key VirusTotal',
      detail: 'Tra cứu VirusTotal đã tắt; cache kết quả trong bộ nhớ và cảnh báo VirusTotal đã được xoá.'
    })
    this.afterSettingsChanged(this.settingsStore.get())
    return this.buildState()
  }

  addWhitelist(input: { name: string; sensitive: boolean }): AppStateSnapshot {
    const name = normalizeAppName(String(input?.name ?? ''))
    if (!name) throw new Error('Tên ứng dụng không hợp lệ. Nhập tên file .exe hoặc tên gói, ví dụ chrome.exe.')
    const wantSensitive = input?.sensitive === true
    if (wantSensitive && isProtectedAppName(name)) {
      throw new Error('Không thể đánh dấu nhạy cảm cho tiến trình hệ thống hoặc của chính Privacy Guard.')
    }
    const current = this.settingsStore.get().whitelist
    const existing = current.find((entry) => entry.name === name)
    const next: WhitelistEntry[] = existing
      ? current.map((entry) => (entry.name === name ? { ...entry, sensitive: entry.sensitive || wantSensitive } : entry))
      : [...current, { name, sensitive: wantSensitive, addedAt: new Date().toISOString() }]
    this.settingsStore.setWhitelist(next)
    this.alertManager.removeByProcessName(name)
    this.activityLog.append({
      type: 'settings',
      level: 'info',
      title: 'Đã thêm vào whitelist',
      detail: `${name}${wantSensitive ? ' (đánh dấu nhạy cảm: chỉ bị đóng mềm sau N lần nhập sai nếu tính năng được bật)' : ''}`
    })
    this.afterWhitelistChanged()
    return this.buildState()
  }

  private afterWhitelistChanged(): void {
    this.securityWatcher.refreshSchedule(true)
    this.cameraMicWatcher.refreshSchedule(true)
    this.broadcastState()
  }

  removeWhitelist(nameInput: string): AppStateSnapshot {
    const name = normalizeAppName(String(nameInput ?? ''))
    const current = this.settingsStore.get().whitelist
    const next = current.filter((entry) => entry.name !== name)
    if (next.length !== current.length) {
      this.settingsStore.setWhitelist(next)
      this.activityLog.append({ type: 'settings', level: 'info', title: 'Đã xoá khỏi whitelist', detail: name })
      this.afterWhitelistChanged()
    }
    return this.buildState()
  }

  setWhitelistSensitive(input: { name: string; sensitive: boolean }): AppStateSnapshot {
    const name = normalizeAppName(String(input?.name ?? ''))
    const sensitive = input?.sensitive === true
    if (sensitive && isProtectedAppName(name)) {
      throw new Error('Không thể đánh dấu nhạy cảm cho tiến trình hệ thống hoặc của chính Privacy Guard.')
    }
    const next = this.settingsStore.get().whitelist.map((entry) => (entry.name === name ? { ...entry, sensitive } : entry))
    this.settingsStore.setWhitelist(next)
    this.activityLog.append({
      type: 'settings',
      level: 'info',
      title: sensitive ? 'Đã đánh dấu ứng dụng nhạy cảm' : 'Đã bỏ đánh dấu nhạy cảm',
      detail: name
    })
    this.broadcastState()
    return this.buildState()
  }

  dismissAlert(id: string): AppStateSnapshot {
    if (typeof id === 'string') this.alertManager.dismiss(id)
    return this.buildState()
  }

  whitelistAlert(input: { id: string; sensitive: boolean }): AppStateSnapshot {
    const finding = this.alertManager.list().find((item) => item.id === input?.id)
    if (!finding || !finding.processName) throw new Error('Cảnh báo không còn tồn tại hoặc không có tên tiến trình để whitelist.')
    return this.addWhitelist({ name: finding.processName, sensitive: input?.sensitive === true })
  }

  async scanNow(): Promise<AppStateSnapshot> {
    await Promise.all([this.securityWatcher.scanNow(), this.cameraMicWatcher.scanNow()])
    return this.buildState()
  }

  listActivity(limit?: number): ActivityEntry[] {
    return this.activityLog.list(typeof limit === 'number' && Number.isFinite(limit) ? limit : 100)
  }

  clearActivity(): AppStateSnapshot {
    this.activityLog.clear()
    this.activityLog.append({ type: 'system', level: 'info', title: 'Đã xoá nhật ký hoạt động', detail: 'Người dùng chủ động xoá nhật ký cục bộ.' })
    return this.buildState()
  }

  getLockInfo(primary: boolean): LockInfo {
    return this.lockController.getLockInfo(primary, this.lockState.isMaintenanceActive() ? 'update' : null)
  }

  async submitUnlock(raw: unknown): Promise<UnlockAttemptResult> {
    const input = (typeof raw === 'object' && raw !== null ? raw : {}) as { password?: unknown; intent?: unknown; mode?: unknown }
    const password = typeof input.password === 'string' ? input.password : ''
    if (input.mode !== undefined && input.mode !== 'app') return { ok: false, error: 'Phương thức xác thực không hợp lệ.' }
    const intent: UnlockIntent = input.intent === 'exit' ? 'exit' : 'unlock'
    return this.lockController.submitPassword(password, 'app', intent)
  }

  submitLockFace(raw: unknown): FaceVerifyResult {
    const descriptor = (typeof raw === 'object' && raw !== null ? (raw as { descriptor?: unknown }).descriptor : undefined)
    return this.lockController.verifyFaceFromLock(descriptor)
  }

  emergencyExitLock(): boolean {
    return this.lockController.emergencyExitWithoutAuth()
  }

  scannerCheckFace(raw: unknown): FaceVerifyResult {
    const descriptor = (typeof raw === 'object' && raw !== null ? (raw as { descriptor?: unknown }).descriptor : undefined)
    const settings = this.settingsStore.get()
    if (!settings.face.enabled || !this.faceService.getInfo().enrolled) return { matched: false }
    return this.faceService.verify(descriptor, settings.face.threshold)
  }

  lockNow(): void {
    if (!this.authService.hasAppPassword()) {
      throw new Error('Hãy đặt mật khẩu ứng dụng trước khi khóa màn hình (tab Face Lock → Mật khẩu ứng dụng).')
    }
    this.lockController.lockNow()
  }

  isLockedNow(): boolean {
    return this.lockController.isLocked
  }

  /**
   * Có phải hoãn yêu cầu thoát app không?
   * - Đang khóa màn hình và chưa được phép thoát hợp lệ (chưa xác thực mật khẩu / chưa bảo trì).
   */
  shouldDeferQuit(): boolean {
    if (this.quitting || this.preparedToQuit) return false
    if (!this.initialized) return false
    if (this.lockState.isMaintenanceActive()) return false
    return this.lockController.isLocked
  }

  /** Một tiến trình khác cố đóng app khi đang khóa: giữ nguyên khóa, báo cho người dùng. */
  handleQuitAttempt(): void {
    // Dùng loại 'killed' (không phải 'console') để guardian vẫn khóa phiên Windows nếu app bị tắt ngang sau đó.
    this.lockController.flagExternalTamper('killed')
  }

  getDashboardWindow(): BrowserWindow | null {
    return this.dashboard
  }

  isDashboardSender(senderId: number): boolean {
    const win = this.dashboard
    return Boolean(win && !win.isDestroyed() && !win.webContents.isDestroyed() && win.webContents.id === senderId)
  }

  isScannerSender(senderId: number): boolean {
    return this.presenceScanner.isScannerSender(senderId)
  }

  isLockSender(senderId: number): boolean {
    return this.lockWindowManager.isLockSender(senderId)
  }

  isLockPrimarySender(senderId: number): boolean {
    return this.lockWindowManager.isPrimarySender(senderId)
  }

  scannerReady(senderId: number): void {
    this.presenceScanner.handleReady(senderId)
  }

  scannerResult(senderId: number, raw: unknown): void {
    this.presenceScanner.handleResult(senderId, raw)
  }

  scannerCheckFaceForSender(senderId: number, raw: unknown): FaceVerifyResult {
    if (!this.presenceScanner.isScannerSender(senderId)) return { matched: false }
    return this.scannerCheckFace(raw)
  }

  openTaskManager(): void {
    if (process.platform !== 'win32') throw new Error('Task Manager chỉ khả dụng trên Windows.')
    const root = process.env.SystemRoot || 'C:\\Windows'
    const child = spawn(`${root}\\System32\\taskmgr.exe`, [], { detached: true, stdio: 'ignore' })
    child.unref()
  }

  quitApp(): void {
    if (this.shouldDeferQuit()) {
      this.handleQuitAttempt()
      return
    }
    this.prepareToQuit()
    app.quit()
  }

  /** Dọn tài nguyên đúng một lần, dùng cho cả menu Thoát và sự kiện before-quit của hệ điều hành. */
  prepareToQuit(): void {
    if (this.preparedToQuit) return
    this.preparedToQuit = true
    this.quitting = true
    if (!this.initialized) return
    // Trạng thái khóa chỉ có hiệu lực trong vòng đời một lần chạy. Thoát êm hợp lệ (không còn khóa
    // hoặc đã xác thực "Thoát Privacy Guard") thì xóa cờ để lần mở sau/guardian không hiểu nhầm.
    try {
      if (!this.lockController.isLocked) this.lockState.setLocked(false)
    } catch {
      // bỏ qua
    }
    this.tamperGuard?.stop()
    try {
      this.lockController.stop()
    } catch {
      // bỏ qua
    }
    try {
      this.lockWindowManager.close()
    } catch {
      // bỏ qua
    }
    this.securityWatcher.stop()
    this.cameraMicWatcher.stop()
    this.presenceScanner.dispose()
    this.tray?.destroy()
    const win = this.dashboard
    this.dashboard = null
    if (win && !win.isDestroyed()) win.destroy()
  }
}
