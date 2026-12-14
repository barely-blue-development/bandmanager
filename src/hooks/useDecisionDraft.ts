import { useCallback, useEffect, useRef, useState } from 'react'

import {
  clearDraft,
  emptyDraft,
  isDraftEmpty,
  loadDraft,
  saveDraft,
  type DecisionDraft,
} from '@/lib/decision-draft'

export type DraftPatch = Partial<Omit<DecisionDraft, 'version'>> & { version?: Partial<DecisionDraft['version']> }

export type DraftSaveStatus = 'idle' | 'saving' | 'saved' | 'error'

/** Anti-rebond de la sauvegarde automatique (parcours lot 2 §1.3). */
export const DRAFT_SAVE_DELAY_MS = 500

/**
 * Brouillon de création persistant (BAR-141). Sauvegarde automatique après chaque
 * modification (anti-rebond), et immédiate quand l'appli passe en arrière-plan
 * (`visibilitychange` / `pagehide`) ou quand l'écran se ferme.
 */
export function useDecisionDraft(userId: string | undefined) {
  // Brouillon repris : lu une seule fois, à l'ouverture de l'écran.
  const [initial] = useState(() => (userId ? loadDraft(userId) : null))
  const [draft, setDraft] = useState<DecisionDraft>(() => initial ?? emptyDraft())
  const [status, setStatus] = useState<DraftSaveStatus>(initial ? 'saved' : 'idle')
  const [resumedAt, setResumedAt] = useState<string | null>(initial?.updatedAt ?? null)

  const latest = useRef(draft)
  const pending = useRef(false)
  // Résultat de la dernière écriture : un brouillon déjà en erreur reste « non enregistré ».
  const lastSaveOk = useRef(true)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  /** Écrit ce qui est en attente. Renvoie `false` si le brouillon n'est pas sur l'appareil. */
  const flush = useCallback((): boolean => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    if (!userId) return false
    if (!pending.current) return lastSaveOk.current
    pending.current = false
    const ok = saveDraft(userId, latest.current)
    lastSaveOk.current = ok
    setStatus(!ok ? 'error' : isDraftEmpty(latest.current) ? 'idle' : 'saved')
    return ok
  }, [userId])

  /**
   * Applique une modification. Passer une fonction quand la modification dépend
   * du brouillon courant et arrive après coup (rappel du sélecteur Drive) : la
   * valeur lue au clic peut être périmée (BAR-254).
   */
  const update = useCallback(
    (patchOrFn: DraftPatch | ((prev: DecisionDraft) => DraftPatch)) => {
      setDraft((prev) => {
        const patch = typeof patchOrFn === 'function' ? patchOrFn(prev) : patchOrFn
        const next: DecisionDraft = {
          ...prev,
          ...patch,
          version: { ...prev.version, ...patch.version },
          updatedAt: new Date().toISOString(),
        }
        latest.current = next
        return next
      })
      pending.current = true
      setStatus('saving')
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(flush, DRAFT_SAVE_DELAY_MS)
    },
    [flush]
  )

  /** « Réessayer » après un échec d'enregistrement. */
  const retrySave = useCallback(() => {
    pending.current = true
    flush()
  }, [flush])

  /** « Recommencer à zéro » : efface le brouillon et repart d'un formulaire vide. */
  const reset = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    pending.current = false
    lastSaveOk.current = true
    if (userId) clearDraft(userId)
    const fresh = emptyDraft()
    latest.current = fresh
    setDraft(fresh)
    setStatus('idle')
    setResumedAt(null)
  }, [userId])

  /** Publication réussie : le brouillon est supprimé et ne doit plus être réécrit. */
  const discard = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    pending.current = false
    if (userId) clearDraft(userId)
  }, [userId])

  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    const onPageHide = () => void flush()
    document.addEventListener('visibilitychange', onHidden)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      document.removeEventListener('visibilitychange', onHidden)
      window.removeEventListener('pagehide', onPageHide)
      // Fermeture de l'écran : on écrit ce qui reste en attente.
      flush()
    }
  }, [flush])

  return { draft, update, status, resumedAt, retrySave, reset, discard, flush }
}
