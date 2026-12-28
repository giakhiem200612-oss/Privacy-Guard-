import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Cấu hình 3 tiến trình của Electron:
// - main: dịch vụ nền, cửa sổ, tray, idle/lock, watcher
// - preload: cầu nối IPC an toàn (contextBridge)
// - renderer: 3 trang HTML (dashboard, lock overlay, scanner ẩn)
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/main/index.ts'),
          // Tiến trình canh gác chạy bằng chế độ Node của Electron (ELECTRON_RUN_AS_NODE) — nhẹ, không cửa sổ.
          guardian: resolve(__dirname, 'src/main/guardian.ts')
        }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts')
        }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    base: './',
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        input: {
          dashboard: resolve(__dirname, 'src/renderer/index.html'),
          lock: resolve(__dirname, 'src/renderer/lock.html'),
          scanner: resolve(__dirname, 'src/renderer/scanner.html')
        }
      }
    }
  }
})
