import { useCallback, useEffect, useState } from 'react'

import {
  listConcertPreparationMemberStatuses,
  setConcertPreparationMemberChecklistStatus,
  type ConcertPreparationMemberChecklistStatus,
} from '@/lib/concert-preparation-members'

/** `loading` : première lecture du concert ; `error` : lecture en échec (bloc en erreur + « Réessayer »). */
export type MemberStatusesLoadState = 'loading' | 'ready' | 'error'

export interface ConcertPreparationMembers {
  statuses: ConcertPreparationMemberChecklistStatus[]
  loadState: MemberStatusesLoadState
  /** Relecture lancée par « Réessayer » : le bloc reste en erreur jusqu'au résultat. */
  isRetrying: boolean
  retry: () => void
  /** Coche ou décoche la checklist du membre connecté ; l'erreur remonte à l'appelant. */
  setCompleted: (isCompleted: boolean) => Promise<void>
}

interface LoadedStatuses {
  concertId: string
  /** `null` : la lecture a échoué. */
  statuses: ConcertPreparationMemberChecklistStatus[] | null
}

const NO_STATUSES: ConcertPreparationMemberChecklistStatus[] = []

/**
 * Statuts de checklist des membres d'un concert, pour la page Préparation (BAR-965).
 * Ils viennent de la fonction edge `concert-preparation-members`, lue à part des tables du
 * concert : si elle échoue (CORS d'une préversion *.vercel.app, voulu depuis BAR-24, ou
 * fonction indisponible), seul le bloc « Checklist des membres » passe en erreur, jamais la page.
 */
export function useConcertPreparationMembers(concertId: string | undefined): ConcertPreparationMembers {
  const [loaded, setLoaded] = useState<LoadedStatuses | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [isRetrying, setIsRetrying] = useState(false)

  useEffect(() => {
    if (!concertId) return
    let cancelled = false
    const load = async () => {
      try {
        const statuses = await listConcertPreparationMemberStatuses(concertId)
        if (!cancelled) setLoaded({ concertId, statuses })
      } catch (error) {
        if (cancelled) return
        console.error('[Préparation] statuts des membres illisibles', error)
        setLoaded({ concertId, statuses: null })
      } finally {
        if (!cancelled) setIsRetrying(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [concertId, reloadKey])

  // Résultat d'un autre concert (passage direct d'une préparation à l'autre) : lecture en cours.
  const current = loaded?.concertId === concertId ? loaded : null
  const loadState: MemberStatusesLoadState = !current ? 'loading' : current.statuses ? 'ready' : 'error'

  const retry = useCallback(() => {
    setIsRetrying(true)
    setReloadKey((key) => key + 1)
  }, [])

  const setCompleted = useCallback(
    async (isCompleted: boolean) => {
      if (!concertId) return
      const next = await setConcertPreparationMemberChecklistStatus(concertId, isCompleted)
      setLoaded((previous) => {
        if (previous?.concertId !== concertId || !previous.statuses) return previous
        const index = previous.statuses.findIndex((status) => status.memberEmail === next.memberEmail)
        const statuses =
          index < 0 ? [...previous.statuses, next] : previous.statuses.map((status, i) => (i === index ? next : status))
        return { concertId, statuses }
      })
    },
    [concertId]
  )

  return { statuses: current?.statuses ?? NO_STATUSES, loadState, isRetrying, retry, setCompleted }
}
