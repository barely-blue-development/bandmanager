import { Check, CloudOff, Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import type { DraftSaveStatus } from '@/hooks/useDecisionDraft'

export const MESSAGE_HORS_LIGNE =
  'Pas de connexion. Ton brouillon est gardé : réessaie quand le réseau revient.'

/**
 * Indicateur de brouillon de la barre du haut (spec visuelle lot 2 §1). Partagé par la
 * création de décision et l'assistant de publication (BAR-214).
 */
export function DraftIndicator({ status, onRetry }: { status: DraftSaveStatus; onRetry: () => void }) {
  return (
    <div
      aria-live="polite"
      className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
      data-testid="decision-draft-status"
    >
      {status === 'saving' && (
        <>
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          <span>Enregistrement…</span>
        </>
      )}
      {status === 'saved' && (
        <>
          <Check className="h-3.5 w-3.5" aria-hidden="true" />
          <span>
            Brouillon<span className="hidden sm:inline"> enregistré</span>
          </span>
        </>
      )}
      {status === 'error' && (
        <>
          <CloudOff className="h-3.5 w-3.5 text-amber-800 dark:text-amber-400" aria-hidden="true" />
          <span className="text-amber-800 dark:text-amber-400">Non enregistré</span>
          <Button variant="link" size="sm" className="min-h-11 px-1" onClick={onRetry}>
            Réessayer
          </Button>
        </>
      )}
    </div>
  )
}
