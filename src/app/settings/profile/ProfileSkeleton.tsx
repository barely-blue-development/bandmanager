import { Skeleton } from '@/components/ui/skeleton'

/**
 * Écran 04 : squelette de la page Profil, pendant le chargement (et repli du `Suspense`
 * de `SettingsLayout` sur les routes du profil). Pas de page blanche ni de spinner plein écran.
 * Fichier à part : `SettingsLayout` l'importe sans embarquer le reste du profil.
 */
export function ProfileSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" data-testid="profile-skeleton">
      <span className="sr-only">Chargement du profil…</span>
      <div className="space-y-2">
        <Skeleton className="h-6 w-24" />
        <Skeleton className="h-4 w-56" />
      </div>
      <div className="flex flex-col items-center gap-3">
        <Skeleton className="h-20 w-20 rounded-full" />
        <Skeleton className="h-5 w-32" />
      </div>
      {[2, 2, 2, 3].map((rows, group) => (
        <div key={group} className="space-y-2">
          <Skeleton className="h-3 w-24" />
          <div className="divide-y overflow-hidden rounded-lg border">
            {Array.from({ length: rows }, (_, row) => (
              <div key={row} className="flex min-h-12 items-center gap-3 px-3">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="ml-auto h-4 w-20" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
