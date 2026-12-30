import { useEffect, useMemo, useState } from 'react'
import { currentHostBand, fetchPublicBandName, hostBandSlugToGreet, type HostBand } from '@/lib/bands'

/** Groupe de l'adresse de la page (sous-domaine, ou choix de développement), BAR-1173. */
export function useHostBand(): HostBand {
  return useMemo(() => currentHostBand(), [])
}

/**
 * Nom du groupe à afficher sur la page de connexion de son adresse : `null` sur `band-manager.org`
 * et `www` (rien ne change pour Barely Blue), pendant la lecture, ou si le nom est introuvable.
 */
export function usePublicBandName(hostBand: HostBand): string | null {
  const slug = hostBandSlugToGreet(hostBand)
  const [result, setResult] = useState<{ slug: string; name: string | null } | null>(null)

  useEffect(() => {
    if (!slug) return
    let cancelled = false
    void fetchPublicBandName(slug).then((name) => {
      if (!cancelled) setResult({ slug, name })
    })
    return () => {
      cancelled = true
    }
  }, [slug])

  return slug && result?.slug === slug ? result.name : null
}
