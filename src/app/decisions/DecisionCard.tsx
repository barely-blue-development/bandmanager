import { Link } from 'react-router-dom'
import { Lock } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { TEMPLATE_CONFIG, VOTE_CONFIG, type Decision, type DecisionVoteValue } from '@/lib/decisions'
import { cn } from '@/lib/utils'
import { formatDeadline, TEMPLATE_ICON_COLOR, TEMPLATE_ICONS } from './decision-ui'

interface DecisionCardProps {
  decision: Decision
  /** Vote de l'utilisateur courant, `null` s'il n'a pas voté. */
  myVote: DecisionVoteValue | null
  voted: number
  total: number
  /** Carte de la section « À toi de voter » : liseré primaire. */
  highlight?: boolean
}

/** Carte de la liste : toute la carte est un seul lien, sans bouton imbriqué (parcours §5). */
export function DecisionCard({ decision, myVote, voted, total, highlight = false }: DecisionCardProps) {
  const Icon = TEMPLATE_ICONS[decision.template_type]
  const isClosed = decision.status === 'closed'
  const deadline = formatDeadline(decision.deadline, "d MMM 'à' HH'h'mm")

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
          <Badge variant="outline" className="gap-1 font-medium">
            <Lock className="h-3 w-3" aria-hidden="true" />
            Clôturée
          </Badge>
        )}
        {!isClosed && (
          <Badge variant={myVote ? 'secondary' : 'default'} className="ml-auto">
            {myVote ? `Ton vote : ${VOTE_CONFIG[myVote].label}` : 'À voter'}
          </Badge>
        )}
      </div>
      <p className="mt-2 line-clamp-2 text-base font-medium">{decision.title}</p>
      <p className="mt-1 text-xs text-muted-foreground">
        {[deadline && `Échéance ${deadline}`, `${voted}/${total} ont voté`].filter(Boolean).join(' · ')}
      </p>
    </Link>
  )
}
