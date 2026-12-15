// Miniature d'un fichier du Drive du groupe, via la fonction edge drive-media
// (BAR-211). Remplace drive.google.com/thumbnail et l'iframe /preview, qui
// exigeaient une session Google dans le navigateur (vides sur Safari iOS et
// en PWA). Inès reprend l'aperçu complet dans BAR-214.
import { AlertCircle, ImageOff, Loader2, Play, RotateCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import {
  clearThumbnailFailure,
  DRIVE_THUMBNAIL_MESSAGES,
  DriveThumbnailError,
  fetchDriveThumbnail,
  knownThumbnailFailure,
  recordThumbnailFailure,
  retainThumbnailFailure,
  subscribeThumbnailFailures,
  type DriveThumbSize,
  type DriveThumbnailErrorKind,
} from '@/lib/drive-media'
import { cn } from '@/lib/utils'

type State =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'loaded'; url: string }
  | { kind: 'failed'; reason: DriveThumbnailErrorKind }

export function DriveThumbnail({
  fileId,
  alt,
  isVideo = false,
  size = 's800',
  fill = false,
  compact = false,
  className,
}: {
  fileId: string
  alt: string
  isVideo?: boolean
  size?: DriveThumbSize
  /** Remplit son cadre (aperçu au format, vignette du bulletin) : image recadrée, états à la taille du cadre. */
  fill?: boolean
  /** Vignette (56 px) : en cas d'échec, l'icône seule (message pour les lecteurs d'écran). */
  compact?: boolean
  className?: string
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined')
  // Un échec déjà connu pour ce fichier (aperçu ou autre vignette) s'affiche tout
  // de suite, sans attendre que la miniature arrive à l'écran (BAR-275).
  const [state, setState] = useState<State>(() => {
    const known = knownThumbnailFailure(fileId)
    return known ? { kind: 'failed', reason: known } : { kind: 'idle' }
  })
  const [attempt, setAttempt] = useState(0)
  const stateKindRef = useRef(state.kind)
  stateKindRef.current = state.kind
  // Vidéo sans miniature (Drive la prépare encore, ou aperçu indisponible) :
  // visuel vidéo de la maquette BAR-210 §3 plutôt qu'un état d'erreur (BAR-237).
  const videoPlaceholder = isVideo && state.kind === 'failed' && state.reason !== 'not_shared'

  // Chargement différé : seulement à l'approche de l'écran.
  useEffect(() => {
    if (visible) return
    const node = containerRef.current
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '200px' }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [visible])

  // L'échec mémorisé ne survit pas à la sortie de la fiche (BAR-279).
  useEffect(() => retainThumbnailFailure(fileId), [fileId])

  // Même fichier ailleurs dans la page : on s'aligne sur son échec, et
  // « Réessayer » sur l'une relance toutes les miniatures en échec du fichier.
  useEffect(
    () =>
      subscribeThumbnailFailures((id) => {
        if (id !== fileId || stateKindRef.current === 'loaded') return
        const known = knownThumbnailFailure(id)
        if (known) setState({ kind: 'failed', reason: known })
        else if (stateKindRef.current === 'failed') {
          setState({ kind: 'idle' })
          setAttempt((n) => n + 1)
        }
      }),
    [fileId]
  )

  useEffect(() => {
    if (!visible) return
    const known = knownThumbnailFailure(fileId)
    if (known) {
      setState({ kind: 'failed', reason: known })
      return
    }
    const controller = new AbortController()
    let objectUrl: string | null = null
    setState({ kind: 'loading' })
    fetchDriveThumbnail(fileId, size, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return
        objectUrl = URL.createObjectURL(blob)
        setState({ kind: 'loaded', url: objectUrl })
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return
        const reason = err instanceof DriveThumbnailError ? err.kind : 'error'
        setState({ kind: 'failed', reason })
        recordThumbnailFailure(fileId, reason)
      })
    return () => {
      controller.abort()
      // URL blob: révoquée au démontage ou au changement de fichier.
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [visible, fileId, size, attempt])

  return (
    <div
      ref={containerRef}
      className={cn('relative w-full bg-muted', className)}
      data-testid="drive-thumbnail"
      data-state={
        state.kind === 'loaded' || videoPlaceholder
          ? isVideo
            ? 'video'
            : 'loaded'
          : state.kind === 'failed'
            ? state.reason === 'not_shared'
              ? 'not_shared'
              : 'error'
            : 'loading'
      }
    >
      {state.kind === 'loaded' ? (
        <>
          <img
            src={state.url}
            alt={alt}
            className={fill ? 'h-full w-full object-cover' : 'max-h-96 w-full object-contain'}
          />
          {isVideo && (
            <>
              <PlayBadge compact={compact} />
              <span className="sr-only">Vidéo</span>
            </>
          )}
        </>
      ) : videoPlaceholder ? (
        <div
          className={cn('relative flex items-center justify-center bg-muted', fill ? 'h-full' : 'min-h-48')}
          role="img"
          aria-label={state.reason === 'processing' ? 'Vidéo — aperçu en préparation' : 'Vidéo — aperçu indisponible'}
        >
          <PlayBadge compact={compact} />
        </div>
      ) : state.kind === 'failed' ? (
        <div
          className={cn(
            'flex flex-col items-center justify-center gap-3 p-4 text-center',
            fill ? 'h-full' : 'min-h-48',
            compact && 'p-0',
            state.reason === 'not_shared' && 'border border-amber-600/40 bg-amber-50 dark:bg-amber-950/40'
          )}
          role="status"
        >
          {state.reason === 'not_shared' ? (
            <ImageOff className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
          ) : (
            <AlertCircle className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
          )}
          <p className={compact ? 'sr-only' : 'max-w-xs text-sm text-muted-foreground'}>
            {DRIVE_THUMBNAIL_MESSAGES[state.reason]}
          </p>
          {state.reason !== 'not_shared' && !compact && (
            <button
              type="button"
              onClick={() => {
                if (!clearThumbnailFailure(fileId)) setAttempt((n) => n + 1)
              }}
              className="inline-flex min-h-11 items-center gap-2 rounded-md px-4 text-sm font-medium text-primary hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              Réessayer
            </button>
          )}
        </div>
      ) : (
        <div
          className={cn('flex items-center justify-center', fill ? 'h-full' : 'min-h-48')}
          role="status"
          aria-label="Chargement de l’aperçu"
        >
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" />
        </div>
      )}
    </div>
  )
}

function PlayBadge({ compact }: { compact: boolean }) {
  return (
    <span className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden="true">
      <span
        className={cn(
          'flex items-center justify-center rounded-full bg-black/60 text-white',
          compact ? 'h-8 w-8' : 'h-14 w-14'
        )}
      >
        <Play className={compact ? 'ml-0.5 h-4 w-4' : 'ml-1 h-7 w-7'} fill="currentColor" />
      </span>
    </span>
  )
}
