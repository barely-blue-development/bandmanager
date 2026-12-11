import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { initTheme, readStoredTheme, THEME_STORAGE_KEY } from '@/lib/theme'

// BAR-136 : le thème mémorisé est appliqué au démarrage, sur toutes les pages.
type Listener = () => void
let systemDark = false
let listeners: Listener[] = []
const originalMatchMedia = window.matchMedia

beforeEach(() => {
  systemDark = false
  listeners = []
  localStorage.clear()
  // État de index.html avant le script : sombre par défaut.
  document.documentElement.classList.add('dark')
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    get matches() {
      return systemDark
    },
    media: query,
    addEventListener: (_: string, l: Listener) => listeners.push(l),
    removeEventListener: (_: string, l: Listener) => (listeners = listeners.filter((x) => x !== l)),
  })) as unknown as typeof window.matchMedia
})

afterEach(() => {
  window.matchMedia = originalMatchMedia
  document.documentElement.classList.remove('dark')
})

const isDark = () => document.documentElement.classList.contains('dark')

describe('initTheme', () => {
  it('thème « clair » mémorisé : classe dark retirée', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    initTheme()
    expect(isDark()).toBe(false)
  })

  it('thème « sombre » mémorisé : classe dark présente', () => {
    document.documentElement.classList.remove('dark')
    localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    initTheme()
    expect(isDark()).toBe(true)
  })

  it('aucun choix ou valeur inconnue : sombre par défaut', () => {
    initTheme()
    expect(isDark()).toBe(true)
    localStorage.setItem(THEME_STORAGE_KEY, 'violet')
    expect(readStoredTheme()).toBe('dark')
  })

  it('« système » respecte prefers-color-scheme et suit ses changements', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'system')
    const stop = initTheme()
    expect(isDark()).toBe(false)

    systemDark = true
    listeners.forEach((l) => l())
    expect(isDark()).toBe(true)

    stop()
    expect(listeners).toHaveLength(0)
  })

  it('changement du thème système ignoré si un thème fixe est choisi', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light')
    initTheme()
    systemDark = true
    listeners.forEach((l) => l())
    expect(isDark()).toBe(false)
  })
})
