import { useRef, type KeyboardEvent } from 'react'
import { Check } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import type { VoteSystem } from '@/lib/decision-systems'
import { cn } from '@/lib/utils'
import { SYSTEM_CARDS } from '../decision-ui'

interface SystemPickerProps {
  value: VoteSystem
  /** Système proposé d'après le sujet (badge « Proposé »). */
  suggested: VoteSystem
  /** Systèmes proposés : tous, ou Pour / Contre seul sur une base sans le lot 3. */
  systems: readonly VoteSystem[]
  onChange: (system: VoteSystem) => void
}

/**
 * « Comment décider ? » : cartes de systèmes en langage courant, un exemple chacune
 * (maquettes BAR-167 §1). Groupe radio accessible : flèches pour changer, la sélection
 * porte une coche, une bordure, un fond **et** le texte « Choisi ».
 * « Plus de systèmes » (lot 6) n'est pas affiché tant qu'il n'y en a pas d'autres.
 */
export function SystemPicker({ value, suggested, systems, onChange }: SystemPickerProps) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0
    if (!delta) return
    e.preventDefault()
    const next = (index + delta + systems.length) % systems.length
    onChange(systems[next])
    refs.current[next]?.focus()
  }

  return (
    <fieldset className="space-y-2">
      <legend id="decision-system-legend" className="mb-2 text-sm font-medium uppercase tracking-wide text-muted-foreground">
        Comment décider ?
      </legend>
      <div role="radiogroup" aria-labelledby="decision-system-legend" className="grid grid-cols-1 gap-2 md:grid-cols-2">
        {systems.map((system, index) => {
          const card = SYSTEM_CARDS[system]
          const selected = value === system
          const Icon = card.icon
          return (
            <button
              key={system}
              ref={(el) => {
                refs.current[index] = el
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              tabIndex={selected ? 0 : -1}
              aria-describedby={`decision-system-${system}-desc decision-system-${system}-ex`}
              onClick={() => onChange(system)}
              onKeyDown={(e) => onKeyDown(e, index)}
              data-testid={`decision-system-${system}`}
              className={cn(
                'flex min-h-[88px] w-full items-start gap-3 rounded-lg border border-input bg-card p-4 text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                selected && 'border-2 border-primary bg-primary/10 p-[15px] hover:bg-primary/10'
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
                  <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="text-base font-semibold">{card.label}</span>
                  {suggested === system && <Badge variant="secondary">Proposé</Badge>}
                </span>
                <span id={`decision-system-${system}-desc`} className="block text-sm text-muted-foreground">
                  {card.description}
                </span>
                <span id={`decision-system-${system}-ex`} className="block text-sm italic text-muted-foreground">
                  Ex. : {card.example}
                </span>
                {selected && (
                  <span className="flex items-center gap-1 text-sm font-medium text-primary">
                    <Check className="h-4 w-4" aria-hidden="true" />
                    Choisi
                  </span>
                )}
              </span>
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}
