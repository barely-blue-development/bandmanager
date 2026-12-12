// Miniature d'un fichier du Drive du groupe, via la fonction edge drive-media
// (BAR-211). Remplace drive.google.com/thumbnail et l'iframe /preview, qui
// exigeaient une session Google dans le navigateur (vides sur Safari iOS et
// en PWA). Inès reprend l'aperçu complet dans BAR-214.
import { AlertCircle, ImageOff, Loader2, Play, RotateCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import {
  DRIVE_THUMBNAIL_MESSAGES,
  DriveThumbnailError,
  fetchDriveThumbnail,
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
  className,
}: {
  fileId: string
  alt: string
  isVideo?: boolean
  size?: DriveThumbSize
  className?: string
}) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined')
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [attempt, setAttempt] = useState(0)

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

  useEffect(() => {
    if (!visible) return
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
        setState({ kind: 'failed', reason: err instanceof DriveThumbnailError ? err.kind : 'error' })
      })
    return () => {
      controller.abort()
      // URL blob: révoquée au démontage ou au changement de fichier.
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [visible, fileId, size, attempt])

  return (
    <div ref={containerRef} className={cn('relative w-full bg-muted', className)}>
      {state.kind === 'loaded' ? (
        <>
          <img src={state.url} alt={alt} className="max-h-96 w-full object-contain" />
          {isVideo && (
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center" aria-hidden="true">
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/60 text-white">
                <Play className="ml-1 h-7 w-7" fill="currentColor" />
              </span>
            </span>
          )}
        </>
      ) : state.kind === 'failed' ? (
        <div className="flex min-h-48 flex-col items-center justify-center gap-3 p-4 text-center" role="status">
          {state.reason === 'not_shared' ? (
            <ImageOff className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
          ) : (
            <AlertCircle className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
          )}
          <p className="max-w-xs text-sm text-muted-foreground">{DRIVE_THUMBNAIL_MESSAGES[state.reason]}</p>
          {state.reason !== 'not_shared' && (
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="inline-flex min-h-11 items-center gap-2 rounded-md px-4 text-sm font-medium text-primary hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              Réessayer
            </button>
          )}
        </div>
      ) : (
        <div className="flex min-h-48 items-center justify-center" role="status" aria-label="Chargement de l’aperçu">
          <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-hidden="true" />
        </div>
      )}
    </div>
  )
}
