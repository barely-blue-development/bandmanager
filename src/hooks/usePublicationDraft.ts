import { useCallback, useEffect, useRef, useState } from 'react'

import { DRAFT_SAVE_DELAY_MS, type DraftSaveStatus } from '@/hooks/useDecisionDraft'
import {
  clearPublicationDraft,
  isPublicationDraftEmpty,
  loadPublicationDraft,
  savePublicationDraft,
  type PublicationDraft,
} from '@/lib/publication-draft'
import type { PublicationContentDraft } from '@/lib/publications'

/**
 * Brouillon de l'assistant de publication (BAR-214), même comportement que le
 * brouillon du lot 2 (useDecisionDraft) : écriture sur le téléphone après chaque
 * modification (anti-rebond), et immédiate quand l'appli passe en arrière-plan.
 * `key` null : pas encore d'utilisateur, rien n'est lu ni écrit.
 */
export function usePublicationDraft(key: string | null, initial: () => PublicationDraft) {
  const [loaded] = useState(() => (key ? loadPublicationDraft(key) : null))
  const [draft, setDraft] = useState<PublicationDraft>(() => loaded ?? initial())
  const [status, setStatus] = useState<DraftSaveStatus>(loaded ? 'saved' : 'idle')
  const [resumedAt, setResumedAt] = useState<string | null>(loaded?.updatedAt ?? null)

  const latest = useRef(draft)
  const pending = useRef(false)
  const lastSaveOk = useRef(true)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const flush = useCallback((): boolean => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    if (!key) return false
    if (!pending.current) return lastSaveOk.current
    pending.current = false
    const ok = savePublicationDraft(key, latest.current)
    lastSaveOk.current = ok
    setStatus(!ok ? 'error' : isPublicationDraftEmpty(latest.current) ? 'idle' : 'saved')
    return ok
  }, [key])

  const write = useCallback(
    (next: PublicationDraft) => {
      latest.current = next
      setDraft(next)
      pending.current = true
      setStatus('saving')
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(flush, DRAFT_SAVE_DELAY_MS)
    },
    [flush]
  )

  /** Modifie le contenu (titre, médias, légende…). */
  const updateContent = useCallback(
    (patch: Partial<PublicationContentDraft>) => {
      const prev = latest.current
      write({ ...prev, content: { ...prev.content, ...patch }, updatedAt: new Date().toISOString() })
    },
    [write]
  )

  /** Modifie l'étape ou les ids serveur. */
  const updateMeta = useCallback(
    (patch: Partial<Omit<PublicationDraft, 'content'>>) => {
      write({ ...latest.current, ...patch, updatedAt: new Date().toISOString() })
    },
    [write]
  )

  const retrySave = useCallback(() => {
    pending.current = true
    flush()
  }, [flush])

  /** « Recommencer à zéro ». */
  const reset = useCallback(
    (fresh: PublicationDraft) => {
      if (timer.current) clearTimeout(timer.current)
      pending.current = false
      lastSaveOk.current = true
      if (key) clearPublicationDraft(key)
      latest.current = fresh
      setDraft(fresh)
      setStatus('idle')
      setResumedAt(null)
    },
    [key]
  )

  /** Envoi réussi : le brouillon local est supprimé et n'est plus réécrit. */
  const discard = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    pending.current = false
    if (key) clearPublicationDraft(key)
  }, [key])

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
      flush()
    }
  }, [flush])

  return { draft, latest, updateContent, updateMeta, status, resumedAt, retrySave, reset, discard, flush }
}
