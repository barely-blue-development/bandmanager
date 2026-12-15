import { ArrowDown, ArrowUp, Check, ExternalLink, HardDrive, Play, Trash2, TriangleAlert } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { DriveThumbnail } from '@/components/features/drive/DriveThumbnail'
import { driveViewUrl } from '@/lib/drive-media'
import {
  FORMAT_LABELS,
  MEDIA_LIMIT,
  PUBLICATION_FORMATS,
  reelError,
  type PublicationContentDraft,
  type PublicationFormat,
  type PublicationMediaDraft,
} from '@/lib/publications'
import { cn } from '@/lib/utils'

interface MediaStepProps {
  content: PublicationContentDraft
  onChange: (patch: Partial<PublicationContentDraft>) => void
  onAddMedia: () => void
}

function move<T>(list: T[], from: number, to: number): T[] {
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

/** Écran 1 : titre, format, médias choisis dans le Drive (parcours Zoé BAR-209 §1). */
export function MediaStep({ content, onChange, onAddMedia }: MediaStepProps) {
  const { media, format } = content
  const setMedia = (next: PublicationMediaDraft[]) => onChange({ media: next })
  // Sans média, c'est « Ajoute au moins un média » qui s'applique : pas d'alerte Reel sur un écran vide.
  const reel = media.length > 0 ? reelError(content) : null

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Label htmlFor="publication-title">Titre *</Label>
        <Input
          id="publication-title"
          value={content.title}
          onChange={(e) => onChange({ title: e.target.value })}
          placeholder="Ex : Post Insta du concert de samedi"
          enterKeyHint="next"
          className="h-11 text-base"
          data-testid="decision-new-title"
        />
      </div>

      <fieldset className="space-y-2">
        <legend className="mb-2 text-sm font-medium">Format *</legend>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Format de la publication">
          {PUBLICATION_FORMATS.map((f: PublicationFormat) => {
            const selected = format === f
            return (
              <button
                key={f}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onChange({ format: f })}
                data-testid={`publication-format-${f}`}
                className={cn(
                  'flex min-h-11 flex-col items-center justify-center rounded-md border border-input px-2 py-1 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  selected
                    ? 'border-primary bg-primary/10 text-foreground ring-1 ring-primary'
                    : 'bg-background hover:bg-accent'
                )}
              >
                <span className="flex items-center gap-1">
                  {selected && <Check className="h-4 w-4" aria-hidden="true" />}
                  {FORMAT_LABELS[f].label}
                </span>
                <span className="text-xs font-normal text-muted-foreground">{FORMAT_LABELS[f].ratio}</span>
              </button>
            )
          })}
        </div>
        {/* Zone toujours présente : le lecteur d'écran annonce le message dès qu'il apparaît. */}
        <div aria-live="polite" data-testid="publication-format-error-region">
          {reel ? (
            <p
              className="flex items-start gap-2 text-sm text-red-700 dark:text-red-400"
              data-testid="publication-format-error"
            >
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {reel}
            </p>
          ) : (
            format === 'reel' && (
              <p className="text-xs text-muted-foreground">Un Reel contient une seule vidéo.</p>
            )
          )}
        </div>
      </fieldset>

      <section className="space-y-3" aria-labelledby="publication-media-heading">
        <div className="flex items-center justify-between gap-2">
          <h2 id="publication-media-heading" className="text-sm font-medium">
            Médias ({media.length}/{MEDIA_LIMIT})
          </h2>
        </div>

        {media.length === 0 && (
          <p className="rounded-lg border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
            Choisis les photos ou vidéos dans le Drive du groupe.
          </p>
        )}

        <ol className="space-y-2" data-testid="publication-media-list">
          {media.map((m, i) => {
            const n = i + 1
            const drive = m.drive_file_id ? driveViewUrl(m.drive_file_id) : null
            return (
              <li
                key={`${m.drive_file_id ?? m.legacy_element_id}-${i}`}
                className={cn(
                  'space-y-2 rounded-lg border p-2',
                  m.shared === false
                    ? 'border-amber-600/60 bg-amber-50 dark:bg-amber-950/30'
                    : 'border-border'
                )}
                data-testid={`publication-media-${n}`}
                data-shared={m.shared === false ? 'false' : 'true'}
              >
                <div className="flex items-center gap-2">
                  <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-md">
                    {m.drive_file_id ? (
                      <DriveThumbnail
                        fileId={m.drive_file_id}
                        alt={m.name}
                        size="s220"
                        fill
                        compact
                        className="h-full"
                      />
                    ) : (
                      <div className="h-full bg-muted" />
                    )}
                    {m.media_type === 'video' && (
                      <Play
                        className="absolute bottom-1 right-1 h-4 w-4 text-white drop-shadow"
                        fill="currentColor"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{m.name || `Média ${n}`}</p>
                    <p className="text-xs text-muted-foreground">
                      {n}. {m.media_type === 'video' ? 'Vidéo' : 'Photo'}
                    </p>
                  </div>
                  <div className="flex shrink-0">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-11 w-11"
                      aria-label={`Monter le média ${n}`}
                      disabled={i === 0}
                      onClick={() => setMedia(move(media, i, i - 1))}
                      data-testid={`publication-media-${n}-up`}
                    >
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-11 w-11"
                      aria-label={`Descendre le média ${n}`}
                      disabled={i === media.length - 1}
                      onClick={() => setMedia(move(media, i, i + 1))}
                      data-testid={`publication-media-${n}-down`}
                    >
                      <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-11 w-11"
                      aria-label={`Retirer le média ${n}`}
                      onClick={() => setMedia(media.filter((_, j) => j !== i))}
                      data-testid={`publication-media-${n}-remove`}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
                {m.shared === false && (
                  <div
                    role="alert"
                    className="flex flex-wrap items-start gap-2 text-sm text-amber-900 dark:text-amber-300"
                    data-testid="publication-media-not-shared"
                  >
                    <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      Pas partagé avec le groupe : les autres membres ne pourront pas voir ce fichier. Mets-le
                      dans le dossier Drive du groupe, puis reviens ici.
                    </span>
                    {drive && (
                      <Button asChild variant="outline" size="sm" className="min-h-11">
                        <a href={drive} target="_blank" rel="noopener noreferrer" data-testid="drive-open">
                          <ExternalLink className="h-4 w-4" aria-hidden="true" />
                          Ouvrir dans Drive
                        </a>
                      </Button>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ol>

        <Button
          variant="outline"
          className="min-h-11 w-full"
          onClick={onAddMedia}
          disabled={media.length >= MEDIA_LIMIT}
          data-testid="publication-media-add"
        >
          <HardDrive className="h-4 w-4" aria-hidden="true" />
          Ajouter depuis le Drive du groupe
        </Button>
      </section>
    </div>
  )
}
