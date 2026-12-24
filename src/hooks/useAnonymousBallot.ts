import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'

import { anonymousSendOutcome, messageErreurDecision } from '@/lib/decision-errors'
import {
  anonymousProgress,
  castAnonymousBallot,
  emptyAnonymousDraft,
  toAnonymousBallot,
  type AnonymousDraft,
  type AnonymousProgress,
} from '@/lib/decision-participations'
import type { VoteSystem } from '@/lib/decision-systems'

/** Échec d'un envoi, affiché dans le bulletin (spec Susan BAR-409 §4.5). Jamais une valeur du bulletin. */
export type AnonymousSendError =
  /** Hors ligne, ou réponse inconnue sans participation retrouvée : « Réessayer ». */
  | { kind: 'offline' }
  /** Décision close ou échéance passée entre-temps : pas de « Réessayer ». */
  | { kind: 'closed' }
  /**
   * Refus à reprendre : `retry` vrai pour un refus passager (saisie gardée, « Réessayer ») ;
   * faux quand la décision a changé (saisie effacée, fiche relue, le membre recompose).
   * Le message s'efface dès que le membre recompose.
   */
  | { kind: 'refused'; message: string; retry: boolean }
  /**
   * Refus définitif (plus membre actif, décision disparue ou plus anonyme…) : renvoyer
   * échouerait toujours. Saisie effacée, bulletin et barre d'action retirés ; le message reste.
   */
  | { kind: 'denied'; message: string }

/** Ce qui reçoit le focus quand la feuille se ferme. */
type FocusTarget = 'submit' | 'status' | 'retry' | 'error'

interface Options {
  decisionId: string | undefined
  versionId: string | null
  /** Système de la décision anonyme ; `null` tant qu'elle n'est pas chargée (ou pas anonyme). */
  system: VoteSystem | null
  /** Options de la dernière version (celle du bulletin). */
  optionIds: readonly string[]
  allowMultiple: boolean
  /** Participation du membre connecté, lue en base (`decision_participations`). */
  hasVoted: boolean
  /** Relit la participation du membre connecté : `true` / `false`, ou `null` si la lecture échoue. */
  recheckParticipation: () => Promise<boolean | null>
  /** Après une réponse du serveur : relire la fiche (participation, décision, versions, résultat). */
  onChanged: () => void
}

export interface AnonymousBallotState {
  /** Saisie en cours. Elle ne vit qu'ici, dans l'état React, jusqu'à la réponse du serveur (C9). */
  draft: AnonymousDraft
  setDraft: (draft: AnonymousDraft) => void
  progress: AnonymousProgress
  /** « Tu as voté. » : participation lue en base, ou envoi accepté par le serveur. */
  voted: boolean
  /** Le serveur a répondu « vote clos » : le bulletin se ferme sans attendre la relecture. */
  closedByServer: boolean
  sheetOpen: boolean
  /** « Valider mon vote » : ouvre la feuille de confirmation, n'envoie rien. */
  openSheet: () => void
  /** « Revenir » (ou Échap) : ferme la feuille, rien n'est envoyé. */
  closeSheet: () => void
  sending: boolean
  /** « Envoyer mon vote » : le bulletin complet, en un seul appel. */
  send: () => Promise<void>
  error: AnonymousSendError | null
  /** « Réessayer » : rouvre la feuille avec la saisie gardée en mémoire. */
  retry: () => void
  /** `onCloseAutoFocus` de la feuille : focus sur « Valider mon vote », le titre du bloc ou « Réessayer ». */
  onSheetCloseAutoFocus: (event: Event) => void
  submitRef: RefObject<HTMLButtonElement | null>
  statusRef: RefObject<HTMLParagraphElement | null>
  retryRef: RefObject<HTMLButtonElement | null>
  errorRef: RefObject<HTMLDivElement | null>
}

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

/**
 * Bulletin d'un vote anonyme (lot 5, BAR-413) : on compose, « Valider mon vote » ouvre la
 * feuille, « Envoyer mon vote » envoie le bulletin complet une seule fois
 * (`cast_anonymous_ballot`). Rien n'est envoyé au tap et rien n'est mis en file hors ligne.
 *
 * C9 : la saisie n'existe que dans l'état de ce hook. Elle est effacée dès que le serveur a
 * répondu (vote reçu, « déjà voté », vote clos, décision changée, refus définitif) ou que la
 * participation du membre est relue en base ; elle n'est gardée en mémoire que pour
 * « Réessayer » : hors ligne, réponse inconnue sans participation retrouvée, refus passager.
 * Aucun toast, aucun `console.*`.
 */
export function useAnonymousBallot({
  decisionId,
  versionId,
  system,
  optionIds,
  allowMultiple,
  hasVoted,
  recheckParticipation,
  onChanged,
}: Options): AnonymousBallotState {
  const currentSystem: VoteSystem = system ?? 'approve_reject'
  const [storedDraft, setStoredDraft] = useState<AnonymousDraft>(() => emptyAnonymousDraft(currentSystem))
  const [sheetOpen, setSheetOpen] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<AnonymousSendError | null>(null)
  const [sent, setSent] = useState(false)
  const [closedByServer, setClosedByServer] = useState(false)
  const sendingRef = useRef(false)
  const focusTarget = useRef<FocusTarget>('submit')
  const submitRef = useRef<HTMLButtonElement>(null)
  const statusRef = useRef<HTMLParagraphElement>(null)
  const retryRef = useRef<HTMLButtonElement>(null)
  const errorRef = useRef<HTMLDivElement>(null)

  // Une saisie d'un autre système (décision pas encore chargée) n'est jamais affichée.
  const draft = storedDraft.system === currentSystem ? storedDraft : emptyAnonymousDraft(currentSystem)
  const progress = useMemo(() => anonymousProgress(draft, optionIds, allowMultiple), [draft, optionIds, allowMultiple])

  // Autre décision : tout repart de zéro.
  useEffect(() => {
    setStoredDraft(emptyAnonymousDraft(currentSystem))
    setSheetOpen(false)
    setError(null)
    setSent(false)
    setClosedByServer(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seule la décision compte ici
  }, [decisionId])

  // Nouvelle version publiée avant tout vote : les options ont pu changer, la saisie repart à vide.
  useEffect(() => {
    setStoredDraft(emptyAnonymousDraft(currentSystem))
    setSheetOpen(false)
  }, [versionId, currentSystem])

  // Participation connue (relue en base, par exemple après un vote depuis un autre appareil) :
  // la saisie ne servira plus, elle est effacée comme après une réponse du serveur (C9, BAR-478).
  // Un message d'échec précédent (hors ligne, refus) ne vaut plus non plus : le vote est arrivé.
  useEffect(() => {
    if (!hasVoted) return
    setStoredDraft(emptyAnonymousDraft(currentSystem))
    setSheetOpen(false)
    setError(null)
  }, [hasVoted, currentSystem])

  const setDraft = useCallback((next: AnonymousDraft) => {
    if (sendingRef.current) return
    setStoredDraft(next)
    // Le membre recompose : le message d'un refus précédent ne vaut plus. Le message hors ligne,
    // lui, reste jusqu'au prochain envoi : le vote est peut-être déjà arrivé (C10, Charles).
    setError((current) => (current?.kind === 'refused' ? null : current))
  }, [])

  const openSheet = useCallback(() => {
    if (!progress.complete || sendingRef.current || !versionId) return
    setSheetOpen(true)
  }, [progress.complete, versionId])

  const closeSheet = useCallback(() => {
    if (sendingRef.current) return
    focusTarget.current = 'submit'
    setSheetOpen(false)
  }, [])

  /** Fin d'un envoi : la feuille se ferme, et le focus suit (spec §4.3). */
  const finish = useCallback((next: { error: AnonymousSendError | null; focus: FocusTarget; clearDraft: boolean }) => {
    if (next.clearDraft) setStoredDraft(emptyAnonymousDraft(currentSystem))
    setError(next.error)
    focusTarget.current = next.focus
    setSheetOpen(false)
  }, [currentSystem])

  const markVoted = useCallback(() => {
    setSent(true)
    finish({ error: null, focus: 'status', clearDraft: true })
    onChanged()
  }, [finish, onChanged])

  const send = useCallback(async () => {
    if (sendingRef.current || !decisionId || !versionId) return
    const ballot = toAnonymousBallot(draft)
    if (!ballot || !progress.complete) return
    setError(null)
    // Hors ligne : rien n'est envoyé, rien n'est mis en file (C9). La saisie reste en mémoire.
    if (isOffline()) {
      finish({ error: { kind: 'offline' }, focus: 'retry', clearDraft: false })
      return
    }
    sendingRef.current = true
    setSending(true)
    try {
      await castAnonymousBallot(decisionId, versionId, ballot)
      markVoted()
    } catch (err) {
      const outcome = anonymousSendOutcome(err)
      if (outcome.kind === 'already_voted') {
        markVoted()
      } else if (outcome.kind === 'closed') {
        setClosedByServer(true)
        finish({ error: { kind: 'closed' }, focus: 'status', clearDraft: true })
        onChanged()
      } else if (outcome.kind === 'outdated') {
        finish({ error: { kind: 'refused', message: outcome.message, retry: false }, focus: 'error', clearDraft: true })
        onChanged()
      } else if (outcome.kind === 'refused' && !outcome.retry) {
        // Refus définitif (non-membre, décision disparue…) : la saisie ne servira plus, elle est
        // effacée (C9) et le bulletin se ferme. Pas de « Réessayer », le focus va sur le message.
        // Pas de relecture automatique : une décision repassée en nominatif enregistre au tap.
        finish({ error: { kind: 'denied', message: outcome.message }, focus: 'error', clearDraft: true })
      } else if (outcome.kind === 'refused') {
        // Refus passager (envoi concurrent) : la saisie reste en mémoire pour « Réessayer ».
        finish({ error: { kind: 'refused', message: outcome.message, retry: true }, focus: 'retry', clearDraft: false })
      } else {
        // Réponse inconnue : le vote est peut-être arrivé. On relit la participation avant
        // d'afficher quoi que ce soit (A10 §2.3) ; la feuille reste « Envoi en cours… ».
        let participated: boolean | null = null
        try {
          participated = await recheckParticipation()
        } catch {
          participated = null
        }
        if (participated) {
          markVoted()
        } else {
          const offline = outcome.network || participated === null || isOffline()
          finish({
            error: offline ? { kind: 'offline' } : { kind: 'refused', message: messageErreurDecision(err), retry: true },
            focus: 'retry',
            clearDraft: false,
          })
        }
      }
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }, [decisionId, versionId, draft, progress.complete, finish, markVoted, onChanged, recheckParticipation])

  const retry = useCallback(() => {
    if (!progress.complete || sendingRef.current) return
    setSheetOpen(true)
  }, [progress.complete])

  const onSheetCloseAutoFocus = useCallback((event: Event) => {
    // Pas de déclencheur Radix (feuille pilotée) : sans ceci, le focus tomberait sur la page.
    event.preventDefault()
    const target = focusTarget.current
    focusTarget.current = 'submit'
    const element =
      target === 'status'
        ? statusRef.current
        : target === 'retry'
          ? (retryRef.current ?? statusRef.current)
          : target === 'error'
            ? errorRef.current
            : submitRef.current
    element?.focus()
  }, [])

  return {
    draft,
    setDraft,
    progress,
    voted: hasVoted || sent,
    closedByServer,
    sheetOpen,
    openSheet,
    closeSheet,
    sending,
    send,
    error,
    retry,
    onSheetCloseAutoFocus,
    submitRef,
    statusRef,
    retryRef,
    errorRef,
  }
}
