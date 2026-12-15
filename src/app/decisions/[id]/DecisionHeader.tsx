import { AlertTriangle, Calendar, Hourglass, Lock, Users } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import type { Decision } from '@/lib/decisions'
import { cn } from '@/lib/utils'
import { decisionKindBadge } from '../decision-ui'

interface DecisionHeaderProps {
  decision: Decision
  isClosed: boolean
  /** Échéance passée, décision pas encore close par la base. */
  deadlineReached: boolean
  deadlineSoon: boolean
  /** Échéance formatée (heure de Paris), ou `null` sans échéance. */
  deadline: string | null
  /** Lot 4 (publication) : pas de clôture automatique, l'échéance ferme seulement les votes. */
  reviewDeadline?: boolean
}

/** Badges (type, nominatif/anonyme, clôturée), titre et état de l'échéance. */
export function DecisionHeader({
  decision,
  isClosed,
  deadlineReached,
  deadlineSoon,
  deadline,
  reviewDeadline = false,
}: DecisionHeaderProps) {
  const kind = decisionKindBadge(decision)
  const isPrivate = decision.privacy === 'anonymous'

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {kind && (
          <Badge variant="outline" className="gap-1.5 font-medium" data-testid="decision-kind">
            <kind.Icon className={cn('h-3.5 w-3.5', kind.iconColor)} aria-hidden="true" />
            {kind.label}
          </Badge>
        )}
        {/* Emplacement Nominatif / Anonyme (spec Susan §4) : « Anonyme » arrive au lot 5. */}
        <Badge variant="outline" className="gap-1 font-medium" data-testid="decision-privacy">
          <Users className="h-3.5 w-3.5" aria-hidden="true" />
          {isPrivate ? 'Anonyme' : 'Nominatif'}
        </Badge>
        {isClosed && (
          <Badge variant="outline" className="gap-1 font-medium">
            <Lock className="h-3 w-3" aria-hidden="true" />
            Clôturée
          </Badge>
        )}
      </div>
      <h1 className="text-xl font-bold leading-tight sm:text-2xl">{decision.title}</h1>
      {!isClosed &&
        (deadlineReached ? (
          <p
            role="status"
            data-testid="decision-closing"
            className="flex items-center gap-1.5 rounded-md bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800 dark:bg-amber-500/10 dark:text-amber-400"
          >
            <Hourglass className="h-3.5 w-3.5" aria-hidden="true" />
            {reviewDeadline ? 'Échéance dépassée — votes fermés' : 'Échéance atteinte — résultat en cours de calcul'}
          </p>
        ) : !deadline ? (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
            Pas d&apos;échéance — clôture manuelle par l&apos;auteur ou un admin
          </p>
        ) : deadlineSoon ? (
          <p className="flex items-center gap-1.5 rounded-md bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800 dark:bg-amber-500/10 dark:text-amber-400">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            Échéance proche — {reviewDeadline ? 'validation jusqu’au' : 'clôture automatique le'} {deadline}
          </p>
        ) : (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
            {reviewDeadline ? 'Validation jusqu’au' : 'Clôture automatique le'} {deadline}
          </p>
        ))}
    </div>
  )
}
