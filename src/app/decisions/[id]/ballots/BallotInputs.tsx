import type { KeyboardEvent, ReactNode } from 'react'
import { Check, Loader2, Star } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { VOTE_CONFIG, type DecisionVoteValue } from '@/lib/decisions'
import {
  AVAILABILITY_LABEL,
  AVAILABILITY_ORDER,
  optionLabel,
  type Availability,
  type DecisionOption,
} from '@/lib/decision-systems'
import { cn } from '@/lib/utils'
import { AVAILABILITY_STYLES, VOTE_ICONS, VOTE_ORDER, VOTE_STYLES } from '../../decision-ui'

/** Flèches dans un groupe radio : déplace le focus **et** la sélection (WAI-ARIA radiogroup). */
function onRadioKeys(e: KeyboardEvent<HTMLElement>) {
  const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
  if (!delta) return
  const group = e.currentTarget.closest('[role="radiogroup"]')
  const radios = group ? Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]:not([disabled])')) : []
  const index = radios.indexOf(e.currentTarget)
  if (index < 0 || radios.length === 0) return
  e.preventDefault()
  const next = radios[(index + delta + radios.length) % radios.length]
  next.focus()
  next.click()
}

/** Tabulation « itinérante » : un seul arrêt par groupe, sur l'élément choisi (ou le premier). */
const rovingTab = (checked: boolean, index: number, anyChecked: boolean) => (checked || (!anyChecked && index === 0) ? 0 : -1)

interface BaseProps {
  options: readonly DecisionOption[]
  disabled?: boolean
}

/** Enregistrement à chaque tap (BAR-203) : envoi en cours et message d'échec, ligne par ligne. */
interface RowStatusProps {
  /** Ligne dont la réponse est en cours d'envoi. */
  savingOption?: string | null
  /** Contenu affiché sous la ligne (erreur + « Réessayer »). */
  renderRowStatus?: (optionId: string) => ReactNode
}

/**
 * Pour / Contre : trois gros boutons (BAR-104), sélection annoncée par `aria-pressed`.
 * `sendingValue` : bouton en cours d'envoi (nominatif, enregistrement au tap) ; jamais en
 * anonyme, où le tap ne fait que sélectionner (spec Susan BAR-409 §4.2).
 */
export function ApproveRejectBallot({
  value,
  onSelect,
  disabled,
  sendingValue = null,
}: {
  value: DecisionVoteValue | null
  onSelect: (value: DecisionVoteValue) => void
  disabled?: boolean
  sendingValue?: DecisionVoteValue | null
}) {
  return (
    <div role="group" aria-label="Ton vote" className="grid grid-cols-3 gap-2">
      {VOTE_ORDER.map((option) => {
        const selected = value === option
        const sending = sendingValue === option
        const Icon = sending ? Loader2 : selected ? Check : VOTE_ICONS[option]
        return (
          <Button
            key={option}
            type="button"
            variant="outline"
            aria-pressed={selected}
            aria-busy={sending || undefined}
            disabled={disabled}
            onClick={() => onSelect(option)}
            className={cn(
              'h-auto min-h-11 flex-col gap-1 px-1 py-2 text-sm font-semibold sm:flex-row sm:gap-2',
              selected && VOTE_STYLES[option].selected
            )}
          >
            <Icon className={cn('h-4 w-4 shrink-0', sending && 'animate-spin')} aria-hidden="true" />
            <span>{VOTE_CONFIG[option].label}</span>
          </Button>
        )
      })}
    </div>
  )
}

/** Disponibilités : une carte par date, Oui · Si besoin · Non (maquettes BAR-167 §2). Une date sans réponse reste vide. */
export function AvailabilityBallot({
  options,
  answers,
  onChange,
  disabled,
  savingOption,
  renderRowStatus,
}: BaseProps & RowStatusProps & { answers: Record<string, Availability>; onChange: (optionId: string, value: Availability) => void }) {
  return (
    <ul className="space-y-3" data-testid="ballot-availability">
      {options.map((option, i) => {
        const label = optionLabel(option)
        const current = answers[option.id]
        const saving = savingOption === option.id
        return (
          <li
            key={option.id}
            className="space-y-2 rounded-lg border border-border bg-card p-3"
            data-ballot-option={option.id}
            aria-busy={saving || undefined}
          >
            <p className="text-base font-medium">{label}</p>
            <div role="radiogroup" aria-label={label} className="grid grid-cols-3 gap-1.5 sm:gap-2">
              {AVAILABILITY_ORDER.map((value, index) => {
                const checked = current === value
                const Icon = AVAILABILITY_STYLES[value].icon
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={checked}
                    tabIndex={rovingTab(checked, index, !!current)}
                    disabled={disabled}
                    onClick={() => onChange(option.id, value)}
                    onKeyDown={onRadioKeys}
                    data-testid={`ballot-date-${i}-${value}`}
                    className={cn(
                      'flex h-11 min-w-0 items-center justify-center gap-0.5 whitespace-nowrap rounded-md border border-input bg-card px-0.5 text-[13px] font-semibold sm:gap-1 sm:px-1 sm:text-sm text-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60',
                      checked && cn('border-2 disabled:opacity-100', AVAILABILITY_STYLES[value].selected)
                    )}
                  >
                    {checked && saving && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin sm:h-4 sm:w-4" aria-hidden="true" />}
                    {checked && !saving && <Icon className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" aria-hidden="true" />}
                    <span>{AVAILABILITY_LABEL[value]}</span>
                  </button>
                )
              })}
            </div>
            {renderRowStatus?.(option.id)}
          </li>
        )
      })}
    </ul>
  )
}

/** Choisir une option : rond (une réponse) ou case (plusieurs réponses), maquettes §3. */
export function ChoiceBallot({
  options,
  selected,
  multiple,
  onChange,
  disabled,
}: BaseProps & { selected: readonly string[]; multiple: boolean; onChange: (selected: string[]) => void }) {
  const any = selected.length > 0
  return (
    <div
      role={multiple ? 'group' : 'radiogroup'}
      aria-label={multiple ? 'Coche toutes celles qui te vont' : 'Choisis une option'}
      className="space-y-2"
      data-testid="ballot-choice"
    >
      {options.map((option, i) => {
        const checked = selected.includes(option.id)
        const toggle = () => {
          if (!multiple) onChange([option.id])
          else onChange(checked ? selected.filter((id) => id !== option.id) : [...selected, option.id])
        }
        return (
          <button
            key={option.id}
            type="button"
            role={multiple ? 'checkbox' : 'radio'}
            aria-checked={checked}
            tabIndex={multiple ? 0 : rovingTab(checked, i, any)}
            disabled={disabled}
            onClick={toggle}
            onKeyDown={multiple ? undefined : onRadioKeys}
            data-testid={`ballot-option-${i}`}
            className={cn(
              'flex min-h-14 w-full items-center gap-3 rounded-lg border border-input bg-card px-4 py-2 text-left text-base transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60',
              checked && 'border-2 border-primary bg-primary/10 px-[15px] hover:bg-primary/10 disabled:opacity-100'
            )}
          >
            <span aria-hidden="true" className="flex h-11 w-6 shrink-0 items-center justify-center">
              <span
                className={cn(
                  'flex h-6 w-6 items-center justify-center',
                  multiple ? 'rounded-sm' : 'rounded-full',
                  checked ? 'bg-primary text-primary-foreground' : 'border-2 border-muted-foreground/50'
                )}
              >
                {checked && <Check className="h-4 w-4" />}
              </span>
            </span>
            <span className="min-w-0 flex-1 break-words">{optionLabel(option)}</span>
            {checked && <span className="shrink-0 text-sm font-medium text-foreground">{multiple ? 'Coché' : 'Choisi'}</span>}
          </button>
        )
      })}
    </div>
  )
}

function starsLabel(rating: number | undefined): string {
  if (!rating) return 'Pas noté'
  return `${rating} étoile${rating > 1 ? 's' : ''}`
}

/** Noter : 5 étoiles de 44 px par option, texte d'état obligatoire (maquettes §4). Une option non notée reste « Pas noté ». */
export function RatingBallot({
  options,
  ratings,
  onChange,
  disabled,
  savingOption,
  renderRowStatus,
}: BaseProps & RowStatusProps & { ratings: Record<string, number>; onChange: (optionId: string, value: number | null) => void }) {
  return (
    <ul className="space-y-3" data-testid="ballot-rating">
      {options.map((option, i) => {
        const label = optionLabel(option)
        const current = ratings[option.id]
        const saving = savingOption === option.id
        return (
          <li
            key={option.id}
            className="space-y-1 rounded-lg border border-border bg-card p-3"
            data-ballot-option={option.id}
            aria-busy={saving || undefined}
          >
            <p className="min-w-0 break-words text-base font-medium">{label}</p>
            <div className="flex flex-wrap items-center gap-x-3">
              <div role="radiogroup" aria-label={`Note pour ${label}`} className="flex gap-1">
                {[1, 2, 3, 4, 5].map((value, index) => {
                  const filled = !!current && value <= current
                  return (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={current === value}
                      aria-label={`${value} étoile${value > 1 ? 's' : ''} sur 5`}
                      tabIndex={rovingTab(current === value, index, !!current)}
                      disabled={disabled}
                      onClick={() => onChange(option.id, value)}
                      onKeyDown={onRadioKeys}
                      data-testid={`ballot-star-${i}-${value}`}
                      className="flex h-11 w-11 items-center justify-center rounded-md transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <Star
                        aria-hidden="true"
                        strokeWidth={1.5}
                        className={cn(
                          'h-7 w-7',
                          filled ? 'fill-amber-500 text-amber-700 dark:fill-amber-400 dark:text-amber-300' : 'text-muted-foreground'
                        )}
                      />
                    </button>
                  )
                })}
              </div>
              <span
                className={cn('flex items-center gap-1 text-sm tabular-nums', current ? 'font-semibold' : 'text-muted-foreground')}
                data-testid={`ballot-rating-label-${i}`}
              >
                {starsLabel(current)}
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" aria-hidden="true" />}
              </span>
              {current !== undefined && !disabled && (
                <Button type="button" variant="link" className="ml-auto min-h-11 px-1 text-muted-foreground" onClick={() => onChange(option.id, null)}>
                  Effacer<span className="sr-only"> la note de {label}</span>
                </Button>
              )}
            </div>
            {renderRowStatus?.(option.id)}
          </li>
        )
      })}
    </ul>
  )
}
