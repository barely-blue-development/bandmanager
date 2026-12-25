import { useCallback, useEffect, useRef, useState } from 'react'

import { ToastAction } from '@/components/ui/toast'
import { toast } from '@/hooks/use-toast'
import {
  deleteDecisionVote,
  upsertDecisionVote,
  VOTE_CONFIG,
  type DecisionVoteValue,
} from '@/lib/decisions'
import {
  MESSAGE_DECISION_CLOSE,
  MESSAGE_ECHEANCE_PASSEE,
  MESSAGE_NOUVELLE_VERSION,
  refusDecision,
} from '@/lib/decision-errors'

/** Délai pendant lequel « Annuler » reste proposé après un retrait de vote. */
export const UNDO_DURATION_MS = 5000

export type VotePending = DecisionVoteValue | 'remove' | null
/**
 * Échec d'écriture. `refusal` (BAR-134) porte le message lisible quand la base a refusé
 * l'écriture (décision close, échéance passée…) : réessayer ne servirait à rien.
 * Absent pour un échec réseau ou inconnu, qui reste réessayable.
 */
export type VoteFailure =
  | { action: 'vote'; value: DecisionVoteValue; refusal?: string }
  | { action: 'remove'; refusal?: string }
  | null

function withRefusal<T extends { action: 'vote' | 'remove' }>(failure: T, err: unknown): T & { refusal?: string } {
  const refusal = refusDecision(err)
  return refusal ? { ...failure, refusal } : failure
}

/**
 * Refus qui rend l'écran obsolète : vote fermé (close ou échéance passée, BAR-136) ou
 * version dépassée (BAR-141). L'écran doit se recharger.
 */
function votesFermes(failure: { refusal?: string }): boolean {
  return (
    failure.refusal === MESSAGE_DECISION_CLOSE ||
    failure.refusal === MESSAGE_ECHEANCE_PASSEE ||
    failure.refusal === MESSAGE_NOUVELLE_VERSION
  )
}

interface Options {
  decisionId: string | undefined
  userId: string | undefined
  versionId: string | null
  /** Vote connu du serveur (recalculé à chaque rechargement). */
  currentVote: DecisionVoteValue | null
  /**
   * Appelé après chaque écriture réussie (rechargement silencieux de la participation),
   * et après un refus « décision close » / « échéance passée » pour afficher « Vote clos » (BAR-136).
   */
  onChanged?: () => void
}

export interface DecisionVoteState {
  /** Vote confirmé par le serveur — jamais un état optimiste. */
  vote: DecisionVoteValue | null
  pending: VotePending
  failure: VoteFailure
  cast: (value: DecisionVoteValue) => Promise<void>
  remove: () => Promise<void>
  retry: () => Promise<void>
}

/**
 * Vote de l'utilisateur courant sur une décision (lot 1, BAR-108) :
 * - retoucher le vote déjà choisi ne fait rien (simple rappel) ;
 * - le retrait est explicite et annulable 5 s via le toast, tant qu'on reste sur la fiche (BAR-1014) ;
 * - en cas d'échec, l'état précédent est conservé et `failure` permet de réessayer.
 */
export function useDecisionVote({ decisionId, userId, versionId, currentVote, onChanged }: Options): DecisionVoteState {
  const [vote, setVote] = useState<DecisionVoteValue | null>(currentVote)
  const [syncedFrom, setSyncedFrom] = useState<DecisionVoteValue | null>(currentVote)
  const [pending, setPending] = useState<VotePending>(null)
  const [failure, setFailure] = useState<VoteFailure>(null)
  // Garde synchrone contre le double toucher (avant même le prochain rendu).
  const busy = useRef(false)
  // « Annuler » d'un retrait n'est valable que si rien n'a bougé depuis (BAR-112) :
  // chaque écriture réussie incrémente `revision`, et `latestVote` suit le vote affiché
  // (y compris un vote resynchronisé depuis le serveur, ex. revote sur un autre appareil).
  const revision = useRef(0)
  const latestVote = useRef<DecisionVoteValue | null>(currentVote)
  useEffect(() => {
    latestVote.current = vote
  }, [vote])
  // « Annuler » ne vaut que sur la fiche où le vote a été retiré (BAR-112, BAR-1014). La
  // notification est globale (`<Toaster />` d'App.tsx), mais son « Annuler » relit les votes de
  // cette fiche : on la ferme quand on quitte la fiche ou quand elle affiche une autre décision.
  // Sa fermeture ne vise qu'elle : une notification affichée depuis, ici ou ailleurs, reste.
  // Même mécanisme que `useRetryToast` du profil (BAR-966).
  const dismissUndo = useRef<(() => void) | null>(null)
  // Fiches quittées : « Annuler » reste touchable pendant l'animation de fermeture, mais un
  // retrait fait sur une fiche quittée ne se rétablit plus.
  const screenId = useRef(0)
  useEffect(
    () => () => {
      screenId.current += 1
      dismissUndo.current?.()
      dismissUndo.current = null
    },
    [decisionId]
  )

  if (currentVote !== syncedFrom && pending === null) {
    setSyncedFrom(currentVote)
    setVote(currentVote)
  }

  const write = useCallback(
    async (value: DecisionVoteValue): Promise<boolean> => {
      if (!decisionId || !userId) return false
      await upsertDecisionVote(decisionId, userId, value, versionId)
      return true
    },
    [decisionId, userId, versionId]
  )

  const restore = useCallback(
    async (value: DecisionVoteValue, removalRevision: number, removalScreen: number) => {
      if (screenId.current !== removalScreen || busy.current) return
      if (revision.current !== removalRevision || latestVote.current !== null) {
        // Le membre a revoté pendant le délai d'annulation : on n'écrase pas ce nouveau vote.
        toast({ title: 'Ton nouveau vote est conservé' })
        return
      }
      busy.current = true
      setPending(value)
      setFailure(null)
      try {
        if (await write(value)) {
          revision.current += 1
          setVote(value)
          toast({ title: `Vote rétabli : ${VOTE_CONFIG[value].label}` })
          onChanged?.()
        }
      } catch (err) {
        const next = withRefusal({ action: 'vote', value }, err)
        setFailure(next)
        if (votesFermes(next)) onChanged?.()
      } finally {
        busy.current = false
        setPending(null)
      }
    },
    [write, onChanged]
  )

  const cast = useCallback(
    async (value: DecisionVoteValue) => {
      if (busy.current || !decisionId || !userId) return
      if (value === vote) {
        toast({ title: "C'est déjà ton vote" })
        return
      }
      const previous = vote
      busy.current = true
      setPending(value)
      setFailure(null)
      try {
        await write(value)
        revision.current += 1
        setVote(value)
        const label = VOTE_CONFIG[value].label
        toast({ title: previous ? `Vote modifié : ${label}` : `Vote enregistré : ${label}` })
        onChanged?.()
      } catch (err) {
        // Pas d'état optimiste : `vote` reste la dernière valeur confirmée.
        const next = withRefusal({ action: 'vote', value }, err)
        setFailure(next)
        if (votesFermes(next)) onChanged?.()
      } finally {
        busy.current = false
        setPending(null)
      }
    },
    [decisionId, userId, vote, write, onChanged]
  )

  const remove = useCallback(async () => {
    if (busy.current || !decisionId || !userId || !vote) return
    const previous = vote
    const removalScreen = screenId.current
    busy.current = true
    setPending('remove')
    setFailure(null)
    try {
      await deleteDecisionVote(decisionId, userId, versionId)
      const removalRevision = ++revision.current
      setVote(null)
      if (screenId.current === removalScreen) {
        dismissUndo.current = toast({
          title: 'Vote retiré',
          duration: UNDO_DURATION_MS,
          action: (
            <ToastAction
              altText="Annuler le retrait du vote"
              onClick={() => void restore(previous, removalRevision, removalScreen)}
            >
              Annuler
            </ToastAction>
          ),
        }).dismiss
      } else {
        // Fiche quittée pendant l'envoi : le retrait est fait, sans « Annuler » (BAR-1014).
        toast({ title: 'Vote retiré' })
      }
      onChanged?.()
    } catch (err) {
      const next = withRefusal({ action: 'remove' as const }, err)
      setFailure(next)
      if (votesFermes(next)) onChanged?.()
    } finally {
      busy.current = false
      setPending(null)
    }
  }, [decisionId, userId, versionId, vote, restore, onChanged])

  const retry = useCallback(async () => {
    if (!failure || failure.refusal) return
    if (failure.action === 'remove') await remove()
    else await cast(failure.value)
  }, [failure, cast, remove])

  return { vote, pending, failure, cast, remove, retry }
}
