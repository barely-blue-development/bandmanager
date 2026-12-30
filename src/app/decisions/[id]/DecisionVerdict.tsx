import { useId, type ReactNode } from 'react'
import { Lock, type LucideIcon } from 'lucide-react'

import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { formatDeadline, VERDICT_STYLES, type VerdictView } from '../decision-ui'

interface DecisionVerdictProps {
  verdict: VerdictView
  /** Icône propre au système (lot 3 : 📅 → CalendarCheck…) ; par défaut, celle de l'issue. */
  icon?: LucideIcon
  /** Instant de clôture (résultat figé), affiché à l'heure de Paris ; null si pas encore figé (« Prête à publier »). */
  closedAt: string | null
  /** Numéro de la version sur laquelle porte le résultat. */
  versionNumber: number | null
  /** Mention du mode de clôture (« clôture automatique à l'échéance »…), ou null. */
  closeLabel: string | null
  /** Détail propre au système de vote (barres Pour / Contre au lot 2). */
  children?: ReactNode
  /** Lot 4 : état serveur exposé tel quel (`data-outcome`, contrat data-testid BAR-214). */
  dataOutcome?: string
}

/**
 * Verdict d'une décision close, en tête de la fiche (spec Susan BAR-139 §2, parcours
 * Zoé §2). Générique : le détail propre à chaque système passe par `children`.
 * Le verdict affiché vient toujours du résultat figé par la base.
 */
export function DecisionVerdict({
  verdict,
  icon,
  closedAt,
  versionNumber,
  closeLabel,
  children,
  dataOutcome,
}: DecisionVerdictProps) {
  const titleId = useId()
  const style = VERDICT_STYLES[verdict.outcome]
  const Icon = icon ?? style.icon
  const frozenAt = formatDeadline(closedAt)
  const meta = [
    frozenAt && `Résultat figé le ${frozenAt}`,
    versionNumber !== null && `sur la version ${versionNumber}`,
  ]
    .filter(Boolean)
    .join(' — ')

  return (
    <section aria-labelledby={titleId} data-testid="decision-verdict" data-outcome={dataOutcome}>
      <h2 id={titleId} className="sr-only">
        Verdict
      </h2>
      <Card className={cn('space-y-2 border-l-4 p-4', style.border)}>
        {/* Titre sur plusieurs lignes (lot 6) : l'icône reste sur la 1re, centrée sur ses 28 px. */}
        <p className={cn('flex items-start gap-2 text-lg font-semibold sm:text-xl', style.text)} data-testid="verdict-headline">
          <Icon className="mt-1 h-5 w-5 shrink-0" aria-hidden="true" />
          {verdict.headline}
        </p>
        <p className="text-sm" data-testid="verdict-summary">
          {verdict.summary}
        </p>
        {(meta || closeLabel) && (
          <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{[meta, closeLabel].filter(Boolean).join(' · ')}</span>
          </p>
        )}
        {children && <div className="border-t border-border pt-3">{children}</div>}
      </Card>
    </section>
  )
}
