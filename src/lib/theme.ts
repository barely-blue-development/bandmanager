// BAR-136 : thème de l'interface (clair / sombre / système), appliqué dès le chargement
// sur toutes les pages, et plus seulement dans Paramètres > Thème.
// Le script inline de index.html reprend la même logique avant le premier rendu (pas de flash) :
// garder les deux en phase (clé `theme`, défaut « sombre »).

export type Theme = 'light' | 'dark' | 'system'

export const THEME_STORAGE_KEY = 'theme'
export const DEFAULT_THEME: Theme = 'dark'

const SYSTEM_DARK_QUERY = '(prefers-color-scheme: dark)'

function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark' || value === 'system'
}

export function readStoredTheme(): Theme {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY)
    return isTheme(stored) ? stored : DEFAULT_THEME
  } catch {
    // Stockage indisponible (navigation privée stricte…) : thème par défaut.
    return DEFAULT_THEME
  }
}

export function storeTheme(theme: Theme): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // Choix appliqué pour la session, simplement non mémorisé.
  }
}

export function resolveTheme(theme: Theme): 'light' | 'dark' {
  if (theme !== 'system') return theme
  return window.matchMedia(SYSTEM_DARK_QUERY).matches ? 'dark' : 'light'
}

export function applyTheme(theme: Theme): void {
  document.documentElement.classList.toggle('dark', resolveTheme(theme) === 'dark')
}

/**
 * Applique le thème mémorisé et suit les changements du thème de l'appareil
 * quand « Système » est choisi. Renvoie la fonction de désabonnement.
 */
export function initTheme(): () => void {
  applyTheme(readStoredTheme())
  const mq = window.matchMedia(SYSTEM_DARK_QUERY)
  const onSystemChange = () => {
    if (readStoredTheme() === 'system') applyTheme('system')
  }
  mq.addEventListener('change', onSystemChange)
  return () => mq.removeEventListener('change', onSystemChange)
}
