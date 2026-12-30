import { Link } from 'react-router-dom'
import { Hourglass, Lock, RotateCcw } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import {
  isDecisionDeadlineReached,
  VOTE_CONFIG,
  type Decision,
  type DecisionResult,
  type DecisionVoteValue,
} from '@/lib/decisions'
import { isBallotSystem } from '@/lib/decision-systems'
import { cn } from '@/lib/utils'
import { cardVerdict } from './decision-results-ui'
import { ANONYMOUS_LABELS, decisionKindBadge, formatDeadline, VERDICT_STYLES } from './decision-ui'
import { PrivacyBadge } from './PrivacyBadge'

interface DecisionCardProps {
  decision: Decision
  /**
   * L'utilisateur courant a voté sur la dernière version : son bulletin existe (nominatif), ou sa
   * participation (anonyme, on ne sait jamais quoi). Ne se déduit pas de `myVote`, toujours nul
   * pour les systèmes à bulletin (BAR-954).
   */
  hasVoted: boolean
  /** Pour / Contre / Abstention de son bulletin, pour le seul libellé « Ton vote : … » ; `null` sinon. */
  myVote: DecisionVoteValue | null
  /** `null` : participation inconnue (liste des votants du lot 6 illisible) — pas de compteur (BAR-940). */
  voted: number | null
  total: number
  /** Carte de la section « À toi de voter » : liseré primaire. */
  highlight?: boolean
  /** Résultat figé (décision close) : la carte affiche le verdict (BAR-141). */
  result?: DecisionResult | null
  /** Tu avais voté sur une version précédente : « À revoter » au lieu de « À voter ». */
  revote?: boolean
  now?: Date
}

/** Carte de la liste : toute la carte est un seul lien, sans bouton imbriqué (parcours §5). */
export function DecisionCard({
  decision,
  hasVoted,
  myVote,
  voted,
  total,
  highlight = false,
  result = null,
  revote = false,
  now,
}: DecisionCardProps) {
  const kind = decisionKindBadge(decision)
  const isClosed = decision.status === 'closed'
  const anonymous = decision.privacy === 'anonymous'
  // Vote anonyme où tous ont voté : la base clôt dans la minute (BAR-410 §5.3), comme à l'échéance.
  const allVoted = anonymous && decision.auto_close_when_all_voted && total > 0 && voted !== null && voted >= total
  const closing = !isClosed && (isDecisionDeadlineReached(decision.deadline, now) || allVoted)
  const deadline = formatDeadline(decision.deadline, 'dayMonthTime')
  const verdict = result ? cardVerdict(result) : null
  const optionSystem = isBallotSystem(decision.vote_system)
  const VerdictIcon = verdict ? VERDICT_STYLES[verdict.outcome].icon : Lock
  // Participation inconnue : ni « 1/5 » tiré de ton seul bulletin, ni message d'erreur sur la carte (BAR-940).
  const meta = [deadline && `Échéance ${deadline}`, voted !== null && `${voted}/${total} ont voté`].filter(Boolean).join(' · ')

  return (
    <Link
      to={`/decisions/${decision.id}`}
      className={cn(
        'block rounded-lg border border-border bg-card p-4 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99]',
        highlight && 'border-l-4 border-l-primary'
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        {kind && (
          <Badge variant="outline" className="gap-1.5 font-medium" data-testid="decision-kind">
            <kind.Icon className={cn('h-3.5 w-3.5', kind.iconColor)} aria-hidden="true" />
            {kind.label}
          </Badge>
        )}
        {isClosed && (
          // Verdict figé par la base ; « Clôturée » seulement si le résultat n'a pas pu être lu.
          <Badge
            variant="outline"
            className={cn('gap-1 font-medium', verdict && VERDICT_STYLES[verdict.outcome].text)}
            data-testid="decision-card-verdict"
            data-outcome={verdict?.outcome}
          >
            {/* « Sans résultat » : icône neutre, aucune couleur d'issue (spec Susan BAR-409 §2). */}
            <VerdictIcon className={cn('h-3.5 w-3.5', verdict?.outcome === 'withheld' && 'text-muted-foreground')} aria-hidden="true" />
            {verdict ? verdict.headline : 'Clôturée'}
          </Badge>
        )}
        {/* Nominatif : pas de badge dans la liste, c'est le mode par défaut (spec Susan §2). */}
        {anonymous && <PrivacyBadge privacy="anonymous" />}
        {closing ? (
          <Badge variant="outline" className="ml-auto gap-1 font-medium">
            <Hourglass className="h-3.5 w-3.5" aria-hidden="true" />
            Résultat en cours de calcul
          </Badge>
        ) : (
          !isClosed &&
          (hasVoted ? (
            <Badge variant="secondary" className="ml-auto">
              {/* Anonyme : jamais « Ton vote : Pour », pour les 4 systèmes. */}
              {anonymous || optionSystem || !myVote ? ANONYMOUS_LABELS.votedBadge : `Ton vote : ${VOTE_CONFIG[myVote].label}`}
            </Badge>
          ) : revote && !anonymous ? (
            <Badge
              variant="outline"
              className="ml-auto gap-1 font-medium text-amber-800 dark:text-amber-400"
              data-testid="decision-card-revote"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              À revoter
            </Badge>
          ) : (
            <Badge className="ml-auto">À voter</Badge>
          ))
        )}
      </div>
      <p className="mt-2 line-clamp-2 text-base font-medium">{decision.title}</p>
      {meta && <p className="mt-1 text-xs text-muted-foreground">{meta}</p>}
    </Link>
  )
}
