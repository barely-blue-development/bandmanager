import { Info } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { AnonymousBallotState } from '@/hooks/useAnonymousBallot'
import type { AnonymousDraft } from '@/lib/decision-participations'
import type { DecisionOption } from '@/lib/decision-systems'
import { cn } from '@/lib/utils'
import { ANONYMOUS_LABELS } from '../../decision-ui'
import { PrivacyBadge } from '../../PrivacyBadge'
import { BallotActionBar } from '../ballots/BallotActionBar'
import { ApproveRejectBallot, AvailabilityBallot, ChoiceBallot, RatingBallot } from '../ballots/BallotInputs'
import { AnonymousConfirmSheet } from './AnonymousConfirmSheet'
import { AnonymousSendError } from './AnonymousSendError'
import { AnonymousVoteStatus } from './AnonymousVoteStatus'

/** Consigne sous le titre : celle du lot 3, sans « enregistrée aussitôt » (rien ne part au tap). */
function instruction(draft: AnonymousDraft, allowMultiple: boolean): string | null {
  if (draft.system === 'availability') return 'Pour chaque date, dis si tu es dispo.'
  if (draft.system === 'rating') return 'Note les options de 1 à 5 ★.'
  if (draft.system === 'choice') return allowMultiple ? 'Coche toutes celles qui te vont.' : 'Choisis une option.'
  return null
}

interface BallotFieldsProps {
  draft: AnonymousDraft
  options: readonly DecisionOption[]
  allowMultiple: boolean
  disabled: boolean
  onChange: (draft: AnonymousDraft) => void
}

/** Les saisies des lots 1 et 3, en sélection locale : un tap ne fait que sélectionner (spec Susan §4.2). */
function BallotFields({ draft, options, allowMultiple, disabled, onChange }: BallotFieldsProps) {
  if (draft.system === 'approve_reject') {
    return <ApproveRejectBallot value={draft.vote} disabled={disabled} onSelect={(vote) => onChange({ system: 'approve_reject', vote })} />
  }
  if (draft.system === 'availability') {
    return (
      <AvailabilityBallot
        options={options}
        answers={draft.answers}
        disabled={disabled}
        onChange={(id, value) => onChange({ ...draft, answers: { ...draft.answers, [id]: value } })}
      />
    )
  }
  if (draft.system === 'choice') {
    return (
      <ChoiceBallot
        options={options}
        selected={draft.selected}
        multiple={allowMultiple}
        disabled={disabled}
        onChange={(selected) => onChange({ ...draft, selected })}
      />
    )
  }
  return (
    <RatingBallot
      options={options}
      ratings={draft.ratings}
      disabled={disabled}
      onChange={(id, value) => {
        const ratings = { ...draft.ratings }
        if (value === null) delete ratings[id]
        else ratings[id] = value
        onChange({ ...draft, ratings })
      }}
    />
  )
}

interface AnonymousBallotCardProps {
  allowMultiple: boolean
  /** Options de la dernière version (celle du bulletin). */
  options: readonly DecisionOption[]
  state: AnonymousBallotState
  /** Votes fermés : échéance passée (décision pas encore close par la base). */
  votesClosed: boolean
  versionNumber?: number | null
}

/**
 * Bloc « Ton vote » d'une décision anonyme ouverte (spec Susan BAR-409 §4) : on compose,
 * « Valider mon vote » ouvre la feuille, puis « Tu as voté. ». Pas de « Modifier » ni de
 * « Retirer mon vote » : le vote est définitif.
 */
export function AnonymousBallotCard({ allowMultiple, options, state, votesClosed, versionNumber = null }: AnonymousBallotCardProps) {
  const { draft, progress, voted, sending, error } = state
  const closed = votesClosed || state.closedByServer
  // Refus définitif : le bulletin se ferme, seul le message reste (renvoyer échouerait toujours).
  const denied = error?.kind === 'denied'
  const composing = !closed && !voted && !denied
  const hint = composing ? instruction(draft, allowMultiple) : null
  const describedBy = progress.label ? 'anonymous-final-hint ballot-progress' : 'anonymous-final-hint'

  return (
    <>
      <Card data-testid="anonymous-ballot">
        <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0 p-4 pb-3">
          <CardTitle className="text-base font-semibold">
            Ton vote{versionNumber !== null && <span className="font-normal text-muted-foreground"> · V{versionNumber}</span>}
          </CardTitle>
          <PrivacyBadge privacy="anonymous" className="shrink-0" />
        </CardHeader>
        <CardContent className="space-y-3 p-4 pt-0">
          {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
          {composing && (
            <BallotFields draft={draft} options={options} allowMultiple={allowMultiple} disabled={sending} onChange={state.setDraft} />
          )}
          {error && (
            <AnonymousSendError error={error} onRetry={state.retry} retryRef={state.retryRef} containerRef={state.errorRef} />
          )}
          {(voted || closed) && <AnonymousVoteStatus voted={voted} closed={closed} titleRef={state.statusRef} />}
        </CardContent>
      </Card>

      {composing && (
        <BallotActionBar>
          <p id="anonymous-final-hint" className="flex items-start gap-1.5 text-sm font-medium text-foreground" data-testid="anonymous-final-hint">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            {ANONYMOUS_LABELS.finalHint}
          </p>
          {progress.label && (
            <p id="ballot-progress" className="text-sm text-muted-foreground" data-testid="ballot-progress">
              {progress.label}
            </p>
          )}
          <Button
            ref={state.submitRef}
            size="lg"
            className={cn('h-12 w-full md:w-auto', !progress.complete && 'opacity-50')}
            // Pas `disabled` : le bouton reste atteignable et annonce son état (maquettes du lot 3).
            aria-disabled={!progress.complete || undefined}
            aria-describedby={describedBy}
            onClick={state.openSheet}
            data-testid="ballot-submit"
          >
            {ANONYMOUS_LABELS.submit}
          </Button>
        </BallotActionBar>
      )}

      {composing && state.sheetOpen && (
        <AnonymousConfirmSheet
          draft={draft}
          options={options}
          sending={sending}
          onSend={() => void state.send()}
          onCancel={state.closeSheet}
          onCloseAutoFocus={state.onSheetCloseAutoFocus}
        />
      )}
    </>
  )
}
