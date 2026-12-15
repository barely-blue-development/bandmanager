import { useEffect, useRef, useState } from 'react'
import { CalendarClock, ChevronLeft, ChevronRight, ExternalLink, ImageIcon, Music2 } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { DriveThumbnail } from '@/components/features/drive/DriveThumbnail'
import { driveViewUrl } from '@/lib/drive-media'
import { FORMAT_LABELS, type PublicationFormat } from '@/lib/publications'
import { cn } from '@/lib/utils'
import { publicationDateLabel } from './publication-ui'

export interface PreviewMedia {
  /** Id Drive ; absent pour un ancien lien repris (pas de miniature). */
  fileId?: string | null
  name: string
  isVideo: boolean
}

export interface ContentPreviewProps {
  format: PublicationFormat
  media: PreviewMedia[]
  caption: string
  tags: string[]
  music: { title: string; artist?: string | null; url?: string | null } | null
  publicationIso: string | null
}

type Ratio = '9:16' | '4:5'
const TAGS_SHOWN = 8
/**
 * Au-delà, les points (44 px chacun) passent sur 2 lignes à 360 px : on bascule sur
 * une navigation « ‹ 3 / 12 › » sur une seule ligne (BAR-279).
 */
export const MAX_DOTS = 7

/**
 * Cadre plafonné à 60 % de la hauteur d'écran (maquette §2, BAR-275) : la largeur
 * suit la hauteur maximale pour garder le ratio, ce qui revient à
 * `max-h-[60svh] w-auto mx-auto` sur un cadre à ratio fixe. Sans plafond, le 9:16
 * repoussait le bulletin d'environ 1,5 écran.
 */
const FRAME_WIDTH: Record<Ratio, string> = {
  '9:16': 'w-[min(100%,calc(60svh*9/16))]',
  '4:5': 'w-[min(100%,calc(60svh*4/5))]',
}

/**
 * Aperçu au format (maquettes Susan BAR-210 §2) : cadre 9:16 ou 4:5, carrousel natif
 * (scroll-snap, sans bibliothèque), légende tronquée, tags, musique, date.
 * Rendu neutre : ni avatar, ni bouton de réseau social.
 */
export function ContentPreview({ format, media, caption, tags, music, publicationIso }: ContentPreviewProps) {
  const [ratio, setRatio] = useState<Ratio>(FORMAT_LABELS[format].ratio)
  const [index, setIndex] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const trackRef = useRef<HTMLDivElement>(null)

  useEffect(() => setRatio(FORMAT_LABELS[format].ratio), [format])
  useEffect(() => {
    if (index > media.length - 1) setIndex(Math.max(media.length - 1, 0))
  }, [index, media.length])

  // Défilement lancé par un bouton : on ignore les positions intermédiaires du
  // défilement animé, sinon deux appuis rapides sur « › » repartent d'un index
  // périmé (BAR-279). Filet de sécurité si l'utilisateur glisse entre-temps : à la
  // levée du verrou, l'index est recalé sur le média réellement affiché (BAR-281).
  const targetRef = useRef<number | null>(null)
  const targetTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(targetTimerRef.current), [])

  /** Média réellement affiché d'après la position du défilement, ou null si inconnue. */
  const shownIndex = () => {
    const track = trackRef.current
    if (!track || !track.clientWidth) return null
    return Math.round(track.scrollLeft / track.clientWidth)
  }

  const goTo = (i: number) => {
    const track = trackRef.current
    const next = Math.min(Math.max(i, 0), media.length - 1)
    setIndex(next)
    targetRef.current = next
    clearTimeout(targetTimerRef.current)
    targetTimerRef.current = setTimeout(() => {
      targetRef.current = null
      const shown = shownIndex()
      if (shown !== null) setIndex(Math.min(shown, Math.max(media.length - 1, 0)))
    }, 1000)
    track?.scrollTo?.({ left: next * track.clientWidth, behavior: 'smooth' })
  }

  const onScroll = () => {
    const shown = shownIndex()
    if (shown === null) return
    if (targetRef.current !== null) {
      if (shown !== targetRef.current) return
      targetRef.current = null
    }
    setIndex(shown)
  }

  const current = media[index]
  const currentDrive = current?.fileId ? driveViewUrl(current.fileId) : null
  const shownTags = tags.slice(0, TAGS_SHOWN)

  return (
    <Card
      className="mx-auto w-full max-w-[360px] overflow-hidden p-0"
      data-testid="content-preview"
      data-format={ratio}
    >
      <div
        className="grid grid-cols-2 gap-1 border-b border-border p-1"
        role="group"
        aria-label="Format de l’aperçu"
      >
        {(['9:16', '4:5'] as Ratio[]).map((r) => (
          <button
            key={r}
            type="button"
            aria-pressed={ratio === r}
            onClick={() => setRatio(r)}
            data-testid={`content-preview-format-${r.replace(':', '-')}`}
            className={cn(
              'min-h-11 rounded-md px-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              ratio === r ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-accent'
            )}
          >
            {r === '9:16' ? '9:16 Story / Reel' : '4:5 Post'}
          </button>
        ))}
      </div>

      <div
        className={cn('relative mx-auto', FRAME_WIDTH[ratio])}
        role="region"
        aria-roledescription="carrousel"
        aria-label={`Aperçu de la publication, format ${ratio}`}
      >
        <div
          ref={trackRef}
          onScroll={onScroll}
          className={cn(
            'flex w-full snap-x snap-mandatory overflow-x-auto bg-muted [scrollbar-width:none]',
            ratio === '9:16' ? 'aspect-[9/16]' : 'aspect-[4/5]'
          )}
          data-testid="content-preview-carousel"
        >
          {media.length === 0 ? (
            <div className="flex w-full shrink-0 items-center justify-center text-muted-foreground">
              <ImageIcon className="h-6 w-6" aria-hidden="true" />
              <span className="sr-only">Aucun média</span>
            </div>
          ) : (
            media.map((m, i) => (
              <div
                key={`${m.fileId ?? m.name}-${i}`}
                className="relative h-full w-full shrink-0 snap-center"
                aria-label={`Média ${i + 1} sur ${media.length}`}
                data-testid={`content-preview-slide-${i + 1}`}
              >
                {m.fileId ? (
                  <DriveThumbnail
                    fileId={m.fileId}
                    alt={`Média ${i + 1} sur ${media.length}, ${m.name}`}
                    isVideo={m.isVideo}
                    fill
                    className="h-full"
                  />
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-sm text-muted-foreground">
                    <ImageIcon className="h-6 w-6" aria-hidden="true" />
                    <span className="break-all">{m.name}</span>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
        {/* Au-delà de MAX_DOTS, la ligne « ‹ n / N › » sous le cadre remplace compteur et flèches. */}
        {media.length > 1 && media.length <= MAX_DOTS && (
          <>
            <Badge
              variant="secondary"
              className="absolute right-2 top-2 bg-background/80 backdrop-blur"
              data-testid="content-preview-counter"
            >
              {index + 1} / {media.length}
            </Badge>
            <Button
              variant="secondary"
              size="icon"
              className="absolute left-2 top-1/2 hidden h-11 w-11 -translate-y-1/2 lg:flex"
              aria-label="Média précédent"
              onClick={() => goTo(index - 1)}
              disabled={index === 0}
              data-testid="content-preview-prev"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </Button>
            <Button
              variant="secondary"
              size="icon"
              className="absolute right-2 top-1/2 hidden h-11 w-11 -translate-y-1/2 lg:flex"
              aria-label="Média suivant"
              onClick={() => goTo(index + 1)}
              disabled={index === media.length - 1}
              data-testid="content-preview-next"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </Button>
          </>
        )}
      </div>

      {media.length > MAX_DOTS && (
        <div
          className="flex items-center justify-center gap-2"
          role="group"
          aria-label="Choisir le média affiché"
          data-testid="content-preview-stepper"
        >
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11"
            aria-label="Média précédent"
            onClick={() => goTo(index - 1)}
            disabled={index === 0}
            data-testid="content-preview-step-prev"
          >
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </Button>
          <p
            className="min-w-20 text-center text-sm tabular-nums text-muted-foreground"
            aria-live="polite"
            data-testid="content-preview-position"
          >
            <span aria-hidden="true">
              {index + 1} / {media.length}
            </span>
            <span className="sr-only">
              Média {index + 1} sur {media.length}
            </span>
          </p>
          <Button
            variant="ghost"
            size="icon"
            className="h-11 w-11"
            aria-label="Média suivant"
            onClick={() => goTo(index + 1)}
            disabled={index === media.length - 1}
            data-testid="content-preview-step-next"
          >
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </Button>
        </div>
      )}

      {media.length > 1 && media.length <= MAX_DOTS && (
        <div className="flex justify-center" role="group" aria-label="Choisir le média affiché">
          {media.map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => goTo(i)}
              aria-label={`Média ${i + 1} sur ${media.length}`}
              aria-current={i === index ? 'true' : undefined}
              className="flex h-11 w-11 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              data-testid={`content-preview-dot-${i + 1}`}
              data-active={i === index ? 'true' : 'false'}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'h-2 rounded-full transition-all',
                  i === index ? 'w-4 bg-foreground' : 'w-2 bg-muted-foreground/40'
                )}
              />
            </button>
          ))}
        </div>
      )}

      <div className="space-y-2 p-3 text-sm">
        {currentDrive && (
          <Button asChild variant="outline" className="min-h-11 w-full sm:w-auto">
            <a href={currentDrive} target="_blank" rel="noopener noreferrer" data-testid="drive-open">
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              Ouvrir dans Drive
            </a>
          </Button>
        )}
        {caption && (
          <div>
            <p
              className={cn('whitespace-pre-wrap break-words', !expanded && 'line-clamp-2')}
              data-testid="content-preview-caption"
            >
              {caption}
            </p>
            {caption.length > 90 && (
              <Button
                variant="link"
                className="h-11 px-0"
                onClick={() => setExpanded((v) => !v)}
                aria-expanded={expanded}
                data-testid="content-preview-caption-toggle"
              >
                {expanded ? 'Voir moins' : 'Voir plus'}
              </Button>
            )}
          </div>
        )}
        {tags.length > 0 && (
          <div className="flex flex-wrap gap-1.5" data-testid="content-preview-tags">
            {shownTags.map((t) => (
              <Badge key={t} variant="outline" className="font-normal">
                {t}
              </Badge>
            ))}
            {tags.length > TAGS_SHOWN && (
              <Badge variant="outline" className="font-normal">
                +{tags.length - TAGS_SHOWN}
              </Badge>
            )}
          </div>
        )}
        {music?.title && (
          <p className="flex min-h-6 items-center gap-2" data-testid="content-preview-music">
            <Music2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="truncate">{[music.title, music.artist].filter(Boolean).join(' — ')}</span>
          </p>
        )}
        {publicationIso && (
          <p className="flex items-center gap-2 text-muted-foreground" data-testid="content-preview-date">
            <CalendarClock className="h-4 w-4 shrink-0" aria-hidden="true" />
            Publication prévue {publicationDateLabel(publicationIso)}
          </p>
        )}
      </div>
    </Card>
  )
}
