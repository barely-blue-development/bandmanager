import { Plus, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import type { DraftDateOption } from '@/lib/decision-draft'
import {
  formatCalendarDate,
  isPreferenceSystem,
  MAX_OPTIONS,
  MIN_OPTIONS,
  minOptions,
  type BallotSystem,
} from '@/lib/decision-systems'

const FIELD = 'h-11 text-base dark:[color-scheme:dark]'

function RemoveButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Button type="button" variant="ghost" size="icon" className="h-11 w-11 shrink-0" aria-label={label} onClick={onClick}>
      <X className="h-5 w-5" aria-hidden="true" />
    </Button>
  )
}

function AddButton({ label, max, count, onClick, testId }: { label: string; max: string; count: number; onClick: () => void; testId: string }) {
  const full = count >= MAX_OPTIONS
  return (
    <>
      <Button type="button" variant="outline" className="h-11 w-full" disabled={full} onClick={onClick} data-testid={testId}>
        <Plus className="h-4 w-4" aria-hidden="true" />
        {label}
      </Button>
      {full && <p className="text-sm text-muted-foreground">{max}</p>}
    </>
  )
}

/**
 * Dates proposées (Disponibilités, maquettes BAR-167 §1.1) : date calendaire et heure de
 * Paris facultative, saisies telles quelles — jamais converties en instant.
 */
export function DatesEditor({ dates, onChange }: { dates: DraftDateOption[]; onChange: (dates: DraftDateOption[]) => void }) {
  const set = (i: number, patch: Partial<DraftDateOption>) => onChange(dates.map((d, idx) => (idx === i ? { ...d, ...patch } : d)))
  return (
    <section aria-labelledby="decision-dates-title" className="space-y-2" data-testid="decision-new-dates">
      <h2 id="decision-dates-title" className="text-sm font-medium uppercase tracking-wide text-muted-foreground">
        Dates proposées
      </h2>
      <ul className="space-y-2">
        {dates.map((d, i) => {
          const n = i + 1
          const name = d.date ? formatCalendarDate(d.date, d.time || null) : `date ${n}`
          return (
            <li key={i} className="flex items-center gap-2">
              <Input
                type="date"
                aria-label={`Date ${n}`}
                value={d.date}
                onChange={(e) => set(i, { date: e.target.value })}
                className={`${FIELD} min-w-0 flex-1`}
                data-testid={`decision-date-${i}`}
              />
              <Input
                type="time"
                aria-label={`Heure de la date ${n} (facultative, heure de Paris)`}
                value={d.time}
                onChange={(e) => set(i, { time: e.target.value })}
                className={`${FIELD} w-[6.5rem] shrink-0`}
              />
              {dates.length > MIN_OPTIONS && (
                <RemoveButton label={`Supprimer la ${name}`} onClick={() => onChange(dates.filter((_, idx) => idx !== i))} />
              )}
            </li>
          )
        })}
      </ul>
      <AddButton
        label="Ajouter une date"
        max="10 dates maximum"
        count={dates.length}
        onClick={() => onChange([...dates, { date: '', time: '' }])}
        testId="decision-add-date"
      />
      <p className="text-sm text-muted-foreground">Au moins 2 dates. Heure facultative, à l&apos;heure de Paris.</p>
    </section>
  )
}

/**
 * Options à choisir ou à noter (maquettes BAR-167 §1.1), 2 à 10 ; 3 à 10 pour Mentions, Classer
 * et Élimination (B4, parcours de Zoé BAR-875 §1.1). Les lignes vides manquantes sont affichées
 * sans toucher au brouillon : changer de système n'efface rien et n'ajoute rien.
 */
export function OptionsEditor({
  options,
  onChange,
  allowMultiple,
  onAllowMultipleChange,
  system,
}: {
  options: string[]
  onChange: (options: string[]) => void
  /** Choisir une option seulement : réglage « Plusieurs réponses possibles ». */
  allowMultiple?: boolean
  onAllowMultipleChange?: (value: boolean) => void
  /** Système de la décision : fixe le minimum (2, ou 3 au lot 6) et les messages. */
  system?: BallotSystem
}) {
  const min = minOptions(system)
  const preference = isPreferenceSystem(system)
  const rows = options.length >= min ? options : [...options, ...Array.from({ length: min - options.length }, () => '')]
  return (
    <section aria-labelledby="decision-options-title" className="space-y-2" data-testid="decision-new-options">
      <h2 id="decision-options-title" className="text-sm font-medium uppercase tracking-wide text-muted-foreground">
        Options
      </h2>
      <ul className="space-y-2">
        {rows.map((label, i) => (
          <li key={i} className="flex items-center gap-2">
            <Input
              aria-label={`Option ${i + 1}`}
              placeholder={`Option ${i + 1}`}
              value={label}
              maxLength={120}
              enterKeyHint="next"
              onChange={(e) => onChange(rows.map((o, idx) => (idx === i ? e.target.value : o)))}
              className={`${FIELD} min-w-0 flex-1`}
              data-testid={`decision-option-${i}`}
            />
            {rows.length > min && (
              <RemoveButton label={`Supprimer l'option ${i + 1}`} onClick={() => onChange(rows.filter((_, idx) => idx !== i))} />
            )}
          </li>
        ))}
      </ul>
      <AddButton
        label="Ajouter une option"
        max={preference ? '10 options au plus pour ce système.' : '10 options maximum'}
        count={rows.length}
        onClick={() => onChange([...rows, ''])}
        testId="decision-add-option"
      />
      <p className="text-sm text-muted-foreground">{`Au moins ${min} options.`}</p>
      {onAllowMultipleChange && (
        <div className="flex min-h-11 items-center justify-between gap-3 pt-2">
          <div className="space-y-0.5">
            <Label htmlFor="decision-allow-multiple" className="text-base font-normal">
              Plusieurs réponses possibles
            </Label>
            <p id="decision-allow-multiple-help" className="text-sm text-muted-foreground">
              Chacun peut cocher toutes les options qui lui conviennent.
            </p>
          </div>
          <Switch
            id="decision-allow-multiple"
            checked={!!allowMultiple}
            onCheckedChange={onAllowMultipleChange}
            aria-describedby="decision-allow-multiple-help"
            data-testid="decision-allow-multiple"
          />
        </div>
      )}
    </section>
  )
}
