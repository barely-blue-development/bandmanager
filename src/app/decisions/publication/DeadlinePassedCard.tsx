import { useState } from 'react'
import { CalendarClock, Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { isDraftDeadlinePast, suggestedDeadlineInput } from '@/lib/decision-draft'

interface DeadlinePassedCardProps {
  /** Valeur `datetime-local` (heure de Paris) ; le parent la convertit et l'enregistre. */
  onPostpone: (parisInput: string) => Promise<void>
  /** Ouvre la confirmation « Retirer la publication ? ». */
  onWithdraw: () => void
}

/**
 * Échéance dépassée, vue auteur ou admin (parcours lot 4 §0, règle 6) : deux actions,
 * « Décaler l'échéance » (rouvre les votes) et « Retirer la publication ».
 * Champ en pleine largeur, actions en dessous : à 360 px, un `datetime-local` ne rétrécit
 * pas sous sa largeur de contenu et poussait « Décaler » hors de la carte (BAR-406).
 */
export function DeadlinePassedCard({ onPostpone, onWithdraw }: DeadlinePassedCardProps) {
  // Pré-rempli « demain même heure » et sans `min` : sur Android, un `min` à l'heure courante
  // bloquait le sélecteur d'heure même après avoir choisi un autre jour (BAR-271).
  const [value, setValue] = useState(() => suggestedDeadlineInput())
  const [saving, setSaving] = useState(false)
  const isPast = isDraftDeadlinePast(value)

  const postpone = async () => {
    if (!value || isPast || saving) return
    setSaving(true)
    try {
      await onPostpone(value)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card data-testid="publication-deadline-passed">
      <CardContent className="space-y-3 p-4">
        <p className="flex items-center gap-2 text-sm font-medium">
          <CalendarClock className="h-4 w-4 shrink-0" aria-hidden="true" />
          Échéance dépassée : les votes sont fermés.
        </p>
        <div className="space-y-1">
          <Label htmlFor="publication-postpone" className="text-xs text-muted-foreground">
            Nouvelle échéance (heure de Paris)
          </Label>
          <Input
            id="publication-postpone"
            type="datetime-local"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-invalid={isPast || undefined}
            aria-describedby={isPast ? 'publication-postpone-error' : undefined}
            className="h-11 w-full min-w-0 text-base"
            data-testid="decision-new-deadline"
          />
          {isPast && (
            // `text-destructive` est trop sombre en thème sombre : paire rouge de l'écran (AA).
            <p
              id="publication-postpone-error"
              className="text-xs text-red-700 dark:text-red-400"
              data-testid="decision-postpone-error"
            >
              Cette échéance est passée : choisis une date et une heure à venir.
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            className="min-h-11 w-full sm:w-auto"
            onClick={() => void postpone()}
            disabled={!value || isPast || saving}
            data-testid="decision-postpone-submit"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Décaler l’échéance
          </Button>
          <Button
            variant="outline"
            className="min-h-11 w-full sm:w-auto"
            onClick={onWithdraw}
            data-testid="publication-withdraw"
          >
            Retirer la publication
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
