import { useId, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { isPreferenceSystem, type VoteSystem } from '@/lib/decision-systems'
import { cn } from '@/lib/utils'
import { MORE_SYSTEMS, SYSTEM_CARDS } from '../decision-ui'
import { SystemHelper } from './SystemHelper'

// `ring-offset-background` : sans lui, le décalage de l'anneau est blanc en sombre (BAR-952).
const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background'

const isMore = (system: VoteSystem) => (MORE_SYSTEMS as readonly VoteSystem[]).includes(system)

interface SystemPickerProps {
  value: VoteSystem
  /** Système proposé d'après le sujet ou le titre (badge « Proposé »). */
  suggested: VoteSystem
  /**
   * Systèmes proposés : les 7, les 4 du lot 3 sur une base sans le lot 6, ou Pour / Contre seul
   * sur une base sans le lot 3.
   */
  systems: readonly VoteSystem[]
  /** `settings.allowMultiple` : réglage de Choisir une option conseillé par l'assistant. */
  onChange: (system: VoteSystem, settings?: { allowMultiple: boolean }) => void
}

/**
 * « Comment décider ? » : cartes de systèmes en langage courant, un exemple chacune
 * (maquettes BAR-167 §1). Groupe radio accessible : flèches pour changer, la sélection
 * porte une coche, une bordure, un fond **et** le texte « Choisi ».
 *
 * Lot 6 (parcours de Zoé BAR-875 §1.1, spec de Susan BAR-876 §1.1) : Mentions, Classer et
 * Élimination sont rangés derrière « Plus de systèmes », dans le même `radiogroup` (les flèches
 * ne parcourent que les cartes visibles). Le dépliant s'ouvre d'office quand l'un d'eux est
 * choisi ou proposé, et ne se replie pas tant que l'un d'eux est choisi. Au-dessus des cartes,
 * l'assistant « Je ne sais pas lequel choisir ».
 */
export function SystemPicker({ value, suggested, systems, onChange }: SystemPickerProps) {
  const cards = useRef(new Map<VoteSystem, HTMLButtonElement>())
  const moreId = useId()
  const lockedId = useId()
  const main = systems.filter((s) => !isMore(s))
  const more = systems.filter(isMore)

  // Ouvert d'office quand un des trois est choisi, proposé ou repris d'un brouillon ; ensuite,
  // seul le membre le replie (il ne se ferme jamais tout seul sous ses yeux).
  const wanted = isPreferenceSystem(value) || isPreferenceSystem(suggested)
  const [open, setOpen] = useState(wanted)
  const [wasWanted, setWasWanted] = useState(wanted)
  if (wanted !== wasWanted) {
    setWasWanted(wanted)
    if (wanted) setOpen(true)
  }
  const locked = more.length > 0 && isPreferenceSystem(value)
  const expanded = more.length > 0 && (open || locked)
  const visible = expanded ? [...main, ...more] : main

  const focusCard = (system: VoteSystem | null) => {
    const target = (system && cards.current.get(system)) || cards.current.get(value) || cards.current.get(visible[0])
    target?.focus()
  }

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, system: VoteSystem) => {
    const delta = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0
    const index = visible.indexOf(system)
    if (!delta || index < 0) return
    e.preventDefault()
    const next = visible[(index + delta + visible.length) % visible.length]
    onChange(next)
    cards.current.get(next)?.focus()
  }

  const renderCard = (system: VoteSystem) => {
    const card = SYSTEM_CARDS[system]
    const selected = value === system
    const Icon = card.icon
    return (
      <button
        key={system}
        ref={(el) => {
          if (el) cards.current.set(system, el)
          else cards.current.delete(system)
        }}
        type="button"
        role="radio"
        aria-checked={selected}
        tabIndex={selected ? 0 : -1}
        aria-describedby={`decision-system-${system}-desc decision-system-${system}-ex`}
        onClick={() => onChange(system)}
        onKeyDown={(e) => onKeyDown(e, system)}
        data-testid={`decision-system-${system}`}
        className={cn(
          'flex min-h-[88px] w-full items-start gap-3 rounded-lg border border-input bg-card p-4 text-left transition-colors hover:bg-accent',
          FOCUS_RING,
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
            // Texte en `text-foreground` sur `bg-primary/10` (AA), la coche reste en `text-primary` (spec §9).
            <span className="flex items-center gap-1 text-sm font-medium text-foreground">
              <Check className="h-4 w-4 text-primary" aria-hidden="true" />
              Choisi
            </span>
          )}
        </span>
      </button>
    )
  }

  return (
    <fieldset className="space-y-2">
      <legend id="decision-system-legend" className="mb-2 text-sm font-medium uppercase tracking-wide text-muted-foreground">
        Comment décider ?
      </legend>
      <SystemHelper
        systems={systems}
        onUse={(result) => {
          onChange(result.system, result.system === 'choice' ? { allowMultiple: !!result.allowMultiple } : undefined)
          setOpen(true)
        }}
        onShowAll={() => setOpen(true)}
        onExitFocus={focusCard}
      />
      <div role="radiogroup" aria-labelledby="decision-system-legend" className="grid grid-cols-1 gap-2 md:grid-cols-2">
        {main.map(renderCard)}
        {more.length > 0 && (
          <>
            <div className="space-y-1 md:col-span-2">
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={moreId}
                // Un système du lot 6 est choisi : le dépliant reste ouvert (atteignable, mais inactif).
                aria-disabled={locked || undefined}
                aria-describedby={locked ? lockedId : undefined}
                onClick={() => {
                  if (!locked) setOpen(!expanded)
                }}
                className={cn(
                  'flex h-12 w-full items-center justify-between gap-2 rounded-lg border border-dashed border-input px-4 text-sm font-medium text-foreground hover:bg-accent',
                  FOCUS_RING,
                  locked && 'cursor-not-allowed opacity-60 hover:bg-transparent'
                )}
                data-testid="decision-systems-more"
              >
                {expanded ? 'Moins de systèmes' : `Plus de systèmes · ${more.length}`}
                <ChevronDown
                  className={cn('h-4 w-4 shrink-0 transition-transform motion-reduce:transition-none', expanded && 'rotate-180')}
                  aria-hidden="true"
                />
              </button>
              {locked && (
                <p id={lockedId} className="text-xs text-muted-foreground">
                  Ouvert : un de ces systèmes est choisi.
                </p>
              )}
            </div>
            <div id={moreId} className={cn(expanded ? 'grid grid-cols-1 gap-2 md:col-span-2 md:grid-cols-2' : 'hidden')}>
              {expanded && more.map(renderCard)}
            </div>
          </>
        )}
      </div>
    </fieldset>
  )
}
