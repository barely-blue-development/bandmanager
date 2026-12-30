import { useRef, useState, type MouseEvent } from 'react'
import { Info } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { AnonymousBallotState } from '@/hooks/useAnonymousBallot'
import type { AnonymousDraft } from '@/lib/decision-participations'
import type { DecisionOption } from '@/lib/decision-systems'
import { ANONYMOUS_LABELS } from '../../decision-ui'
import { PrivacyBadge } from '../../PrivacyBadge'
import { BallotActionBar } from '../ballots/BallotActionBar'
import { ballotFocus, centerInView, FOCUS_OPTIONS, fromKeyboard, type BallotRevealHandle } from '../ballots/ballot-focus'
import { ApproveRejectBallot, AvailabilityBallot, ChoiceBallot, RatingBallot } from '../ballots/BallotInputs'
import { isPreferenceBallot, preferenceInstruction, preferenceMissingHint } from '../ballots/preference-ballot'
import { PreferenceBallotFields, SubmitHint } from '../ballots/PreferenceBallotFields'
import { AnonymousConfirmSheet } from './AnonymousConfirmSheet'
import { AnonymousSendError } from './AnonymousSendError'
import { AnonymousVoteStatus } from './AnonymousVoteStatus'

/**
 * Consigne sous le titre : celle du lot 3, sans « enregistrée aussitôt » (rien ne part au tap),
 * ou celle du lot 6, identique dans les deux modes.
 */
function instruction(draft: AnonymousDraft, allowMultiple: boolean): string[] {
  if (draft.system === 'availability') return ['Pour chaque date, dis si tu es dispo.']
  if (draft.system === 'rating') return ['Note les options de 1 à 5 ★.']
  if (draft.system === 'choice') return [allowMultiple ? 'Coche toutes celles qui te vont.' : 'Choisis une option.']
  if (isPreferenceBallot(draft)) return preferenceInstruction(draft.system)
  return []
}

interface BallotFieldsProps {
  draft: AnonymousDraft
  options: readonly DecisionOption[]
  allowMultiple: boolean
  disabled: boolean
  onChange: (draft: AnonymousDraft) => void
  /** Lot 6 : « Valider » touché avec des trous. */
  showMissing: boolean
  /** Lot 6 : le bulletin vient d'être complété, le focus va sur « Valider mon vote » (`keyboard` : voir `ballotFocus`). */
  onComplete: (keyboard: boolean) => void
  revealRef: React.Ref<BallotRevealHandle>
}

/** Les saisies des lots 1, 3 et 6, en sélection locale : un tap ne fait que sélectionner (spec Susan §4.2). */
function BallotFields({ draft, options, allowMultiple, disabled, onChange, showMissing, onComplete, revealRef }: BallotFieldsProps) {
  if (isPreferenceBallot(draft)) {
    return (
      <PreferenceBallotFields
        ballot={draft}
        options={options}
        disabled={disabled}
        showMissing={showMissing}
        onChange={onChange}
        onComplete={onComplete}
        handleRef={revealRef}
      />
    )
  }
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
  if (draft.system !== 'rating') return null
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

/**
 * Focus sur la 1re étoile d'une ligne de Noter (son arrêt de tabulation quand elle n'est pas
 * notée), puis la ligne est centrée à l'écran. La ligne est retrouvée par `data-ballot-option`
 * (RatingBallot), sans sélecteur à échapper.
 *
 * Le défilement natif du focus ne suffit pas à 375 px : il s'arrête au bord de l'écran. Mesuré :
 * l'étoile finissait sous l'en-tête fixe quand la ligne était juste au-dessus de l'écran, ou à
 * moitié sous la barre « Valider mon vote », qui couvre plus que le `scroll-padding` de 12rem.
 */
function focusRatingRow(container: HTMLElement | null, optionId: string) {
  const rows = container ? Array.from(container.querySelectorAll<HTMLElement>('[data-ballot-option]')) : []
  const row = rows.find((el) => el.dataset.ballotOption === optionId)
  const star = row?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')
  if (!row || !star) return
  star.focus(FOCUS_OPTIONS)
  centerInView(row)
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
  const hints = composing ? instruction(draft, allowMultiple) : []
  const preference = isPreferenceBallot(draft)
  const describedBy = [
    'anonymous-final-hint',
    progress.label && 'ballot-progress',
    preference && 'ballot-submit-hint',
  ]
    .filter(Boolean)
    .join(' ')
  const contentRef = useRef<HTMLDivElement>(null)
  const revealRef = useRef<BallotRevealHandle>(null)
  // Lot 6 : « Valider » touché avec des trous (message sous le bouton, « ⚠ À évaluer »).
  const [attempted, setAttempted] = useState(false)
  const missingHint = preference && attempted && !progress.complete ? preferenceMissingHint(draft, options.map((o) => o.id)) : null

  // R1 (Zoé, BAR-408) : en Noter, toutes les options doivent être notées (S3 de Charles). Un tap
  // sur « Valider mon vote » avant la fin amène le focus sur la première option non notée, au
  // lieu de ne rien faire. Rien ne s'ouvre et rien n'est envoyé. Autres systèmes : inchangé.
  const firstUnrated = draft.system === 'rating' ? options.find((o) => draft.ratings[o.id] === undefined) : undefined
  const onSubmit = (event: MouseEvent<HTMLButtonElement>) => {
    if (!progress.complete && firstUnrated) {
      focusRatingRow(contentRef.current, firstUnrated.id)
      return
    }
    // Lot 6 (B3, spec Susan §2.4 et §3.4) : rien ne s'ouvre ; le focus va sur ce qui manque.
    if (!progress.complete && preference) {
      setAttempted(true)
      revealRef.current?.revealFirstMissing(fromKeyboard(event))
      return
    }
    state.openSheet()
  }

  return (
    <>
      <Card data-testid="anonymous-ballot">
        <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0 p-4 pb-3">
          <CardTitle className="text-base font-semibold">
            Ton vote{versionNumber !== null && <span className="font-normal text-muted-foreground"> · V{versionNumber}</span>}
          </CardTitle>
          <PrivacyBadge privacy="anonymous" className="shrink-0" />
        </CardHeader>
        <CardContent ref={contentRef} className="space-y-3 p-4 pt-0">
          {hints.map((hint) => (
            <p key={hint} className="text-sm text-muted-foreground">
              {hint}
            </p>
          ))}
          {composing && (
            <BallotFields
              draft={draft}
              options={options}
              allowMultiple={allowMultiple}
              disabled={sending}
              onChange={state.setDraft}
              showMissing={attempted}
              onComplete={(keyboard) => state.submitRef.current?.focus(ballotFocus(keyboard, { preventScroll: true }))}
              revealRef={revealRef}
            />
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
            // Incomplet : variante secondaire plutôt qu'une opacité, libellé lisible en sombre (BAR-941).
            variant={progress.complete ? 'default' : 'secondary'}
            className="h-12 w-full md:w-auto"
            // Pas `disabled` : le bouton reste atteignable et annonce son état (maquettes du lot 3).
            aria-disabled={!progress.complete || undefined}
            aria-describedby={describedBy}
            onClick={onSubmit}
            data-testid="ballot-submit"
          >
            {ANONYMOUS_LABELS.submit}
          </Button>
          {preference && <SubmitHint text={missingHint} />}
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
