import { Star } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import type { OptionSystem } from '@/lib/decision-systems'
import { cn } from '@/lib/utils'
import type { ResultRow } from '../decision-results-ui'
import { AVAILABILITY_STYLES } from '../decision-ui'
import { HowComputed } from '../HowComputed'

function Bar({ row, system }: { row: ResultRow; system: OptionSystem }) {
  if (system === 'availability' && row.stack) {
    const { yes, maybe, no } = row.stack
    return (
      <div aria-hidden="true" className="flex h-2 flex-1 overflow-hidden rounded-full bg-muted">
        <div className={AVAILABILITY_STYLES.yes.bar} style={{ width: `${yes * 100}%` }} />
        <div className={AVAILABILITY_STYLES.maybe.bar} style={{ width: `${maybe * 100}%` }} />
        {/* « Non » atténué : une date à 0 dispo ne doit pas se lire comme la plus remplie (BAR-207). */}
        <div className={cn(AVAILABILITY_STYLES.no.bar, NO_FADE)} style={{ width: `${no * 100}%` }} />
      </div>
    )
  }
  return (
    <div aria-hidden="true" className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
      <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(1, Math.max(0, row.ratio)) * 100}%` }} />
    </div>
  )
}

const NO_FADE = 'opacity-30'

/** Légende de la barre empilée Disponibilités : la couleur n'est jamais seule (remarque 1 de Susan, BAR-165). */
function AvailabilityLegend() {
  const items = [
    { key: 'yes', label: 'Oui', className: AVAILABILITY_STYLES.yes.bar },
    { key: 'maybe', label: 'Si besoin', className: AVAILABILITY_STYLES.maybe.bar },
    { key: 'no', label: 'Non', className: cn(AVAILABILITY_STYLES.no.bar, NO_FADE) },
  ] as const
  return (
    // Décorative pour les lecteurs d'écran : chaque ligne écrit déjà « 4 Oui · 0 Si besoin · 1 Non ».
    <ul aria-hidden="true" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" data-testid="availability-legend">
      {items.map((item) => (
        <li key={item.key} className="flex items-center gap-1.5">
          <span className={cn('h-2 w-4 rounded-full', item.className)} />
          {item.label}
        </li>
      ))}
    </ul>
  )
}

function MiniStars({ average }: { average: number }) {
  const full = Math.round(average)
  return (
    <span aria-hidden="true" className="flex">
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          strokeWidth={1.5}
          className={cn('h-4 w-4', n <= full ? 'fill-amber-500 text-amber-700 dark:fill-amber-400 dark:text-amber-300' : 'text-muted-foreground')}
        />
      ))}
    </span>
  )
}

interface OptionResultsProps {
  system: OptionSystem
  allowMultiple: boolean
  rows: ResultRow[]
  /** Titre de la liste : « Détail » (verdict figé) ou « Résultats provisoires ». */
  title: string
  /** Mention sous le titre (« 5 votants sur 6 membres »). */
  note?: string | null
}

/**
 * Détail par option (maquettes BAR-167 §5) : barres décoratives, valeur toujours écrite.
 * Les badges « Retenu » / « Ex æquo » viennent du résultat figé par la base.
 */
export function OptionResults({ system, allowMultiple, rows, title, note }: OptionResultsProps) {
  return (
    <section className="space-y-3" data-testid="option-results">
      <div>
        <h3 className="text-sm font-medium uppercase tracking-wide text-muted-foreground">{title}</h3>
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
      </div>
      <ul className="space-y-3">
        {rows.map((row) => (
          <li key={row.optionId} className="space-y-1" data-testid="option-result-row">
            <div className="flex flex-wrap items-center gap-2">
              <span className={cn('min-w-0 break-words text-sm', row.status === 'winner' && 'font-semibold')}>{row.label}</span>
              {row.status === 'winner' && <Badge>✓ Retenu</Badge>}
              {row.status === 'tied' && <Badge variant="outline">⚖️ Ex æquo</Badge>}
            </div>
            <div className="flex items-center gap-3">
              <Bar row={row} system={system} />
              {system === 'rating' && row.average !== null && <MiniStars average={row.average} />}
              <span className="shrink-0 text-sm font-medium tabular-nums">{row.value}</span>
            </div>
            {row.detail && <p className="text-xs text-muted-foreground">{row.detail}</p>}
          </li>
        ))}
      </ul>
      {system === 'availability' && <AvailabilityLegend />}
      <HowComputed system={system} allowMultiple={allowMultiple} />
    </section>
  )
}
