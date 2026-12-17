import { CalendarClock, TriangleAlert } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { parisInputToIso } from '@/lib/paris-time'
import { publicationDateIso, suggestedDeadlineIso, type PublicationContentDraft } from '@/lib/publications'
import { ContentPreview } from './ContentPreview'
import { publicationDateLabel } from './publication-ui'

interface DateStepProps {
  content: PublicationContentDraft
  onChange: (patch: Partial<PublicationContentDraft>) => void
}

/** Échéance saisie (heure de Paris) → instant ISO ; null si vide ou illisible. */
function customDeadlineIso(value: string): string | null {
  try {
    return parisInputToIso(value)
  } catch {
    return null
  }
}

/**
 * Écran 3 : date de publication (date calendaire + heure de Paris, BAR-35) et
 * échéance de validation proposée la veille à 18:00, modifiable. Les échéances
 * s'affichent en toutes lettres à l'heure de Paris, jamais au format du champ (BAR-406).
 */
export function DateStep({ content, onChange }: DateStepProps) {
  const pubIso = publicationDateIso(content)
  const suggested = suggestedDeadlineIso(pubIso)
  // Échéance retenue : celle de l'auteur s'il l'a modifiée, sinon la proposée.
  const deadline = content.deadline ? customDeadlineIso(content.deadline) : suggested
  const short = !!pubIso && !!suggested && new Date(pubIso).getTime() - Date.now() < 24 * 60 * 60 * 1000
  const notShared = content.media.filter((m) => m.shared === false).length

  return (
    <div className="space-y-6">
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">Publication prévue * (heure de Paris)</legend>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <div className="space-y-1">
            <Label htmlFor="publication-date" className="text-xs text-muted-foreground">
              Date
            </Label>
            <Input
              id="publication-date"
              type="date"
              value={content.date}
              onChange={(e) => onChange({ date: e.target.value })}
              className="h-11 text-base"
              data-testid="publication-date"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="publication-time" className="text-xs text-muted-foreground">
              Heure
            </Label>
            <Input
              id="publication-time"
              type="time"
              value={content.time}
              onChange={(e) => onChange({ time: e.target.value })}
              className="h-11 w-28 text-base"
              data-testid="publication-time"
            />
          </div>
        </div>
      </fieldset>

      <section
        className="space-y-2 rounded-lg border border-border p-3"
        aria-labelledby="publication-deadline-heading"
      >
        <h2 id="publication-deadline-heading" className="flex items-center gap-2 text-sm font-medium">
          <CalendarClock className="h-4 w-4" aria-hidden="true" />
          Échéance de validation
        </h2>
        {deadline && (
          // `data-testid` historique (contrat E2E BAR-216) : la phrase suit aussi une échéance modifiée.
          <p className="text-sm" data-testid="publication-deadline-suggestion">
            Le groupe a jusqu’au {publicationDateLabel(deadline)} pour valider.
          </p>
        )}
        {short && !content.deadline && (
          <p className="flex items-center gap-1 text-xs text-amber-800 dark:text-amber-400">
            <TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />
            Délai court : la publication a lieu dans moins de 24 h.
          </p>
        )}
        <div className="space-y-1">
          <Label htmlFor="decision-deadline" className="text-xs text-muted-foreground">
            Modifier l’échéance (facultatif)
          </Label>
          {/* Pleine largeur : un `datetime-local` ne rétrécit pas sous sa largeur de contenu et
              poussait le bouton voisin hors du cadre à 375 px (comme « Décaler », BAR-406). */}
          <Input
            id="decision-deadline"
            type="datetime-local"
            value={content.deadline}
            onChange={(e) => onChange({ deadline: e.target.value })}
            className="h-11 w-full min-w-0 text-base"
            data-testid="decision-new-deadline"
          />
          {/* Sans modification, la phrase ci-dessus donne déjà l'échéance proposée. Sans date de
              publication, rien n'est proposé : « Rétablir » ne ferait que vider le champ (R2 de
              Rached, BAR-432). Il revient avec « Proposée : … » dès que la date est saisie. */}
          {content.deadline && suggested && (
            <div className="flex items-center gap-2">
              <p className="min-w-0 text-xs text-muted-foreground" data-testid="publication-deadline-proposed">
                Proposée : {publicationDateLabel(suggested)}
              </p>
              <Button
                variant="ghost"
                className="ml-auto min-h-11 shrink-0"
                onClick={() => onChange({ deadline: '' })}
                aria-label="Rétablir l’échéance proposée"
                data-testid="publication-deadline-reset"
              >
                Rétablir
              </Button>
            </div>
          )}
        </div>
      </section>

      {notShared > 0 && (
        <p role="alert" className="flex items-start gap-2 text-sm text-amber-900 dark:text-amber-300">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {notShared} média{notShared > 1 ? 's ne sont' : ' n’est'} pas partagé{notShared > 1 ? 's' : ''} avec
          le groupe : l’envoi est bloqué.
        </p>
      )}

      <ContentPreview
        format={content.format}
        media={content.media.map((m) => ({
          fileId: m.drive_file_id,
          name: m.name,
          isVideo: m.media_type === 'video',
        }))}
        caption={content.caption}
        tags={content.tags}
        music={content.music.title ? content.music : null}
        publicationIso={pubIso}
      />
    </div>
  )
}
