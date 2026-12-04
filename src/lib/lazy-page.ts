import { lazy, type ComponentType } from 'react'

/**
 * Chargement différé des pages (découpage du bundle par route).
 *
 * Après un déploiement, le service worker (`autoUpdate` + `skipWaiting`)
 * remplace le précache : un onglet resté ouvert sur l'ancienne version peut
 * alors demander un chunk dont le hash n'existe plus. Dans ce cas on recharge
 * la page une seule fois pour récupérer le nouvel `index.html` ; si l'échec
 * persiste (vraie panne réseau hors précache), l'erreur est propagée.
 */
export const CHUNK_RELOAD_KEY = 'bm:chunk-reload'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyComponent = ComponentType<any>

export async function importWithReload<T>(loader: () => Promise<T>): Promise<T> {
  try {
    const mod = await loader()
    sessionStorage.removeItem(CHUNK_RELOAD_KEY)
    return mod
  } catch (error) {
    if (!sessionStorage.getItem(CHUNK_RELOAD_KEY)) {
      sessionStorage.setItem(CHUNK_RELOAD_KEY, '1')
      window.location.reload()
      // La page va se recharger : on ne résout jamais pour éviter un flash d'erreur.
      return new Promise<T>(() => {})
    }
    throw error
  }
}

/** Page exportée par défaut (`export default function …`). */
export function lazyPage<C extends AnyComponent>(loader: () => Promise<{ default: C }>) {
  return lazy(() => importWithReload(loader))
}

/** Page exportée nommément (`export function SettingsProfilePage …`). */
export function lazyNamedPage<M extends Record<string, unknown>, K extends keyof M & string>(
  loader: () => Promise<M>,
  name: K
) {
  return lazy(async () => {
    const mod = await importWithReload(loader)
    return { default: mod[name] as AnyComponent }
  })
}
