import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import { App } from './App'
import { watchServiceWorkerUpdates } from './lib/sw-update'
import { initTheme } from './lib/theme'
import './fonts.css'
import './index.css'

initTheme()

if (import.meta.env.PROD) {
  registerSW({
    immediate: true,
    onRegisteredSW: (_url, registration) => watchServiceWorkerUpdates(registration),
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
