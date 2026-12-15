import { useCallback, useEffect, useRef, useState } from 'react'

import { listAppUsersWithAuthUid, type AppUserWithAuthUid } from '@/lib/app-users'
import { listDecisionVersions, type DecisionVersion } from '@/lib/decisions'
import {
  getPublicationState,
  listElementStates,
  listElementVotes,
  listPublicationElements,
  type ElementState,
  type ElementVote,
  type PublicationElement,
  type PublicationState,
} from '@/lib/publications'

export interface PublicationData {
  state: PublicationState | null
  elements: PublicationElement[]
  versions: DecisionVersion[]
  elementStates: ElementState[]
  votes: ElementVote[]
  users: AppUserWithAuthUid[]
}

const EMPTY: PublicationData = {
  state: null,
  elements: [],
  versions: [],
  elementStates: [],
  votes: [],
  users: [],
}

/**
 * Données de la fiche d'une publication (BAR-214) : état serveur, éléments de toutes
 * les versions, état de chaque élément et bulletins de la dernière version envoyée.
 * Les relectures se chevauchent (un vote par tap) : seule la dernière lancée met à jour.
 */
export function usePublication(decisionId: string) {
  const [data, setData] = useState<PublicationData>(EMPTY)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const seq = useRef(0)

  const load = useCallback(async () => {
    const mine = ++seq.current
    const [state, elements, versions, users] = await Promise.all([
      getPublicationState(decisionId),
      listPublicationElements(decisionId),
      listDecisionVersions(decisionId),
      listAppUsersWithAuthUid(),
    ])
    const versionId = state?.version_id
    const [elementStates, votes] = versionId
      ? await Promise.all([listElementStates(versionId), listElementVotes(versionId)])
      : [[], []]
    if (mine !== seq.current) return
    setData({ state, elements, versions, elementStates, votes, users })
  }, [decisionId])

  useEffect(() => {
    let cancelled = false
    setIsLoading(true)
    setError(null)
    load()
      .catch((e: unknown) => {
        if (!cancelled) setError(e)
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [load])

  /** Relecture après un vote ; une erreur garde l'état connu. */
  const reload = useCallback(async () => {
    try {
      await load()
    } catch {
      // L'écran garde le dernier état : le vote lui-même est déjà confirmé ou refusé.
    }
  }, [load])

  return { data, isLoading, error, reload }
}
