import { useCallback, useSyncExternalStore } from 'react'

/** Point de rupture `md` de Tailwind : au-delà, la mise en page « bureau ». */
export const DESKTOP_MEDIA_QUERY = '(min-width: 768px)'

function matches(query: string): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches
}

/** Suit une media query CSS (`(min-width: 768px)`…) et se met à jour quand elle change. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
      const list = window.matchMedia(query)
      list.addEventListener?.('change', onChange)
      return () => list.removeEventListener?.('change', onChange)
    },
    [query]
  )
  return useSyncExternalStore(
    subscribe,
    () => matches(query),
    () => false
  )
}
