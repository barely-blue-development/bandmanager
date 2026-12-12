import { Link } from 'react-router-dom'
import { EyeOff, Hourglass, Lock, RotateCcw } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import {
  isDecisionDeadlineReached,
  TEMPLATE_CONFIG,
  VOTE_CONFIG,
  type Decision,
  type DecisionResult,
  type DecisionVoteValue,
} from '@/lib/decisions'
import { isOptionSystem } from '@/lib/decision-systems'
import { cn } from '@/lib/utils'
import { cardVerdict } from './decision-results-ui'
import { formatDeadline, TEMPLATE_ICON_COLOR, TEMPLATE_ICONS, VERDICT_STYLES } from './decision-ui'

interface DecisionCardProps {
  decision: Decision
  /** Vote de l'utilisateur courant, `null` s'il n'a pas voté. */
  myVote: DecisionVoteValue | null
  voted: number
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
  myVote,
  voted,
  total,
  highlight = false,
  result = null,
  revote = false,
  now,
}: DecisionCardProps) {
  const Icon = TEMPLATE_ICONS[decision.template_type]
  const isClosed = decision.status === 'closed'
  const closing = !isClosed && isDecisionDeadlineReached(decision.deadline, now)
  const deadline = formatDeadline(decision.deadline, 'dayMonthTime')
  const verdict = result ? cardVerdict(result) : null
  const optionSystem = isOptionSystem(decision.vote_system)
  const VerdictIcon = verdict ? VERDICT_STYLES[verdict.outcome].icon : Lock

  return (
    <Link
      to={`/decisions/${decision.id}`}
      className={cn(
        'block rounded-lg border border-border bg-card p-4 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.99]',
        highlight && 'border-l-4 border-l-primary'
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="outline" className="gap-1.5 font-medium">
          <Icon className={cn('h-3.5 w-3.5', TEMPLATE_ICON_COLOR[decision.template_type])} aria-hidden="true" />
          {TEMPLATE_CONFIG[decision.template_type].label}
        </Badge>
        {isClosed && (
          // Verdict figé par la base ; « Clôturée » seulement si le résultat n'a pas pu être lu.
          <Badge
            variant="outline"
            className={cn('gap-1 font-medium', verdict && VERDICT_STYLES[verdict.outcome].text)}
            data-testid="decision-card-verdict"
          >
            <VerdictIcon className="h-3.5 w-3.5" aria-hidden="true" />
            {verdict ? verdict.headline : 'Clôturée'}
          </Badge>
        )}
        {decision.privacy === 'anonymous' && (
          <Badge variant="outline" className="gap-1 font-medium">
            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            Anonyme
          </Badge>
        )}
        {closing ? (
          <Badge variant="outline" className="ml-auto gap-1 font-medium">
            <Hourglass className="h-3.5 w-3.5" aria-hidden="true" />
            Résultat en cours de calcul
          </Badge>
        ) : (
          !isClosed &&
          (myVote ? (
            <Badge variant="secondary" className="ml-auto">
              {optionSystem ? 'Tu as voté' : `Ton vote : ${VOTE_CONFIG[myVote].label}`}
            </Badge>
          ) : revote ? (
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
      <p className="mt-1 text-xs text-muted-foreground">
        {[deadline && `Échéance ${deadline}`, `${voted}/${total} ont voté`].filter(Boolean).join(' · ')}
      </p>
    </Link>
  )
}
