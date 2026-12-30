import { useEffect, useRef } from 'react'

/**
 * Relance `retry` au retour du réseau (événement `online`) tant que `active` est vrai : une
 * lecture ratée hors ligne repart seule quand la connexion revient, sans attendre un tap sur
 * « Réessayer » (BAR-941). Même principe que la relecture du profil dans `AuthContext`.
 */
export function useRetryWhenOnline(active: boolean, retry: () => void): void {
  // Toujours la dernière fonction, sans réabonner l'écouteur à chaque rendu.
  const latest = useRef(retry)
  useEffect(() => {
    latest.current = retry
  })

  useEffect(() => {
    if (!active) return
    const onOnline = () => latest.current()
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [active])
}
