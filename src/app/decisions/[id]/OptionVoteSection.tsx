import type { DecisionBallotState } from '@/hooks/useDecisionBallot'
import type { DecisionResult } from '@/lib/decisions'
import { ballotSummary, parseOptionsTally, type DecisionOption, type OptionSystem } from '@/lib/decision-systems'
import { optionsVerdict, votersLabel, type OptionsVerdict } from '../decision-results-ui'
import { closeReasonLabel, SYSTEM_VERDICT_ICON } from '../decision-ui'
import { OptionBallotCard } from './ballots/OptionBallotCard'
import { DecisionVerdict } from './DecisionVerdict'
import { OptionResults } from './OptionResults'

interface OptionVoteSectionProps {
  system: OptionSystem
  allowMultiple: boolean
  /** Options de toutes les versions (le verdict porte sur la version figée). */
  options: readonly DecisionOption[]
  /** Options de la dernière version (celle du bulletin). */
  latestOptions: readonly DecisionOption[]
  isClosed: boolean
  /** Résultat figé (décision close) ; le parent gère le cas « résultat illisible ». */
  result: DecisionResult | null
  closedByName: string | null
  ballotState: DecisionBallotState
  votesClosed: boolean
  versionNumber: number | null
}

/**
 * Tête de fiche des systèmes à options (lot 3, BAR-169) : verdict figé + détail si la
 * décision est close, sinon le bulletin « Ton vote ».
 */
export function OptionVoteSection({
  system,
  allowMultiple,
  options,
  latestOptions,
  isClosed,
  result,
  closedByName,
  ballotState,
  votesClosed,
  versionNumber,
}: OptionVoteSectionProps) {
  if (isClosed && result) {
    const frozenOptions = options.filter((o) => !result.version_id || o.version_id === result.version_id)
    const view = optionsVerdict({
      system,
      allowMultiple,
      verdict: result.verdict as OptionsVerdict,
      tally: parseOptionsTally(result.tally),
      options: frozenOptions,
      voters: result.voters_count,
    })
    const mine = ballotState.hasVote ? ballotSummary(ballotState.confirmed, frozenOptions) : null
    return (
      <DecisionVerdict
        verdict={view}
        icon={view.outcome === 'selected' ? SYSTEM_VERDICT_ICON[system] : undefined}
        closedAt={result.closed_at}
        versionNumber={result.version_number}
        closeLabel={closeReasonLabel(result.close_reason, closedByName)}
      >
        <div className="space-y-3">
          <OptionResults
            system={system}
            allowMultiple={allowMultiple}
            rows={view.rows}
            title="Détail"
            note={votersLabel(result.voters_count, result.active_members_count)}
          />
          <p className="text-sm text-muted-foreground" data-testid="my-vote-status">
            {mine ? `Vote clos — ton vote : ${mine}` : "Vote clos — tu n'as pas voté"}
          </p>
          {ballotState.failure?.refusal && (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              Ton vote n&apos;a pas été pris en compte. {ballotState.failure.refusal}
            </p>
          )}
        </div>
      </DecisionVerdict>
    )
  }

  return (
    <OptionBallotCard
      system={system}
      allowMultiple={allowMultiple}
      options={latestOptions}
      state={ballotState}
      isClosed={votesClosed}
      versionNumber={versionNumber}
    />
  )
}
