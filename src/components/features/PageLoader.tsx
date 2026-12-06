import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'

interface PageLoaderProps {
  /** Occupe tout l'écran (routes hors Layout) plutôt que la zone de contenu. */
  fullScreen?: boolean
}

/** Indicateur affiché pendant le chargement d'une page différée (Suspense). */
export function PageLoader({ fullScreen = false }: PageLoaderProps) {
  return (
    <div
      role="status"
      aria-label="Chargement de la page"
      className={cn(
        'flex items-center justify-center',
        fullScreen ? 'min-h-screen' : 'min-h-[50vh]'
      )}
    >
      <Loader2 className="h-8 w-8 animate-spin text-primary" />
    </div>
  )
}
