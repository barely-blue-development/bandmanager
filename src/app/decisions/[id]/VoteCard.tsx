import { Check, Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { DecisionVoteState } from '@/hooks/useDecisionVote'
import { VOTE_CONFIG } from '@/lib/decisions'
import { cn } from '@/lib/utils'
import { VOTE_ICONS, VOTE_ORDER, VOTE_STYLES } from '../decision-ui'

interface VoteCardProps {
  state: DecisionVoteState
  isClosed: boolean
  /** Numéro de la version votée, affiché quand la décision en a plusieurs (BAR-141). */
  versionNumber?: number | null
}

/** Bloc « Ton vote », placé juste sous le titre de la décision (BAR-104, parcours §1-3). */
export function VoteCard({ state, isClosed, versionNumber = null }: VoteCardProps) {
  const { vote, pending, failure, cast, remove, retry } = state
  const isBusy = pending !== null

  let statusText: string
  if (isClosed) statusText = vote ? `Vote clos — ton vote : ${VOTE_CONFIG[vote].label}` : "Vote clos — tu n'as pas voté"
  else if (pending === 'remove') statusText = 'Retrait du vote…'
  else if (pending) statusText = `Envoi de ton vote : ${VOTE_CONFIG[pending].label}…`
  else statusText = vote ? `Ton vote : ${VOTE_CONFIG[vote].label}` : "Tu n'as pas encore voté."

  return (
    <Card>
      <CardHeader className="p-4 pb-3">
        <CardTitle className="text-base font-semibold">
          Ton vote{versionNumber !== null && <span className="font-normal text-muted-foreground"> · V{versionNumber}</span>}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 p-4 pt-0">
        {!isClosed && (
          <div role="group" aria-label="Ton vote" className="grid grid-cols-3 gap-2">
            {VOTE_ORDER.map((value) => {
              const selected = vote === value
              const sending = pending === value
              const Icon = sending ? Loader2 : selected ? Check : VOTE_ICONS[value]
              return (
                <Button
                  key={value}
                  type="button"
                  variant="outline"
                  aria-pressed={selected}
                  aria-busy={sending || undefined}
                  disabled={isBusy}
                  onClick={() => void cast(value)}
                  className={cn(
                    'h-auto min-h-11 flex-col gap-1 px-1 py-2 text-sm font-semibold sm:flex-row sm:gap-2',
                    selected && VOTE_STYLES[value].selected
                  )}
                >
                  <Icon className={cn('h-4 w-4 shrink-0', sending && 'animate-spin')} aria-hidden="true" />
                  <span>{VOTE_CONFIG[value].label}</span>
                </Button>
              )
            })}
          </div>
        )}

        <p aria-live="polite" className="text-sm text-muted-foreground" data-testid="my-vote-status">
          {statusText}
        </p>

        {failure && (
          // Couleurs des encadrés d'erreur des bulletins du lot 3 (OptionBallotCard) : `text-destructive`
          // sur `bg-destructive/10` restait sous le contraste AA (3,3:1 en clair, 1,9:1 en sombre).
          // Ici 7,6:1 en clair et 8,5:1 en sombre (BAR-462, revue PR #119).
          <div
            role="alert"
            data-testid="vote-error"
            className="flex items-center justify-between gap-3 rounded-md border border-red-700/50 bg-red-50 p-2 pl-3 text-sm text-red-800 dark:border-red-500/50 dark:bg-red-950 dark:text-red-300"
          >
            {failure.refusal ? (
              // Refus de la base (BAR-134) : message lisible, pas de « Réessayer » inutile.
              <span>{failure.refusal}</span>
            ) : (
              <>
                <span>{failure.action === 'remove' ? "Ton vote n'a pas été retiré." : "Ton vote n'a pas été envoyé."}</span>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 shrink-0"
                  disabled={isBusy}
                  onClick={() => void retry()}
                >
                  Réessayer
                </Button>
              </>
            )}
          </div>
        )}

        {!isClosed && vote && (
          <Button
            type="button"
            variant="link"
            className="-ml-1 h-11 px-1 text-muted-foreground"
            disabled={isBusy}
            aria-busy={pending === 'remove' || undefined}
            onClick={() => void remove()}
          >
            Retirer mon vote
          </Button>
        )}
      </CardContent>
    </Card>
  )
}
