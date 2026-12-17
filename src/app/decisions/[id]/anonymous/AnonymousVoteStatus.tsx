import { useEffect, useId, useRef, type Ref } from 'react'
import { Check, Minus } from 'lucide-react'

import { cn } from '@/lib/utils'
import { ANONYMOUS_LABELS } from '../../decision-ui'

interface AnonymousVoteStatusProps {
  /** Le membre connecté a voté (sa participation existe) — jamais ce qu'il a voté. */
  voted: boolean
  /** Votes fermés : décision close, échéance passée, ou refus « vote clos » du serveur. */
  closed: boolean
  /** Titre du bloc : cible du focus après l'envoi (spec Susan BAR-409 §4.4). */
  titleRef?: Ref<HTMLParagraphElement>
  /** Place le focus sur le titre à l'affichage (fiche close juste après un refus « vote clos »). */
  autoFocus?: boolean
}

/**
 * « Tu as voté. » et ses variantes « Vote clos » (spec Susan BAR-409 §4.4). Remplace toute la
 * zone de saisie : aucun bouton, aucune surbrillance, aucun attribut ne rappelle le choix.
 */
export function AnonymousVoteStatus({ voted, closed, titleRef, autoFocus = false }: AnonymousVoteStatusProps) {
  const descriptionId = useId()
  const localRef = useRef<HTMLParagraphElement | null>(null)
  const sent = voted && !closed

  useEffect(() => {
    if (autoFocus) localRef.current?.focus()
    // Au montage seulement : on ne vole pas le focus à chaque relecture de la fiche.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const setTitle = (node: HTMLParagraphElement | null) => {
    localRef.current = node
    if (typeof titleRef === 'function') titleRef(node)
    else if (titleRef) titleRef.current = node
  }

  const title = sent ? ANONYMOUS_LABELS.sentTitle : voted ? ANONYMOUS_LABELS.closedVoted : ANONYMOUS_LABELS.closedNotVoted
  const Icon = voted ? Check : Minus

  return (
    <div
      className="flex items-start gap-3 rounded-md border border-border p-3"
      data-testid={sent ? 'anonymous-vote-sent' : 'anonymous-vote-closed'}
    >
      <span
        className={cn(
          'flex h-8 w-8 shrink-0 items-center justify-center rounded-full',
          voted ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'
        )}
        aria-hidden="true"
      >
        <Icon className="h-4 w-4" />
      </span>
      <div className="space-y-0.5">
        <p
          ref={setTitle}
          tabIndex={-1}
          aria-describedby={sent ? descriptionId : undefined}
          className="rounded-sm text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {title}
        </p>
        {sent && (
          <p id={descriptionId} className="text-sm text-muted-foreground">
            {ANONYMOUS_LABELS.sentDescription}
          </p>
        )}
      </div>
    </div>
  )
}
