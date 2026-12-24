import { useEffect, useRef, useState } from 'react'

/** Intervalle de relecture pendant la clôture automatique (la tâche planifiée passe toutes les minutes). */
export const CLOSING_POLL_MS = 15_000
// setTimeout plafonne à 2^31 - 1 ms (≈ 24,8 jours) : au-delà, on ne programme rien.
const MAX_TIMEOUT_MS = 2_147_483_647

/**
 * Clôture automatique (BAR-141, parcours Zoé §4) :
 * - renvoie l'instant courant, rafraîchi au passage de l'échéance, pour que la fiche
 *   bascule d'elle-même sur « Échéance atteinte — résultat en cours de calcul » ;
 * - tant que l'échéance est atteinte mais que la décision est encore ouverte, appelle
 *   `onClosing` régulièrement et au retour sur l'appli, jusqu'à ce que la base l'ait close.
 *   L'instant renvoyé avance à chaque relecture : au-delà de 5 min d'attente, la fiche signale
 *   l'échec de la clôture automatique (BAR-410 §5.4, BAR-478).
 *
 * `closeExpected` : clôture attendue sans échéance atteinte. Vote anonyme où tous les membres
 * actifs ont participé : la base la clôt à son passage suivant, dans la minute (BAR-410 §5.3).
 */
export function useDecisionClosingWatch(
  deadline: string | null | undefined,
  isClosed: boolean,
  onClosing: () => void,
  closeExpected = false
): Date {
  const [now, setNow] = useState(() => new Date())
  // Toujours la dernière version du rappel, sans relancer le minuteur à chaque rendu.
  const onClosingRef = useRef(onClosing)
  useEffect(() => {
    onClosingRef.current = onClosing
  })
  const deadlineMs = deadline ? new Date(deadline).getTime() : NaN
  const reached = !Number.isNaN(deadlineMs) && now.getTime() > deadlineMs

  // Avant l'échéance : un seul minuteur, déclenché juste après.
  useEffect(() => {
    if (isClosed || Number.isNaN(deadlineMs) || reached) return
    const delay = deadlineMs - Date.now() + 1000
    if (delay > MAX_TIMEOUT_MS) return
    const timer = window.setTimeout(() => setNow(new Date()), Math.max(delay, 0))
    return () => window.clearTimeout(timer)
  }, [deadlineMs, isClosed, reached])

  // Échéance atteinte (ou clôture attendue), décision encore ouverte : on relit jusqu'à la clôture,
  // et l'heure avance pendant l'attente (sinon le délai de 5 min ne serait jamais franchi).
  const watching = reached || closeExpected
  useEffect(() => {
    if (isClosed || !watching) return
    const poll = () => {
      setNow(new Date())
      onClosingRef.current()
    }
    poll()
    const timer = window.setInterval(poll, CLOSING_POLL_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') poll()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [isClosed, watching])

  return now
}
