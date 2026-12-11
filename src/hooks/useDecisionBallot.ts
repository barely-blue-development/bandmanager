import { useCallback, useMemo, useRef, useState } from 'react'

import { toast } from '@/hooks/use-toast'
import { deleteDecisionVote } from '@/lib/decisions'
import {
  ballotProgress,
  ballotsEqual,
  castDecisionBallot,
  emptyBallot,
  isBallotEmpty,
  type Ballot,
  type BallotProgress,
  type OptionSystem,
} from '@/lib/decision-systems'
import {
  MESSAGE_DECISION_CLOSE,
  MESSAGE_ECHEANCE_PASSEE,
  MESSAGE_NOUVELLE_VERSION,
  MESSAGE_OPTIONS_CHANGEES,
  refusDecision,
} from '@/lib/decision-errors'

export type BallotFailure = { action: 'vote' | 'remove'; refusal?: string } | null

interface Options {
  decisionId: string | undefined
  userId: string | undefined
  versionId: string | null
  system: OptionSystem
  optionIds: readonly string[]
  allowMultiple: boolean
  /** Bulletin connu du serveur pour la dernière version (vide si pas de vote). */
  serverBallot: Ballot
  /** Après une écriture réussie, ou un refus qui rend l'écran obsolète : relecture. */
  onChanged?: () => void
}

export interface DecisionBallotState {
  /** Bulletin affiché (saisie en cours, ou bulletin enregistré hors modification). */
  ballot: Ballot
  /** Dernier bulletin confirmé par le serveur — jamais un état optimiste. */
  confirmed: Ballot
  hasVote: boolean
  /** Saisie ouverte : pas encore voté, ou « Modifier » touché. */
  editing: boolean
  pending: 'vote' | 'remove' | null
  failure: BallotFailure
  progress: BallotProgress
  /** Options sans réponse, signalées après une tentative de validation incomplète. */
  missing: ReadonlySet<string>
  setBallot: (ballot: Ballot) => void
  startEditing: () => void
  cancelEditing: () => void
  /** Valide le bulletin. Renvoie l'id de la première option manquante si incomplet. */
  submit: () => Promise<string | null>
  remove: () => Promise<void>
  retry: () => Promise<void>
}

function votesFermes(refusal: string | undefined): boolean {
  return (
    refusal === MESSAGE_DECISION_CLOSE ||
    refusal === MESSAGE_ECHEANCE_PASSEE ||
    refusal === MESSAGE_NOUVELLE_VERSION ||
    refusal === MESSAGE_OPTIONS_CHANGEES
  )
}

/**
 * Bulletin d'un système à options (lot 3, BAR-169). Comme au lot 2 : « Valider mon vote »
 * fixé en bas, bulletin complet exigé à l'écran, confirmation par toast, refus serveur
 * lisible (decision-errors.ts), « Réessayer » seulement pour un échec réseau.
 */
export function useDecisionBallot({
  decisionId,
  userId,
  versionId,
  system,
  optionIds,
  allowMultiple,
  serverBallot,
  onChanged,
}: Options): DecisionBallotState {
  const [confirmed, setConfirmed] = useState<Ballot>(serverBallot)
  const [syncedFrom, setSyncedFrom] = useState<Ballot>(serverBallot)
  const [draft, setDraft] = useState<Ballot>(serverBallot)
  const [editing, setEditing] = useState(isBallotEmpty(serverBallot))
  const [pending, setPending] = useState<'vote' | 'remove' | null>(null)
  const [failure, setFailure] = useState<BallotFailure>(null)
  const [showMissing, setShowMissing] = useState(false)
  // Le membre a touché la saisie : un vote relu du serveur ne l'écrase plus.
  const [dirty, setDirty] = useState(false)
  const busy = useRef(false)

  // Vote relu du serveur (autre appareil, nouvelle version, changement de système…) :
  // on resynchronise, sauf pendant un envoi ou une modification en cours.
  if (!ballotsEqual(serverBallot, syncedFrom) && pending === null) {
    setSyncedFrom(serverBallot)
    setConfirmed(serverBallot)
    // Saisie intacte (ex. votes pas encore chargés au premier rendu) : on adopte le vote relu.
    if (!dirty || !editing || isBallotEmpty(serverBallot) || draft.system !== serverBallot.system) {
      setDraft(serverBallot)
      setEditing(isBallotEmpty(serverBallot))
    }
  }

  const hasVote = !isBallotEmpty(confirmed)
  const ballot = editing ? draft : confirmed
  const progress = useMemo(() => ballotProgress(draft, optionIds, allowMultiple), [draft, optionIds, allowMultiple])
  const missing = useMemo(() => {
    if (!showMissing || draft.system === 'choice') return new Set<string>()
    const values = draft.system === 'availability' ? draft.answers : draft.ratings
    return new Set(optionIds.filter((id) => values[id] === undefined))
  }, [showMissing, draft, optionIds])

  const setBallot = useCallback((next: Ballot) => {
    setDraft(next)
    setDirty(true)
    setFailure(null)
  }, [])

  const startEditing = useCallback(() => {
    setDraft(confirmed)
    setEditing(true)
    setDirty(false)
    setShowMissing(false)
  }, [confirmed])

  const cancelEditing = useCallback(() => {
    setDraft(confirmed)
    setEditing(isBallotEmpty(confirmed))
    setDirty(false)
    setShowMissing(false)
    setFailure(null)
  }, [confirmed])

  const submit = useCallback(async (): Promise<string | null> => {
    if (busy.current || !decisionId || !userId || !versionId) return null
    if (!progress.complete) {
      setShowMissing(true)
      if (draft.system === 'choice') return null
      const values = draft.system === 'availability' ? draft.answers : draft.ratings
      return optionIds.find((id) => values[id] === undefined) ?? null
    }
    if (hasVote && ballotsEqual(draft, confirmed)) {
      toast({ title: "C'est déjà ton vote" })
      setEditing(false)
      return null
    }
    busy.current = true
    setPending('vote')
    setFailure(null)
    const sent = draft
    try {
      await castDecisionBallot(decisionId, versionId, sent)
      setConfirmed(sent)
      setEditing(false)
      setDirty(false)
      setShowMissing(false)
      toast({ title: hasVote ? 'Vote modifié' : 'Vote enregistré' })
      onChanged?.()
    } catch (err) {
      const refusal = refusDecision(err) ?? undefined
      setFailure({ action: 'vote', refusal })
      if (votesFermes(refusal)) onChanged?.()
    } finally {
      busy.current = false
      setPending(null)
    }
    return null
  }, [decisionId, userId, versionId, progress.complete, draft, confirmed, hasVote, optionIds, onChanged])

  const remove = useCallback(async () => {
    if (busy.current || !decisionId || !userId || !hasVote) return
    busy.current = true
    setPending('remove')
    setFailure(null)
    try {
      await deleteDecisionVote(decisionId, userId, versionId)
      const empty = emptyBallot(system)
      setConfirmed(empty)
      setDraft(empty)
      setEditing(true)
      setDirty(false)
      toast({ title: 'Vote retiré' })
      onChanged?.()
    } catch (err) {
      const refusal = refusDecision(err) ?? undefined
      setFailure({ action: 'remove', refusal })
      if (votesFermes(refusal)) onChanged?.()
    } finally {
      busy.current = false
      setPending(null)
    }
  }, [decisionId, userId, versionId, hasVote, system, onChanged])

  const retry = useCallback(async () => {
    if (!failure || failure.refusal) return
    if (failure.action === 'remove') await remove()
    else await submit()
  }, [failure, remove, submit])

  return {
    ballot,
    confirmed,
    hasVote,
    editing,
    pending,
    failure,
    progress,
    missing,
    setBallot,
    startEditing,
    cancelEditing,
    submit,
    remove,
    retry,
  }
}
