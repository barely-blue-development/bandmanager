import { WifiOff } from 'lucide-react'
import { useOfflineStatus } from '@/hooks/useOfflineStatus'
import { OFFLINE_STATE_LABELS } from '@/lib/offline-status'

/** Indique si l'app peut être rechargée en mode avion (BAR-33). */
export function OfflineStatusRow() {
  const status = useOfflineStatus()
  const labels = status ? OFFLINE_STATE_LABELS[status.state] : null

  return (
    <div className="rounded-lg bg-muted/50 px-4 py-3" data-testid="offline-status">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-muted-foreground">
          <WifiOff className="h-4 w-4" />
          Hors ligne
        </span>
        <span
          className={
            status?.state === 'ready' ? 'font-medium text-green-600 dark:text-green-400' : 'font-medium'
          }
        >
          {labels?.label ?? 'Vérification…'}
        </span>
      </div>
      {labels && (
        <p className="mt-1 text-xs text-muted-foreground">
          {labels.hint}
          {status && status.precachedCount > 0 && ` (${status.precachedCount} fichiers en cache)`}
        </p>
      )}
    </div>
  )
}

/**
 * Ligne discrète « Version 0.1.0+xxxxxxx · Hors ligne : Prêt » (BAR-33, BAR-37).
 * Affichée sur la page de connexion : elle permet de vérifier la version et le
 * mode hors ligne d'une preview sans se connecter (la connexion Google d'une
 * preview renvoie vers la production si son adresse n'est pas autorisée dans Supabase).
 */
export function BuildStatusLine() {
  const status = useOfflineStatus()
  const label = status ? OFFLINE_STATE_LABELS[status.state].label : 'Vérification…'

  return (
    <p className="mt-2 text-xs text-muted-foreground/80" data-testid="build-status-line">
      Version <span className="font-mono">{__APP_BUILD_INFO__.version}</span> · Hors ligne : {label}
    </p>
  )
}
