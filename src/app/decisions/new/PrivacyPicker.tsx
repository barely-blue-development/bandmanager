import { useRef, type KeyboardEvent } from 'react'
import { Check } from 'lucide-react'

import type { DecisionPrivacy } from '@/lib/decisions'
import { cn } from '@/lib/utils'
import { AnonymousNotice } from '../AnonymousNotice'
import { ANONYMOUS_LABELS, PRIVACY_STYLES } from '../decision-ui'

const MODES: readonly DecisionPrivacy[] = ['nominative', 'anonymous']

const CARDS: Record<DecisionPrivacy, { label: string; description: string }> = {
  nominative: { label: ANONYMOUS_LABELS.nominative, description: ANONYMOUS_LABELS.nominativeDescription },
  anonymous: { label: ANONYMOUS_LABELS.anonymous, description: ANONYMOUS_LABELS.anonymousDescription },
}

interface PrivacyPickerProps {
  value: DecisionPrivacy
  onChange: (privacy: DecisionPrivacy) => void
}

/**
 * « Qui voit les votes ? » (spec Susan BAR-409 §8, parcours Zoé §1.1) : les cartes de
 * `SystemPicker` en version compacte, toujours visibles (plus de volet « Options de vote »).
 * Groupe radio : flèches pour changer, seule la carte choisie est dans l'ordre de tabulation.
 * Sous le groupe : la ligne de verrouillage, puis le texte imposé quand Anonyme est choisi.
 */
export function PrivacyPicker({ value, onChange }: PrivacyPickerProps) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0
    if (!delta) return
    e.preventDefault()
    const next = (index + delta + MODES.length) % MODES.length
    onChange(MODES[next])
    refs.current[next]?.focus()
  }

  return (
    <fieldset data-testid="decision-new-privacy">
      <legend id="decision-privacy-legend" className="mb-2 text-sm font-medium uppercase tracking-wide text-muted-foreground">
        {ANONYMOUS_LABELS.privacyLegend}
      </legend>
      <div role="radiogroup" aria-labelledby="decision-privacy-legend" className="grid grid-cols-1 gap-2 md:grid-cols-2">
        {MODES.map((mode, index) => {
          const selected = value === mode
          const Icon = PRIVACY_STYLES[mode].icon
          return (
            <button
              key={mode}
              ref={(el) => {
                refs.current[index] = el
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              aria-describedby={`decision-privacy-${mode}-desc decision-privacy-lock`}
              onClick={() => onChange(mode)}
              onKeyDown={(e) => onKeyDown(e, index)}
              data-testid={`decision-privacy-${mode}`}
              className={cn(
                'flex min-h-14 w-full items-start gap-3 rounded-lg border border-input bg-card p-3 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                selected && 'border-2 border-primary bg-primary/10 p-[11px] hover:bg-primary/10'
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full',
                  selected ? 'bg-primary text-primary-foreground' : 'border-2 border-muted-foreground/50'
                )}
              >
                {selected && <Check className="h-4 w-4" />}
              </span>
              <span className="min-w-0 flex-1 space-y-1">
                <span className="flex flex-wrap items-center gap-2">
                  <Icon className={cn('h-4 w-4 shrink-0', PRIVACY_STYLES[mode].iconColor)} aria-hidden="true" />
                  <span className="text-base font-semibold">{CARDS[mode].label}</span>
                </span>
                <span id={`decision-privacy-${mode}-desc`} className="block text-sm text-muted-foreground">
                  {CARDS[mode].description}
                </span>
                {selected && (
                  // Texte en `text-foreground` sur `bg-primary/10` (AA), la coche reste en `text-primary` (spec BAR-876 §9).
                  <span className="flex items-center gap-1 text-sm font-medium text-foreground">
                    <Check className="h-4 w-4 text-primary" aria-hidden="true" />
                    Choisi
                  </span>
                )}
              </span>
            </button>
          )
        })}
      </div>
      <p id="decision-privacy-lock" className="mt-2 text-sm text-muted-foreground">
        {ANONYMOUS_LABELS.privacyLock}
      </p>
      {value === 'anonymous' && <AnonymousNotice className="mt-3" />}
    </fieldset>
  )
}
