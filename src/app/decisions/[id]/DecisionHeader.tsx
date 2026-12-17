import { AlertTriangle, Calendar, Hourglass, Lock } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import type { Decision } from '@/lib/decisions'
import { cn } from '@/lib/utils'
import { CLOSING_LABELS, decisionKindBadge } from '../decision-ui'
import { PrivacyBadge } from '../PrivacyBadge'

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
  /** Vote anonyme : tous les membres actifs ont voté, la base clôt dans la minute (BAR-410 §5.3). */
  allVoted?: boolean
  /**
   * Clôture automatique en retard de plus de 5 min (BAR-410 §5.4). La fiche ne le passe qu'au
   * créateur et à l'admin, seuls à pouvoir clôturer depuis le menu ⋯.
   */
  autoCloseFailed?: boolean
}

/** Badges (type, nominatif/anonyme, clôturée), titre et état de l'échéance. */
export function DecisionHeader({
  decision,
  isClosed,
  deadlineReached,
  deadlineSoon,
  deadline,
  reviewDeadline = false,
  allVoted = false,
  autoCloseFailed = false,
}: DecisionHeaderProps) {
  const kind = decisionKindBadge(decision)

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {kind && (
          <Badge variant="outline" className="gap-1.5 font-medium" data-testid="decision-kind">
            <kind.Icon className={cn('h-3.5 w-3.5', kind.iconColor)} aria-hidden="true" />
            {kind.label}
          </Badge>
        )}
        {/* Nominatif / Anonyme (spec Susan BAR-409 §3.1) : `EyeOff` violet en anonyme. */}
        <PrivacyBadge privacy={decision.privacy} />
        {isClosed && (
          <Badge variant="outline" className="gap-1 font-medium">
            <Lock className="h-3 w-3" aria-hidden="true" />
            Clôturée
          </Badge>
        )}
      </div>
      <h1 className="text-xl font-bold leading-tight sm:text-2xl">{decision.title}</h1>
      {!isClosed &&
        (deadlineReached || allVoted ? (
          <div
            role="status"
            data-testid="decision-closing"
            className="space-y-1 rounded-md bg-amber-50 px-2 py-1 text-xs font-medium text-amber-800 dark:bg-amber-500/10 dark:text-amber-400"
          >
            <p className="flex items-center gap-1.5">
              <Hourglass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {deadlineReached
                ? reviewDeadline
                  ? 'Échéance dépassée — votes fermés'
                  : CLOSING_LABELS.deadline
                : CLOSING_LABELS.allVoted}
            </p>
            {/* Texte fixe (C10) : aucun code d'erreur ni extrait de journal, rien dans la console. */}
            {autoCloseFailed && (
              <p data-testid="decision-close-failed" className="flex items-start gap-1.5">
                <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {CLOSING_LABELS.autoCloseFailed}
              </p>
            )}
          </div>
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
