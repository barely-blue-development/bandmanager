import type { Ref } from 'react'

import type { DecisionOption } from '@/lib/decision-systems'
import { cn } from '@/lib/utils'
import { WARNING_TEXT } from '../../decision-ui'
import type { BallotRevealHandle } from './ballot-focus'
import { MentionsBallot } from './MentionsBallot'
import type { PreferenceBallot } from './preference-ballot'
import { RankingBallot } from './RankingBallot'

interface PreferenceBallotFieldsProps {
  ballot: PreferenceBallot
  options: readonly DecisionOption[]
  disabled?: boolean
  /** « Valider » a été touché avec des trous : « ⚠ À évaluer » en Mentions. */
  showMissing?: boolean
  onChange: (ballot: PreferenceBallot) => void
  /** Bulletin complété par le dernier geste : le focus va sur « Valider mon vote » (`keyboard` : voir `ballotFocus`). */
  onComplete?: (keyboard: boolean) => void
  handleRef?: Ref<BallotRevealHandle>
}

/** Saisie du lot 6, en mémoire seulement : rien ne part avant « Valider mon vote » (B3). */
export function PreferenceBallotFields({
  ballot,
  options,
  disabled,
  showMissing,
  onChange,
  onComplete,
  handleRef,
}: PreferenceBallotFieldsProps) {
  if (ballot.system === 'majority_judgment') {
    return (
      <MentionsBallot
        options={options}
        mentions={ballot.mentions}
        disabled={disabled}
        showMissing={showMissing}
        onChange={(id, value) => onChange({ ...ballot, mentions: { ...ballot.mentions, [id]: value } })}
        onComplete={onComplete}
        handleRef={handleRef}
      />
    )
  }
  return (
    <RankingBallot
      options={options}
      ranking={ballot.ranking}
      disabled={disabled}
      onChange={(ranking) => onChange({ ...ballot, ranking })}
      onComplete={onComplete}
      handleRef={handleRef}
    />
  )
}

/**
 * Message sous « Valider mon vote » (`aria-live`, toujours présent pour être annoncé) : ce qui
 * manque au bulletin, après un tap sur le bouton (spec Susan §2.4 et §3.4).
 */
export function SubmitHint({ text }: { text: string | null }) {
  return (
    <p
      id="ballot-submit-hint"
      aria-live="polite"
      // Vide, il ne prend pas de place dans la barre (`space-y-2`), mais reste annoncé une fois rempli.
      className={cn('text-sm font-medium empty:!mt-0', WARNING_TEXT)}
      data-testid="ballot-submit-hint"
    >
      {text}
    </p>
  )
}
