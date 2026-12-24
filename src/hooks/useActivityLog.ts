import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ACTIVITY_PAGE_SIZE,
  ActivityLogAccessDeniedError,
  fetchActivityDecisionTitles,
  fetchActivityLog,
  participationDecisionIds,
  type ActivityDecisionTitles,
  type ActivityFilters,
  type ActivityLogEntry,
} from '@/lib/activity-log'

export type ActivityLogStatus = 'loading' | 'loading-more' | 'idle' | 'error'

export interface UseActivityLogResult {
  entries: ActivityLogEntry[]
  status: ActivityLogStatus
  hasMore: boolean
  accessDenied: boolean
  /** Nombre de lignes reçues au dernier lot (annonce `aria-live`). */
  lastBatchSize: number
  /** Titres des décisions citées par une participation à un vote anonyme (BAR-478). */
  decisionTitles: ActivityDecisionTitles
  loadMore: () => void
  retry: () => void
}

/**
 * Charge le journal par lots (pagination par curseur `occurred_at, id`).
 * Un changement de filtres repart de zéro ; les réponses obsolètes sont ignorées.
 * Les lignes restent en mémoire uniquement (pas de cache persistant : données sensibles).
 */
export function useActivityLog(filters: ActivityFilters): UseActivityLogResult {
  const [entries, setEntries] = useState<ActivityLogEntry[]>([])
  const [status, setStatus] = useState<ActivityLogStatus>('loading')
  const [hasMore, setHasMore] = useState(false)
  const [accessDenied, setAccessDenied] = useState(false)
  const [lastBatchSize, setLastBatchSize] = useState(0)
  const [decisionTitles, setDecisionTitles] = useState<ActivityDecisionTitles>(() => new Map())
  const requestId = useRef(0)
  const entriesRef = useRef<ActivityLogEntry[]>([])
  // Titres déjà demandés : une décision n'est lue qu'une fois, quel que soit le nombre de lots.
  const requestedTitles = useRef(new Set<string>())
  const filtersKey = JSON.stringify(filters)
  const filtersRef = useRef(filters)
  filtersRef.current = filters

  // Une participation n'a pas de libellé (BAR-479 §3.1) : le titre de sa décision est lu à part.
  // En cas d'échec, la phrase s'affiche sans titre ; un lot suivant pourra le redemander.
  const resolveDecisionTitles = useCallback((rows: ActivityLogEntry[]) => {
    const missing = participationDecisionIds(rows).filter((id) => !requestedTitles.current.has(id))
    if (missing.length === 0) return
    for (const id of missing) requestedTitles.current.add(id)
    fetchActivityDecisionTitles(missing)
      .then((titles) => {
        if (titles.size > 0) setDecisionTitles((current) => new Map([...current, ...titles]))
      })
      .catch(() => {
        for (const id of missing) requestedTitles.current.delete(id)
      })
  }, [])

  const load = useCallback((append: boolean) => {
    const id = ++requestId.current
    const last = append ? entriesRef.current[entriesRef.current.length - 1] : undefined
    setStatus(append ? 'loading-more' : 'loading')
    if (!append) {
      entriesRef.current = []
      setEntries([])
      setHasMore(false)
    }
    fetchActivityLog(filtersRef.current, {
      cursor: last ? { occurredAt: last.occurred_at, id: last.id } : null,
    })
      .then((rows) => {
        if (id !== requestId.current) return
        entriesRef.current = append ? [...entriesRef.current, ...rows] : rows
        setEntries(entriesRef.current)
        setHasMore(rows.length >= ACTIVITY_PAGE_SIZE)
        setLastBatchSize(rows.length)
        setStatus('idle')
        resolveDecisionTitles(rows)
      })
      .catch((error: unknown) => {
        if (id !== requestId.current) return
        if (error instanceof ActivityLogAccessDeniedError) setAccessDenied(true)
        setStatus('error')
      })
  }, [resolveDecisionTitles])

  useEffect(() => {
    load(false)
  }, [filtersKey, load])

  const loadMore = useCallback(() => {
    if (status === 'idle' && hasMore) load(true)
  }, [status, hasMore, load])

  const retry = useCallback(() => {
    load(entriesRef.current.length > 0)
  }, [load])

  return { entries, status, hasMore, accessDenied, lastBatchSize, decisionTitles, loadMore, retry }
}
