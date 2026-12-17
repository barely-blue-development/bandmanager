import { useEffect } from 'react'
import { Check, Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useBottomBarHeight } from '@/hooks/useBottomBarHeight'
import type { DecisionBallotState } from '@/hooks/useDecisionBallot'
import {
  AVAILABILITY_LABEL,
  ballotSummary,
  isBallotEmpty,
  optionLabel,
  type Ballot,
  type DecisionOption,
  type OptionSystem,
} from '@/lib/decision-systems'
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
  if (system === 'availability') return 'Pour chaque date, dis si tu es dispo. Chaque réponse est enregistrée aussitôt.'
  if (system === 'rating') return 'Note les options de 1 à 5 ★. Chaque note est enregistrée aussitôt.'
  return allowMultiple ? 'Coche toutes celles qui te vont.' : 'Choisis une option.'
}

/** Annonce après un enregistrement à chaque tap : « Enregistré : Si besoin pour sam. 12 déc. ». */
function savedAnnouncement(ballot: Ballot, optionId: string, options: readonly DecisionOption[]): string {
  const option = options.find((o) => o.id === optionId)
  if (!option) return ''
  const label = optionLabel(option)
  if (ballot.system === 'availability') {
    const value = ballot.answers[optionId]
    return value ? `Enregistré : ${AVAILABILITY_LABEL[value]} pour ${label}.` : ''
  }
  if (ballot.system === 'rating') {
    const value = ballot.ratings[optionId]
    return value ? `Enregistré : ${value}/5 pour ${label}.` : `Note effacée pour ${label}.`
  }
  return ''
}

/**
 * Bloc « Ton vote » des systèmes à options.
 *
 * - Disponibilités, Noter (BAR-203) : chaque tap enregistre le vote, un bulletin partiel
 *   compte ; pas de bouton « Valider ». Échec : message sur la ligne et « Réessayer ».
 * - Choisir une option (maquettes BAR-167 §3) : « Valider mon vote » fixé en bas (au-dessus
 *   de la navigation mobile), puis « ✓ Ton vote : … · Modifier ».
 */
export function OptionBallotCard({ system, allowMultiple, options, state, isClosed, versionNumber = null }: OptionBallotCardProps) {
  const { instant, ballot, confirmed, hasVote, editing, pending, failure, progress, savingOption, lastSaved } = state
  const sending = pending !== null
  const removing = pending === 'remove'
  const canEdit = !isClosed && editing
  const summary = hasVote ? ballotSummary(confirmed, options) : ''
  // Choisir : saisie bloquée pendant l'envoi. À chaque tap : on peut continuer à répondre.
  const inputsDisabled = !canEdit || (instant ? removing : sending)
  const showActionBar = canEdit && !instant
  const rowFailure = instant && failure?.action === 'vote' && !failure.refusal && failure.optionId ? failure : null
  // Les notifications s'affichent au-dessus de la barre fixe, pas sur « Valider mon vote » (BAR-406).
  const actionBarRef = useBottomBarHeight()

  // La barre fixe ne doit pas masquer le champ focalisé (WCAG 2.4.11).
  useEffect(() => {
    if (!showActionBar) return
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
  }, [showActionBar])

  let statusText: string
  if (isClosed) statusText = hasVote ? `Vote clos — ton vote : ${summary}` : "Vote clos — tu n'as pas voté"
  else if (removing) statusText = 'Retrait du vote…'
  else if (instant) statusText = hasVote ? `Ton vote : ${summary}` : "Tu n'as pas encore voté."
  else if (pending === 'vote') statusText = 'Envoi de ton vote…'
  else if (hasVote && !editing) statusText = `Ton vote : ${summary}`
  else if (hasVote) statusText = 'Modification en cours : ton vote enregistré compte tant que tu ne valides pas.'
  else statusText = "Tu n'as pas encore voté."

  const showCheck = hasVote && !isClosed && !removing && (instant || (!editing && !sending))
  const announcement = instant && lastSaved && !isClosed ? savedAnnouncement(confirmed, lastSaved, options) : ''
  const incomplete = !progress.complete

  const renderRowStatus = (optionId: string) =>
    rowFailure?.optionId === optionId ? (
      <div
        role="alert"
        className="flex items-center justify-between gap-3 rounded-md border border-red-700/50 bg-red-50 p-2 pl-3 text-sm text-red-800 dark:border-red-500/50 dark:bg-red-950 dark:text-red-300"
        data-testid="ballot-row-error"
      >
        <span>{rowFailure.offline ? "Pas de connexion — ton choix n'est pas enregistré." : "Ton choix n'a pas été enregistré."}</span>
        <Button type="button" variant="outline" className="min-h-11 shrink-0" onClick={() => void state.retry()}>
          Réessayer
        </Button>
      </div>
    ) : null

  return (
    <>
      <Card data-testid="option-ballot">
        <CardHeader className="p-4 pb-2">
          <CardTitle className="text-base font-semibold">
            Ton vote{versionNumber !== null && <span className="font-normal text-muted-foreground"> · V{versionNumber}</span>}
          </CardTitle>
          {!isClosed && <p className="text-sm text-muted-foreground">{instruction(system, allowMultiple)}</p>}
          {!isClosed && instant && (
            <p className="text-xs text-muted-foreground" data-testid="ballot-progress">
              {progress.label}
            </p>
          )}
        </CardHeader>
        <CardContent className="space-y-3 p-4 pt-0">
          {(!isClosed || !isBallotEmpty(ballot)) && (
            <div className={cn(!canEdit && 'pointer-events-none')} aria-disabled={!canEdit || undefined}>
              {ballot.system === 'availability' && (
                <AvailabilityBallot
                  options={options}
                  answers={ballot.answers}
                  disabled={inputsDisabled}
                  savingOption={savingOption}
                  renderRowStatus={renderRowStatus}
                  onChange={(id, value) => {
                    if (ballot.answers[id] === value) return
                    state.answer(id, { ...ballot, answers: { ...ballot.answers, [id]: value } })
                  }}
                />
              )}
              {ballot.system === 'choice' && (
                <ChoiceBallot
                  options={options}
                  selected={ballot.selected}
                  multiple={allowMultiple}
                  disabled={inputsDisabled}
                  onChange={(selected) => state.setBallot({ ...ballot, selected })}
                />
              )}
              {ballot.system === 'rating' && (
                <RatingBallot
                  options={options}
                  ratings={ballot.ratings}
                  disabled={inputsDisabled}
                  savingOption={savingOption}
                  renderRowStatus={renderRowStatus}
                  onChange={(id, value) => {
                    if ((ballot.ratings[id] ?? null) === value) return
                    const ratings = { ...ballot.ratings }
                    if (value === null) delete ratings[id]
                    else ratings[id] = value
                    state.answer(id, { ...ballot, ratings })
                  }}
                />
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-x-2">
            <p aria-live="polite" className="flex items-center gap-1.5 text-sm text-muted-foreground" data-testid="my-vote-status">
              {showCheck && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
              {announcement && <span className="sr-only">{announcement} </span>}
              {statusText}
            </p>
            {!instant && hasVote && !editing && !isClosed && !sending && (
              <Button type="button" variant="link" className="min-h-11 px-1" onClick={state.startEditing} data-testid="ballot-edit">
                Modifier
              </Button>
            )}
          </div>

          {failure && !rowFailure && (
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
              {!instant && editing && (
                <Button type="button" variant="link" className="-ml-1 min-h-11 px-1 text-muted-foreground" disabled={sending} onClick={state.cancelEditing}>
                  Annuler la modification
                </Button>
              )}
              <Button
                type="button"
                variant="link"
                className="-ml-1 min-h-11 px-1 text-muted-foreground"
                disabled={sending}
                aria-busy={removing || undefined}
                onClick={() => void state.remove()}
              >
                Retirer mon vote
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {showActionBar && (
        <div
          ref={actionBarRef}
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
              // Pas `disabled` : le bouton reste atteignable et annonce son état (maquettes §3).
              aria-disabled={incomplete || sending || undefined}
              aria-describedby="ballot-progress"
              aria-busy={pending === 'vote' || undefined}
              onClick={() => {
                if (!sending) void state.submit()
              }}
              data-testid="ballot-submit"
            >
              {pending === 'vote' && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              {pending === 'vote' ? 'Envoi en cours…' : hasVote ? 'Valider ma modification' : 'Valider mon vote'}
            </Button>
          </div>
        </div>
      )}
    </>
  )
}
