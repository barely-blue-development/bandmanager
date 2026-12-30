import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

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
  type BallotSystem,
} from '@/lib/decision-systems'
import {
  MESSAGE_DECISION_CLOSE,
  MESSAGE_ECHEANCE_PASSEE,
  MESSAGE_NOUVELLE_VERSION,
  MESSAGE_OPTIONS_CHANGEES,
  MESSAGE_RESEAU,
  messageErreurDecision,
  refusDecision,
} from '@/lib/decision-errors'

export type BallotFailure = {
  action: 'vote' | 'remove'
  /** Refus du serveur (pas de « Réessayer » : un nouvel essai échouerait pareil). */
  refusal?: string
  /** Enregistrement à chaque tap : ligne (date, option) dont la réponse n'a pas été enregistrée. */
  optionId?: string
  /** Bulletin que « Réessayer » renverra : le dernier voulu, taps mis en file compris. */
  attempted?: Ballot
  /** Pas de connexion (et non une erreur inconnue du serveur). */
  offline?: boolean
} | null

interface Options {
  decisionId: string | undefined
  userId: string | undefined
  versionId: string | null
  system: BallotSystem
  optionIds: readonly string[]
  allowMultiple: boolean
  /** Bulletin connu du serveur pour la dernière version (vide si pas de vote). */
  serverBallot: Ballot
  /** Après une écriture réussie, ou un refus qui rend l'écran obsolète : relecture. */
  onChanged?: () => void
}

export interface DecisionBallotState {
  /**
   * Enregistrement à chaque tap (Disponibilités, Noter — règles de verdict rév. 2, BAR-203) :
   * pas de bouton « Valider », un bulletin partiel est accepté. Faux pour Choisir une option
   * et pour les systèmes du lot 6 (bulletin complet envoyé par « Valider mon vote », B3).
   */
  instant: boolean
  /** Bulletin affiché (saisie en cours, ou bulletin enregistré hors modification). */
  ballot: Ballot
  /** Dernier bulletin confirmé par le serveur — jamais un état optimiste. */
  confirmed: Ballot
  hasVote: boolean
  /** Saisie ouverte : pas encore voté, ou « Modifier » touché (toujours vrai à chaque tap). */
  editing: boolean
  pending: 'vote' | 'remove' | null
  /** Enregistrement à chaque tap : ligne en cours d'envoi (indicateur discret sur la ligne). */
  savingOption: string | null
  /** Enregistrement à chaque tap : dernière ligne enregistrée (annonce « Enregistré : … »). */
  lastSaved: string | null
  failure: BallotFailure
  progress: BallotProgress
  setBallot: (ballot: Ballot) => void
  /** Enregistrement à chaque tap : la ligne `optionId` vient de changer, `next` est le bulletin entier. */
  answer: (optionId: string, next: Ballot) => void
  startEditing: () => void
  cancelEditing: () => void
  /** Valide le bulletin (Choisir une option). */
  submit: () => Promise<void>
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
 * Bulletin d'un système à options (lot 3).
 *
 * - Disponibilités et Noter (BAR-203, règles de verdict rév. 2 et parcours de Zoé) : chaque
 *   tap envoie le bulletin entier mis à jour, partiel compris ; un bulletin vidé retire le
 *   vote. Les taps rapprochés sont regroupés (un seul envoi en vol). En cas d'échec, l'écran
 *   revient au dernier bulletin enregistré et la ligne propose « Réessayer ».
 * - Choisir une option (BAR-169) : « Valider mon vote » fixé en bas, confirmation par toast.
 *
 * Dans les deux cas : refus serveur lisible (decision-errors.ts), « Réessayer » seulement
 * quand un nouvel essai peut aboutir.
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
  const instant = system === 'availability' || system === 'rating'
  const [confirmed, setConfirmed] = useState<Ballot>(serverBallot)
  const [syncedFrom, setSyncedFrom] = useState<Ballot>(serverBallot)
  const [draft, setDraft] = useState<Ballot>(serverBallot)
  const [editing, setEditing] = useState(isBallotEmpty(serverBallot))
  const [pending, setPending] = useState<'vote' | 'remove' | null>(null)
  const [savingOption, setSavingOption] = useState<string | null>(null)
  const [lastSaved, setLastSaved] = useState<string | null>(null)
  const [failure, setFailure] = useState<BallotFailure>(null)
  // Bulletins enregistrés à chaque tap depuis la dernière relecture : une relecture lancée
  // avant le dernier envoi renvoie l'un d'eux, et ne doit pas faire reculer l'écran.
  const [echoes, setEchoes] = useState<Ballot[]>([])
  // Le membre a touché la saisie : un vote relu du serveur ne l'écrase plus.
  const [dirty, setDirty] = useState(false)
  const busy = useRef(false)
  // Enregistrement à chaque tap : bulletin voulu et ligne touchée en dernier.
  const wanted = useRef<{ ballot: Ballot; optionId: string } | null>(null)
  // Lu par `flush` entre deux envois sans attendre un rendu. `flush` et `remove` le mettent à
  // jour eux-mêmes ; cet effet couvre la resynchronisation depuis le serveur (setConfirmed au rendu).
  const confirmedRef = useRef(confirmed)
  useEffect(() => {
    confirmedRef.current = confirmed
  }, [confirmed])

  // Vote relu du serveur (autre appareil, nouvelle version, changement de système…) :
  // on resynchronise, sauf pendant un envoi ou une modification en cours.
  if (!ballotsEqual(serverBallot, syncedFrom) && pending === null) {
    setSyncedFrom(serverBallot)
    const echo = instant && !ballotsEqual(serverBallot, confirmed) && echoes.some((b) => ballotsEqual(b, serverBallot))
    if (instant && ballotsEqual(serverBallot, confirmed)) setEchoes([])
    if (!echo) {
      setConfirmed(serverBallot)
      if (instant) {
        setDraft(serverBallot)
        setEchoes([])
      } else if (!dirty || !editing || isBallotEmpty(serverBallot) || draft.system !== serverBallot.system) {
        // Saisie intacte (ex. votes pas encore chargés au premier rendu) : on adopte le vote relu.
        setDraft(serverBallot)
        setEditing(isBallotEmpty(serverBallot))
      }
    }
  }

  const hasVote = !isBallotEmpty(confirmed)
  const isEditing = instant || editing
  const ballot = isEditing ? draft : confirmed
  const progress = useMemo(() => ballotProgress(draft, optionIds, allowMultiple), [draft, optionIds, allowMultiple])

  const setBallot = useCallback((next: Ballot) => {
    setDraft(next)
    setDirty(true)
    setFailure(null)
  }, [])

  /** Envoie le bulletin voulu, puis le suivant si d'autres taps sont arrivés entre-temps. */
  const flush = useCallback(async () => {
    if (busy.current || !decisionId || !userId || !versionId) return
    busy.current = true
    setPending('vote')
    let reload = false
    try {
      for (;;) {
        const next = wanted.current
        if (!next || ballotsEqual(next.ballot, confirmedRef.current)) break
        setSavingOption(next.optionId)
        try {
          // Bulletin vidé (dernière note effacée…) : le membre redevient non-votant.
          if (isBallotEmpty(next.ballot)) await deleteDecisionVote(decisionId, userId, versionId)
          else await castDecisionBallot(decisionId, versionId, next.ballot)
        } catch (err) {
          const refusal = refusDecision(err, system) ?? undefined
          // Un tap arrivé pendant cet envoi est construit sur celui-ci : il le contient. On le
          // garde pour « Réessayer », qui renverra donc les deux réponses d'un coup.
          const latest = wanted.current ?? next
          wanted.current = null
          // La ligne revient à sa valeur enregistrée (parcours de Zoé, §0).
          setDraft(confirmedRef.current)
          setFailure({
            action: 'vote',
            refusal,
            optionId: next.optionId,
            attempted: latest.ballot,
            offline: messageErreurDecision(err) === MESSAGE_RESEAU,
          })
          if (votesFermes(refusal)) reload = true
          break
        }
        confirmedRef.current = next.ballot
        setConfirmed(next.ballot)
        setEchoes((list) => [...list, next.ballot])
        setLastSaved(next.optionId)
        reload = true
      }
    } finally {
      busy.current = false
      setPending(null)
      setSavingOption(null)
    }
    if (reload) onChanged?.()
  }, [decisionId, userId, versionId, system, onChanged])

  const answer = useCallback(
    (optionId: string, next: Ballot) => {
      setDraft(next)
      setFailure(null)
      setLastSaved(null)
      wanted.current = { ballot: next, optionId }
      void flush()
    },
    [flush]
  )

  const startEditing = useCallback(() => {
    setDraft(confirmed)
    setEditing(true)
    setDirty(false)
  }, [confirmed])

  const cancelEditing = useCallback(() => {
    setDraft(confirmed)
    setEditing(isBallotEmpty(confirmed))
    setDirty(false)
    setFailure(null)
  }, [confirmed])

  const submit = useCallback(async (): Promise<void> => {
    if (busy.current || !decisionId || !userId || !versionId) return
    if (!progress.complete) return
    if (hasVote && ballotsEqual(draft, confirmed)) {
      toast({ title: "C'est déjà ton vote" })
      setEditing(false)
      return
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
      toast({ title: hasVote ? 'Vote modifié' : 'Vote enregistré' })
      onChanged?.()
    } catch (err) {
      const refusal = refusDecision(err, system) ?? undefined
      // Le bulletin composé reste à l'écran (parcours de Zoé BAR-875, lot 6) : seul le message change.
      setFailure({ action: 'vote', refusal, offline: messageErreurDecision(err) === MESSAGE_RESEAU })
      if (votesFermes(refusal)) onChanged?.()
    } finally {
      busy.current = false
      setPending(null)
    }
  }, [decisionId, userId, versionId, system, progress.complete, draft, confirmed, hasVote, onChanged])

  const remove = useCallback(async () => {
    if (busy.current || !decisionId || !userId || !hasVote) return
    busy.current = true
    wanted.current = null
    setPending('remove')
    setFailure(null)
    setLastSaved(null)
    try {
      await deleteDecisionVote(decisionId, userId, versionId)
      const empty = emptyBallot(system)
      confirmedRef.current = empty
      setConfirmed(empty)
      setDraft(empty)
      setEditing(true)
      setDirty(false)
      toast({ title: 'Vote retiré' })
      onChanged?.()
    } catch (err) {
      const refusal = refusDecision(err, system) ?? undefined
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
    else if (failure.attempted && failure.optionId) answer(failure.optionId, failure.attempted)
    else await submit()
  }, [failure, remove, answer, submit])

  return {
    instant,
    ballot,
    confirmed,
    hasVote,
    editing: isEditing,
    pending,
    savingOption,
    lastSaved,
    failure,
    progress,
    setBallot,
    answer,
    startEditing,
    cancelEditing,
    submit,
    remove,
    retry,
  }
}
