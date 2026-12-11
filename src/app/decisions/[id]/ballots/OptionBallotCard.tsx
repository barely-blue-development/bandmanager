import { useEffect, useRef } from 'react'
import { Check, Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { DecisionBallotState } from '@/hooks/useDecisionBallot'
import { ballotSummary, isBallotEmpty, type DecisionOption, type OptionSystem } from '@/lib/decision-systems'
import { cn } from '@/lib/utils'
import { AvailabilityBallot, ChoiceBallot, RatingBallot } from './BallotInputs'

interface OptionBallotCardProps {
  system: OptionSystem
  allowMultiple: boolean
  options: readonly DecisionOption[]
  state: DecisionBallotState
  /** Votes fermés : décision close ou échéance passée. */
  isClosed: boolean
  versionNumber?: number | null
}

function instruction(system: OptionSystem, allowMultiple: boolean): string {
  if (system === 'availability') return 'Pour chaque date, dis si tu es dispo.'
  if (system === 'rating') return 'Note chaque option de 1 à 5 ★.'
  return allowMultiple ? 'Coche toutes celles qui te vont.' : 'Choisis une option.'
}

/**
 * Bloc « Ton vote » des systèmes à options (maquettes BAR-167 §2-4) : saisie, compteur,
 * « Valider mon vote » fixé en bas (au-dessus de la navigation mobile), puis
 * « ✓ Ton vote : … · Modifier ».
 */
export function OptionBallotCard({ system, allowMultiple, options, state, isClosed, versionNumber = null }: OptionBallotCardProps) {
  const { ballot, confirmed, hasVote, editing, pending, failure, progress, missing } = state
  const sending = pending !== null
  const canEdit = !isClosed && editing
  const listRef = useRef<HTMLDivElement>(null)
  const summary = hasVote ? ballotSummary(confirmed, options) : ''

  // La barre fixe ne doit pas masquer le champ focalisé (WCAG 2.4.11).
  useEffect(() => {
    if (!canEdit) return
    const root = document.documentElement
    const previous = root.style.scrollPaddingBottom
    const previousPadding = document.body.style.paddingBottom
    root.style.scrollPaddingBottom = '12rem'
    // Réserve la hauteur de la barre fixe en bas de page (rien de masqué sous elle).
    document.body.style.paddingBottom = '8rem'
    return () => {
      root.style.scrollPaddingBottom = previous
      document.body.style.paddingBottom = previousPadding
    }
  }, [canEdit])

  const validate = async () => {
    const firstMissing = await state.submit()
    if (firstMissing) {
      const target = listRef.current?.querySelector<HTMLElement>(`[data-ballot-option="${firstMissing}"] [role="radio"]`)
      target?.focus()
      target?.scrollIntoView?.({ block: 'center' })
    }
  }

  let statusText: string
  if (isClosed) statusText = hasVote ? `Vote clos — ton vote : ${summary}` : "Vote clos — tu n'as pas voté"
  else if (pending === 'vote') statusText = 'Envoi de ton vote…'
  else if (pending === 'remove') statusText = 'Retrait du vote…'
  else if (hasVote && !editing) statusText = `Ton vote : ${summary}`
  else if (hasVote) statusText = 'Modification en cours : ton vote enregistré compte tant que tu ne valides pas.'
  else statusText = "Tu n'as pas encore voté."

  const incomplete = !progress.complete

  return (
    <>
      <Card data-testid="option-ballot">
        <CardHeader className="p-4 pb-2">
          <CardTitle className="text-base font-semibold">
            Ton vote{versionNumber !== null && <span className="font-normal text-muted-foreground"> · V{versionNumber}</span>}
          </CardTitle>
          {!isClosed && <p className="text-sm text-muted-foreground">{instruction(system, allowMultiple)}</p>}
        </CardHeader>
        <CardContent className="space-y-3 p-4 pt-0">
          {(!isClosed || !isBallotEmpty(ballot)) && (
            <div ref={listRef} className={cn(!canEdit && 'pointer-events-none')} aria-disabled={!canEdit || undefined}>
              {ballot.system === 'availability' && (
                <AvailabilityBallot
                  options={options}
                  answers={ballot.answers}
                  disabled={!canEdit || sending}
                  missing={missing}
                  onChange={(id, value) => state.setBallot({ ...ballot, answers: { ...ballot.answers, [id]: value } })}
                />
              )}
              {ballot.system === 'choice' && (
                <ChoiceBallot
                  options={options}
                  selected={ballot.selected}
                  multiple={allowMultiple}
                  disabled={!canEdit || sending}
                  onChange={(selected) => state.setBallot({ ...ballot, selected })}
                />
              )}
              {ballot.system === 'rating' && (
                <RatingBallot
                  options={options}
                  ratings={ballot.ratings}
                  disabled={!canEdit || sending}
                  missing={missing}
                  onChange={(id, value) => {
                    const ratings = { ...ballot.ratings }
                    if (value === null) delete ratings[id]
                    else ratings[id] = value
                    state.setBallot({ ...ballot, ratings })
                  }}
                />
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-2">
            <p aria-live="polite" className="flex items-center gap-1.5 text-sm text-muted-foreground" data-testid="my-vote-status">
              {hasVote && !editing && !isClosed && !sending && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
              {statusText}
            </p>
            {hasVote && !editing && !isClosed && !sending && (
              <Button type="button" variant="link" className="min-h-11 px-1" onClick={state.startEditing} data-testid="ballot-edit">
                Modifier
              </Button>
            )}
          </div>

          {failure && (
            <div
              role="alert"
              className="flex items-center justify-between gap-3 rounded-md border border-red-700/50 bg-red-50 p-2 pl-3 text-sm text-red-800 dark:border-red-500/50 dark:bg-red-950 dark:text-red-300"
            >
              {failure.refusal ? (
                <span>{failure.refusal}</span>
              ) : (
                <>
                  <span>{failure.action === 'remove' ? "Ton vote n'a pas été retiré." : "Ton vote n'a pas été envoyé."}</span>
                  <Button type="button" variant="outline" className="min-h-11 shrink-0" disabled={sending} onClick={() => void state.retry()}>
                    Réessayer
                  </Button>
                </>
              )}
            </div>
          )}

          {!isClosed && hasVote && (
            <div className="flex flex-wrap gap-x-4">
              {editing && (
                <Button type="button" variant="link" className="-ml-1 min-h-11 px-1 text-muted-foreground" disabled={sending} onClick={state.cancelEditing}>
                  Annuler la modification
                </Button>
              )}
              <Button
                type="button"
                variant="link"
                className="-ml-1 min-h-11 px-1 text-muted-foreground"
                disabled={sending}
                aria-busy={pending === 'remove' || undefined}
                onClick={() => void state.remove()}
              >
                Retirer mon vote
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {canEdit && (
        <>
          <div
            className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-40 border-t border-border bg-background/95 px-4 pb-3 pt-3 backdrop-blur md:static md:z-auto md:border-0 md:bg-transparent md:p-0 md:backdrop-blur-none"
            data-testid="ballot-action-bar"
          >
            <div className="mx-auto max-w-2xl space-y-2 md:flex md:flex-col md:items-end">
              <p id="ballot-progress" className="text-sm text-muted-foreground" data-testid="ballot-progress">
                {progress.label}
              </p>
              <Button
                size="lg"
                className={cn('h-12 w-full md:w-auto', incomplete && 'opacity-50')}
                // Pas `disabled` : un toucher sur un bulletin incomplet signale ce qui manque (maquettes §2).
                aria-disabled={incomplete || sending || undefined}
                aria-describedby="ballot-progress"
                aria-busy={pending === 'vote' || undefined}
                onClick={() => {
                  if (!sending) void validate()
                }}
                data-testid="ballot-submit"
              >
                {pending === 'vote' && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                {pending === 'vote' ? 'Envoi en cours…' : hasVote ? 'Valider ma modification' : 'Valider mon vote'}
              </Button>
            </div>
          </div>
        </>
      )}
    </>
  )
}
