import type { AnonymousBallotState } from '@/hooks/useAnonymousBallot'
import type { DecisionResult } from '@/lib/decisions'
import {
  isBallotSystem,
  isOptionSystem,
  isPreferenceSystem,
  parseOptionsTally,
  type DecisionOption,
  type VoteSystem,
} from '@/lib/decision-systems'
import { optionsVerdict, votersLabel, type OptionsVerdict } from '../../decision-results-ui'
import { approveRejectVerdict, closeReasonLabel, SYSTEM_VERDICT_ICON, withheldVerdict } from '../../decision-ui'
import { DecisionVerdict } from '../DecisionVerdict'
import { OptionResults } from '../OptionResults'
import { VoteResults } from '../ParticipationSummary'
import { PreferenceVerdict } from '../PreferenceResults'
import { OptionsLoadError, VerdictLoadError } from '../RetryButton'
import { AnonymousBallotCard } from './AnonymousBallotCard'
import { AnonymousSendError } from './AnonymousSendError'
import { AnonymousVoteStatus } from './AnonymousVoteStatus'

interface AnonymousVerdictProps {
  allowMultiple: boolean
  /** Options de toutes les versions (repli pour les libellés ; le résultat les recopie). */
  options: readonly DecisionOption[]
  result: DecisionResult
  closedByName: string | null
}

/**
 * Verdict d'une décision anonyme close (spec Susan BAR-409 §7). Sous le seuil : `withheld`,
 * sans aucun détail. Sinon, le verdict habituel avec **l'agrégat publié seulement** : pas de
 * « Voir qui », pas de répartition Oui / Si besoin / Non, pas de rappel de ton choix.
 */
function AnonymousVerdict({ allowMultiple, options, result, closedByName }: AnonymousVerdictProps) {
  const common = {
    closedAt: result.closed_at,
    versionNumber: result.version_number,
    closeLabel: closeReasonLabel(result.close_reason, closedByName),
  }
  if (result.verdict === 'withheld') {
    return <DecisionVerdict verdict={withheldVerdict(result)} dataOutcome="withheld" {...common} />
  }
  if (isPreferenceSystem(result.vote_system)) {
    // Lot 6 : agrégat publié seulement (C6), même écran qu'en nominatif, sans le vote de chacun (C10-b).
    return (
      <PreferenceVerdict
        system={result.vote_system}
        result={result}
        options={options.filter((o) => !result.version_id || o.version_id === result.version_id)}
        closedByName={closedByName}
        anonymous
      />
    )
  }
  if (isOptionSystem(result.vote_system)) {
    const system = result.vote_system
    const view = optionsVerdict({
      system,
      allowMultiple,
      verdict: result.verdict as OptionsVerdict,
      tally: parseOptionsTally(result.tally),
      options: options.filter((o) => !result.version_id || o.version_id === result.version_id),
      voters: result.voters_count,
      aggregateOnly: true,
    })
    return (
      <DecisionVerdict
        verdict={view}
        icon={view.outcome === 'selected' ? SYSTEM_VERDICT_ICON[system] : undefined}
        dataOutcome={view.outcome}
        {...common}
      >
        <OptionResults
          system={system}
          allowMultiple={allowMultiple}
          rows={view.rows}
          title="Détail"
          note={votersLabel(result.voters_count, result.active_members_count)}
        />
      </DecisionVerdict>
    )
  }
  const view = approveRejectVerdict(result)
  return (
    <DecisionVerdict verdict={view} dataOutcome={view.outcome} {...common}>
      <VoteResults counts={result.tally} />
    </DecisionVerdict>
  )
}

interface AnonymousVoteSectionProps {
  system: VoteSystem
  allowMultiple: boolean
  /** Options de toutes les versions. */
  options: readonly DecisionOption[]
  /** Options de la dernière version (celle du bulletin). */
  latestOptions: readonly DecisionOption[]
  optionsError: boolean
  isClosed: boolean
  /** Votes fermés : décision close ou échéance passée. */
  votesClosed: boolean
  /** Résultat figé (décision close) ; `null` s'il n'a pas pu être lu. */
  result: DecisionResult | null
  closedByName: string | null
  state: AnonymousBallotState
  versionNumber: number | null
  /** « Réessayer » d'un bloc en erreur (options, verdict). */
  retrying: boolean
  onRetry: () => void
}

/**
 * Tête de fiche d'une décision anonyme (lot 5, BAR-413) : le bulletin tant que la décision est
 * ouverte, puis le verdict et « Vote clos — tu as voté. » (spec Susan BAR-409 §7.2).
 */
export function AnonymousVoteSection({
  system,
  allowMultiple,
  options,
  latestOptions,
  optionsError,
  isClosed,
  votesClosed,
  result,
  closedByName,
  state,
  versionNumber,
  retrying,
  onRetry,
}: AnonymousVoteSectionProps) {
  if (isClosed) {
    return (
      <>
        {result ? (
          <AnonymousVerdict allowMultiple={allowMultiple} options={options} result={result} closedByName={closedByName} />
        ) : (
          <VerdictLoadError retrying={retrying} onRetry={onRetry} />
        )}
        {state.error?.kind === 'closed' && <AnonymousSendError error={state.error} onRetry={state.retry} />}
        {/* Après un refus « vote clos », la fiche relue arrive ici : le focus suit le bloc. */}
        <AnonymousVoteStatus voted={state.voted} closed autoFocus={state.error?.kind === 'closed'} />
      </>
    )
  }

  if (isBallotSystem(system) && optionsError) return <OptionsLoadError retrying={retrying} onRetry={onRetry} />

  return (
    <AnonymousBallotCard
      allowMultiple={allowMultiple}
      options={latestOptions}
      state={state}
      votesClosed={votesClosed}
      versionNumber={versionNumber}
    />
  )
}
