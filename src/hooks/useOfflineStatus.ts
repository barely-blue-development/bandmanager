import { useEffect, useState } from 'react'
import { getOfflineStatus, type OfflineStatus } from '@/lib/offline-status'

/** État du mode hors ligne, mis à jour quand le service worker change. */
export function useOfflineStatus(): OfflineStatus | null {
  const [status, setStatus] = useState<OfflineStatus | null>(null)

  useEffect(() => {
    let cancelled = false
    const refresh = () => {
      getOfflineStatus()
        .then((next) => {
          if (!cancelled) setStatus(next)
        })
        .catch(() => {
          if (!cancelled) setStatus({ state: 'not-registered', precachedCount: 0 })
        })
    }

    refresh()
    const sw = 'serviceWorker' in navigator ? navigator.serviceWorker : undefined
    sw?.addEventListener('controllerchange', refresh)
    // L'installation (précache) n'émet pas d'événement côté page : on relit
    // l'état tant qu'il n'est pas définitif.
    const timer = window.setInterval(refresh, 2000)

    return () => {
      cancelled = true
      sw?.removeEventListener('controllerchange', refresh)
      window.clearInterval(timer)
    }
  }, [])

  return status
}
