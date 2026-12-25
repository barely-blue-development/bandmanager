import { useRef, useState, type MouseEvent } from 'react'
import { Check, ChevronDown, ChevronUp, Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { DecisionBallotState } from '@/hooks/useDecisionBallot'
import { optionLabel, type DecisionOption, type PreferenceSystem } from '@/lib/decision-systems'
import { rankingLine, rankingSummary } from '../../decision-preference-ui'
import { PrivacyBadge } from '../../PrivacyBadge'
import { BallotActionBar } from './BallotActionBar'
import { ballotFocus, fromKeyboard, type BallotRevealHandle } from './ballot-focus'
import { MentionsReadOnly } from './MentionsBallot'
import { isPreferenceBallot, preferenceBallotLine, preferenceInstruction, preferenceMissingHint } from './preference-ballot'
import { PreferenceBallotFields, SubmitHint } from './PreferenceBallotFields'
import { RankingReadOnly } from './RankingBallot'

interface PreferenceBallotCardProps {
  system: PreferenceSystem
  /** Options de la dernière version (celle du bulletin), dans l'ordre de l'auteur. */
  options: readonly DecisionOption[]
  state: DecisionBallotState
  /** Votes fermés : décision close ou échéance passée. */
  isClosed: boolean
  versionNumber?: number | null
}

const ALERT =
  'flex flex-wrap items-center justify-between gap-3 rounded-md border border-red-700/50 bg-red-50 p-2 pl-3 text-sm text-red-800 dark:border-red-500/50 dark:bg-red-950 dark:text-red-300'

/**
 * « Ton vote » nominatif de Mentions, Classer et Élimination (parcours de Zoé BAR-875 §2 et §3,
 * spec de Susan BAR-876 §2 à §4). Le bulletin se compose en mémoire et part **complet**, une
 * seule fois, par « Valider mon vote » (B3) ; ensuite « ✓ Ton vote est enregistré · Modifier ».
 * Hors ligne ou en erreur, le bulletin composé reste à l'écran.
 */
export function PreferenceBallotCard({ system, options, state, isClosed, versionNumber = null }: PreferenceBallotCardProps) {
  const { ballot, confirmed, hasVote, editing, pending, failure, progress } = state
  const sending = pending !== null
  const removing = pending === 'remove'
  const composing = !isClosed && editing
  const optionIds = options.map((o) => o.id)
  const revealRef = useRef<BallotRevealHandle>(null)
  const submitRef = useRef<HTMLButtonElement>(null)
  // « Valider » touché avec des trous : message sous le bouton, « ⚠ À évaluer » en Mentions.
  const [attempted, setAttempted] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const incomplete = !progress.complete
  const draft = isPreferenceBallot(ballot) ? ballot : null
  const saved = isPreferenceBallot(confirmed) ? confirmed : null
  const missingHint = composing && attempted && incomplete && draft ? preferenceMissingHint(draft, optionIds) : null
  const labelOf = (id: string) => {
    const option = options.find((o) => o.id === id)
    return option ? optionLabel(option) : ''
  }

  let statusText: string
  if (isClosed) statusText = hasVote && saved ? `Vote clos — ton vote : ${preferenceBallotLine(saved, options)}` : "Vote clos — tu n'as pas voté"
  else if (removing) statusText = 'Retrait du vote…'
  else if (pending === 'vote') statusText = 'Envoi de ton vote…'
  else if (hasVote && !editing) statusText = 'Ton vote est enregistré'
  else if (hasVote) statusText = 'Modification en cours : ton vote enregistré compte tant que tu ne valides pas.'
  else statusText = "Tu n'as pas encore voté."
  const showCheck = hasVote && !isClosed && !editing && !sending

  // Classer / Élimination, vote enregistré : les 3 premières, puis « + 5 autres » (parcours §2).
  const ranking = !isClosed && hasVote && !editing && saved && saved.system !== 'majority_judgment' ? saved.ranking : null
  const summary = ranking ? rankingSummary(ranking, labelOf) : null

  const onSubmit = (event: MouseEvent<HTMLButtonElement>) => {
    if (sending) return
    if (incomplete) {
      // Rien n'est envoyé : le focus va sur ce qui manque (spec Susan §2.4 et §3.4).
      setAttempted(true)
      revealRef.current?.revealFirstMissing(fromKeyboard(event))
      return
    }
    void state.submit()
  }

  const submitFailure = composing && failure?.action === 'vote' ? failure : null
  const cardFailure = failure && !submitFailure ? failure : null

  return (
    <>
      <Card data-testid="option-ballot">
        <CardHeader className="space-y-1 p-4 pb-2">
          <div className="flex items-start justify-between gap-2">
            <CardTitle className="text-base font-semibold">
              Ton vote{versionNumber !== null && <span className="font-normal text-muted-foreground"> · V{versionNumber}</span>}
            </CardTitle>
            <PrivacyBadge privacy="nominative" className="shrink-0" />
          </div>
          {composing &&
            preferenceInstruction(system).map((line) => (
              <p key={line} className="text-sm text-muted-foreground">
                {line}
              </p>
            ))}
        </CardHeader>
        <CardContent className="space-y-3 p-4 pt-0">
          {composing && draft && (
            <PreferenceBallotFields
              ballot={draft}
              options={options}
              disabled={sending}
              showMissing={attempted}
              onChange={state.setBallot}
              onComplete={(keyboard) => submitRef.current?.focus(ballotFocus(keyboard))}
              handleRef={revealRef}
            />
          )}
          {isClosed && saved && hasVote && (
            // Échéance passée : le bulletin reste lisible, sans bouton (spec Susan §4).
            saved.system === 'majority_judgment' ? (
              <MentionsReadOnly options={options} mentions={saved.mentions} />
            ) : (
              <RankingReadOnly options={options} ranking={saved.ranking} />
            )
          )}

          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-x-2">
              <p aria-live="polite" className="flex items-center gap-1.5 text-sm text-muted-foreground" data-testid="my-vote-status">
                {showCheck && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />}
                {statusText}
              </p>
              {hasVote && !editing && !isClosed && !sending && (
                <Button type="button" variant="link" className="min-h-11 px-1" onClick={state.startEditing} data-testid="ballot-edit">
                  Modifier
                </Button>
              )}
            </div>
            {summary && ranking && (
              <div className="text-sm" data-testid="my-ranking">
                <p className="break-words">Ton classement : {showAll ? rankingLine(ranking, labelOf) : summary.shown}</p>
                {summary.more > 0 && (
                  <Button
                    type="button"
                    variant="link"
                    className="-ml-1 min-h-11 gap-1 px-1"
                    aria-expanded={showAll}
                    onClick={() => setShowAll((v) => !v)}
                  >
                    {showAll ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
                    {showAll ? 'Voir moins' : `+ ${summary.more} ${summary.more > 1 ? 'autres' : 'autre'}`}
                  </Button>
                )}
              </div>
            )}
          </div>

          {cardFailure && (
            <div role="alert" className={ALERT}>
              {cardFailure.refusal ? (
                <span>{cardFailure.refusal}</span>
              ) : (
                <>
                  <span>{cardFailure.action === 'remove' ? "Ton vote n'a pas été retiré." : "Ton vote n'a pas été envoyé."}</span>
                  <Button type="button" variant="outline" className="h-11 shrink-0" disabled={sending} onClick={() => void state.retry()}>
                    Réessayer
                  </Button>
                </>
              )}
            </div>
          )}

          {!isClosed && hasVote && (
            <div className="flex flex-wrap gap-x-4">
              {editing && (
                <Button
                  type="button"
                  variant="link"
                  className="-ml-1 min-h-11 px-1 text-muted-foreground"
                  disabled={sending}
                  onClick={() => {
                    setAttempted(false)
                    state.cancelEditing()
                  }}
                >
                  Annuler la modification
                </Button>
              )}
              <Button
                type="button"
                variant="link"
                className="-ml-1 min-h-11 px-1 text-muted-foreground"
                disabled={sending}
                aria-busy={removing || undefined}
                onClick={() => {
                  setAttempted(false)
                  void state.remove()
                }}
              >
                Retirer mon vote
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {composing && (
        <BallotActionBar>
          <p id="ballot-progress" className="text-sm text-muted-foreground" data-testid="ballot-progress">
            {progress.label}
          </p>
          <Button
            ref={submitRef}
            size="lg"
            // Incomplet : variante secondaire, jamais une opacité qui ferait tomber le libellé sous
            // 4,5:1 en sombre ; la ligne de progression dit ce qui manque (BAR-941).
            variant={incomplete ? 'secondary' : 'default'}
            className="h-12 w-full md:w-auto"
            // Pas `disabled` : le bouton reste atteignable, répond au tap et annonce son état (spec §3.4).
            aria-disabled={incomplete || sending || undefined}
            aria-describedby="ballot-progress ballot-submit-hint"
            aria-busy={pending === 'vote' || undefined}
            onClick={onSubmit}
            data-testid="ballot-submit"
          >
            {pending === 'vote' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {pending === 'vote' ? 'Envoi en cours…' : hasVote ? 'Valider ma modification' : 'Valider mon vote'}
          </Button>
          <SubmitHint text={missingHint} />
          {submitFailure && (
            <div role="alert" className={ALERT} data-testid="ballot-submit-error">
              {submitFailure.refusal ? (
                <span>{submitFailure.refusal}</span>
              ) : (
                <>
                  <span>
                    {submitFailure.offline ? "Pas de connexion — ton vote n'est pas enregistré." : "Ton vote n'a pas été envoyé."}
                  </span>
                  <Button type="button" variant="outline" className="h-11 shrink-0" disabled={sending} onClick={() => void state.retry()}>
                    Réessayer
                  </Button>
                </>
              )}
            </div>
          )}
        </BallotActionBar>
      )}
    </>
  )
}
