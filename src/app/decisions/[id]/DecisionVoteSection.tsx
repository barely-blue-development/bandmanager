import type { DecisionVoteState } from '@/hooks/useDecisionVote'
import { VOTE_CONFIG, type DecisionResult, type DecisionVoteValue } from '@/lib/decisions'
import { approveRejectVerdict, closeReasonLabel } from '../decision-ui'
import { DecisionVerdict } from './DecisionVerdict'
import { VoteResults } from './ParticipationSummary'
import { RetryButton } from './RetryButton'
import { RevoteBanner } from './RevoteBanner'
import { VoteCard } from './VoteCard'

interface DecisionVoteSectionProps {
  isClosed: boolean
  /** Résultat figé par la base (décision close) ; `null` s'il n'a pas pu être lu. */
  result: DecisionResult | null
  /** Nom de la personne qui a clôturé, quand la clôture est manuelle. */
  closedByName: string | null
  /** Ton vote sur la dernière version. */
  serverVote: DecisionVoteValue | null
  voteState: DecisionVoteState
  /** Votes fermés : décision close ou échéance passée. */
  votesClosed: boolean
  deadlineReached: boolean
  /** Numéro de la dernière version, quand il y en a plusieurs (sinon `null`). */
  versionNumber: number | null
  latestVersionNumber: number | null
  previousVote: { vote: DecisionVoteValue; version: number } | null
  onShowPrevious: () => void
  /** Relecture du résultat en cours après « Réessayer » (BAR-174). */
  retryingResult?: boolean
  onRetryResult: () => void
}

/**
 * Bloc en tête de fiche : verdict figé si la décision est close (spec Susan §2),
 * sinon bandeau « revote » et carte « Ton vote ».
 */
export function DecisionVoteSection({
  isClosed,
  result,
  closedByName,
  serverVote,
  voteState,
  votesClosed,
  deadlineReached,
  versionNumber,
  latestVersionNumber,
  previousVote,
  onShowPrevious,
  retryingResult = false,
  onRetryResult,
}: DecisionVoteSectionProps) {
  if (isClosed) {
    if (!result) {
      return (
        <div role="alert" className="space-y-3 rounded-lg border border-border bg-card p-4 text-center" data-testid="decision-verdict-error">
          <p className="text-sm text-muted-foreground">Impossible d&apos;afficher le résultat.</p>
          <RetryButton retrying={retryingResult} onRetry={onRetryResult} />
        </div>
      )
    }
    const myVoteText = serverVote ? `Vote clos — ton vote : ${VOTE_CONFIG[serverVote].label}` : "Vote clos — tu n'as pas voté"
    return (
      <DecisionVerdict
        verdict={approveRejectVerdict(result)}
        closedAt={result.closed_at}
        versionNumber={result.version_number}
        closeLabel={closeReasonLabel(result.close_reason, closedByName)}
      >
        <div className="space-y-3">
          <VoteResults counts={result.tally} />
          <p className="text-sm text-muted-foreground" data-testid="my-vote-status">
            {myVoteText}
          </p>
          {voteState.failure?.refusal && (
            // Vote envoyé alors que la décision se clôturait : jamais d'échec silencieux (parcours Zoé §4).
            <p role="alert" className="text-sm text-destructive">
              Ton vote n&apos;a pas été pris en compte. {voteState.failure.refusal}
            </p>
          )}
        </div>
      </DecisionVerdict>
    )
  }

  return (
    <>
      {previousVote && latestVersionNumber !== null && !deadlineReached && (
        <RevoteBanner
          currentVersion={latestVersionNumber}
          previousVote={previousVote.vote}
          previousVersion={previousVote.version}
          onShowPrevious={onShowPrevious}
        />
      )}
      {/* Ton vote — visible sans défiler ; il porte toujours sur la dernière version. */}
      <VoteCard state={voteState} isClosed={votesClosed} versionNumber={versionNumber} />
    </>
  )
}
