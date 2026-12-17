import { Badge } from '@/components/ui/badge'
import type { DecisionPrivacy } from '@/lib/decisions'
import { cn } from '@/lib/utils'
import { ANONYMOUS_LABELS, PRIVACY_STYLES } from './decision-ui'

/**
 * Mode de vote d'une décision (spec Susan BAR-409 §1) : icône **et** mot, jamais l'icône
 * seule. `EyeOff` violet pour Anonyme (le cadenas veut déjà dire « Clôturée »), `Users`
 * neutre pour Nominatif. Non interactif. `data-privacy` décrit le mode, jamais un vote.
 */
export function PrivacyBadge({ privacy, className }: { privacy: DecisionPrivacy; className?: string }) {
  const style = PRIVACY_STYLES[privacy]
  const Icon = style.icon
  return (
    <Badge
      variant="outline"
      className={cn('gap-1 font-medium', style.badge, className)}
      data-testid="decision-privacy"
      data-privacy={privacy}
    >
      <Icon className={cn('h-3.5 w-3.5', style.iconColor)} aria-hidden="true" />
      {privacy === 'anonymous' ? ANONYMOUS_LABELS.anonymous : ANONYMOUS_LABELS.nominative}
    </Badge>
  )
}
