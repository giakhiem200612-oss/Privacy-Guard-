import { createRoot } from 'react-dom/client'
import '../styles.css'
import { LockScreen } from './LockScreen'

createRoot(document.getElementById('root') as HTMLElement).render(<LockScreen />)
