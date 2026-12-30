import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import { App } from './App'
import { rememberDevBandChoice } from './lib/bands'
import { watchServiceWorkerUpdates } from './lib/sw-update'
import { initTheme } from './lib/theme'
import './fonts.css'
import './index.css'

initTheme()
// Préversions et local : `?groupe=<slug>` choisit le groupe de l'adresse (BAR-1173).
rememberDevBandChoice()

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
