import type { DecisionBallotState } from '@/hooks/useDecisionBallot'
import type { DecisionResult } from '@/lib/decisions'
import type { DecisionOption, PreferenceSystem } from '@/lib/decision-systems'
import { PreferenceBallotCard } from './ballots/PreferenceBallotCard'
import { isPreferenceBallot, preferenceBallotLine } from './ballots/preference-ballot'
import { EachVote, PreferenceVerdict, type EachVoteLine } from './PreferenceResults'
import { OptionsLoadError, VerdictLoadError } from './RetryButton'

interface PreferenceVoteSectionProps {
  system: PreferenceSystem
  /** Options de toutes les versions (le verdict porte sur la version figée). */
  options: readonly DecisionOption[]
  /** Options de la dernière version (celle du bulletin). */
  latestOptions: readonly DecisionOption[]
  optionsError: boolean
  isClosed: boolean
  /** Résultat figé (décision close) ; `null` s'il n'a pas pu être lu. */
  result: DecisionResult | null
  closedByName: string | null
  ballotState: DecisionBallotState
  votesClosed: boolean
  versionNumber: number | null
  /** Décision close (nominative) : une ligne par votant pour « Voir le vote de chacun ». */
  eachVote: EachVoteLine[]
  /** « Réessayer » d'un bloc en erreur (options, verdict). */
  retrying: boolean
  onRetry: () => void
}

/**
 * Tête de fiche nominative de Mentions, Classer et Élimination (lot 6, BAR-879) : le bulletin
 * tant que la décision est ouverte, puis le verdict figé, son détail, « Voir le vote de chacun »
 * (close et nominative seulement, C10-b) et ton vote.
 */
export function PreferenceVoteSection({
  system,
  options,
  latestOptions,
  optionsError,
  isClosed,
  result,
  closedByName,
  ballotState,
  votesClosed,
  versionNumber,
  eachVote,
  retrying,
  onRetry,
}: PreferenceVoteSectionProps) {
  if (isClosed) {
    if (!result) return <VerdictLoadError retrying={retrying} onRetry={onRetry} />
    const frozenOptions = options.filter((o) => !result.version_id || o.version_id === result.version_id)
    const mine = ballotState.hasVote && isPreferenceBallot(ballotState.confirmed) ? preferenceBallotLine(ballotState.confirmed, frozenOptions) : null
    return (
      <PreferenceVerdict system={system} result={result} options={frozenOptions} closedByName={closedByName} anonymous={false}>
        <EachVote lines={eachVote} />
        <p className="break-words text-sm text-muted-foreground" data-testid="my-vote-status">
          {mine ? `Vote clos — ton vote : ${mine}` : "Vote clos — tu n'as pas voté"}
        </p>
        {ballotState.failure?.refusal && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            Ton vote n&apos;a pas été pris en compte. {ballotState.failure.refusal}
          </p>
        )}
      </PreferenceVerdict>
    )
  }

  if (optionsError) return <OptionsLoadError retrying={retrying} onRetry={onRetry} />

  return (
    <PreferenceBallotCard
      system={system}
      options={latestOptions}
      state={ballotState}
      isClosed={votesClosed}
      versionNumber={versionNumber}
    />
  )
}
