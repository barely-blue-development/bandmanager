import type { Ref } from 'react'

import { Button } from '@/components/ui/button'
import type { AnonymousSendError as SendError } from '@/hooks/useAnonymousBallot'
import { ANONYMOUS_LABELS, ANONYMOUS_OFFLINE_MESSAGE } from '../../decision-ui'

interface AnonymousSendErrorProps {
  error: SendError
  onRetry: () => void
  retryRef?: Ref<HTMLButtonElement>
  containerRef?: Ref<HTMLDivElement>
}

function messageOf(error: SendError): string {
  if (error.kind === 'offline') return ANONYMOUS_OFFLINE_MESSAGE
  if (error.kind === 'closed') return ANONYMOUS_LABELS.closedNotCounted
  return error.message
}

/**
 * Échec d'un envoi anonyme (spec Susan BAR-409 §4.5) : en colonne, le texte sur toute la
 * largeur et « Réessayer » dessous. Le message ne cite jamais le bulletin.
 *
 * Couleurs : celles de l'encadré d'erreur des bulletins du lot 3 (`OptionBallotCard`), et non
 * `text-destructive` sur `bg-destructive/10` : ce couple n'atteint pas le contraste AA
 * (≈ 3,3:1 en clair, ≈ 1,9:1 en sombre). Ici : ≈ 7,6:1 en clair, ≈ 8,5:1 en sombre.
 */
export function AnonymousSendError({ error, onRetry, retryRef, containerRef }: AnonymousSendErrorProps) {
  const canRetry = error.kind === 'offline' || (error.kind === 'refused' && error.retry)
  return (
    <div
      ref={containerRef}
      role="alert"
      tabIndex={-1}
      data-testid="anonymous-send-error"
      className="space-y-2 rounded-md border border-red-700/50 bg-red-50 p-3 text-sm text-red-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-red-500/50 dark:bg-red-950 dark:text-red-300"
    >
      <p className="leading-5">{messageOf(error)}</p>
      {canRetry && (
        <Button
          ref={retryRef}
          type="button"
          variant="outline"
          className="min-h-11 w-full md:w-auto"
          onClick={onRetry}
          data-testid="vote-retry"
        >
          {ANONYMOUS_LABELS.retry}
        </Button>
      )}
    </div>
  )
}
