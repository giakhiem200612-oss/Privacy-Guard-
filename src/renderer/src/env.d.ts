/// <reference types="vite/client" />
import type { PrivacyGuardApi } from '../../shared/api'

declare global {
  interface Window {
    privacyGuard: PrivacyGuardApi
  }
}

export {}
