import { useCallback, useEffect, useRef, useState } from 'react'

import {
  clearDraft,
  emptyDraft,
  isDraftEmpty,
  loadDraft,
  saveDraft,
  type DecisionDraft,
} from '@/lib/decision-draft'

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
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const flush = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    if (!userId || !pending.current) return
    pending.current = false
    const ok = saveDraft(userId, latest.current)
    setStatus(!ok ? 'error' : isDraftEmpty(latest.current) ? 'idle' : 'saved')
  }, [userId])

  const update = useCallback(
    (patch: Partial<Omit<DecisionDraft, 'version'>> & { version?: Partial<DecisionDraft['version']> }) => {
      setDraft((prev) => {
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
    document.addEventListener('visibilitychange', onHidden)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', onHidden)
      window.removeEventListener('pagehide', flush)
      // Fermeture de l'écran : on écrit ce qui reste en attente.
      flush()
    }
  }, [flush])

  return { draft, update, status, resumedAt, retrySave, reset, discard, flush }
}
