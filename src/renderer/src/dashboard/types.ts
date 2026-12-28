import type { AppStateSnapshot, DashboardTab } from '../../../shared/types'

export type ToastTone = 'success' | 'error' | 'info' | 'warning'

export interface TabProps {
  state: AppStateSnapshot
  run: <T>(action: () => Promise<T>, successMessage?: string) => Promise<T | undefined>
  toast: (tone: ToastTone, message: string) => void
  navigate: (tab: DashboardTab) => void
}
