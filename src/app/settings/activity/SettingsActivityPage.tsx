import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useSearchParams } from 'react-router-dom'
import { Loader2, Search, SlidersHorizontal, WifiOff, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAuth } from '@/contexts/AuthContext'
import { useActivityLog } from '@/hooks/useActivityLog'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { listAppUsers } from '@/lib/app-users'
import {
  ACTIVITY_EVENT_TYPE_LABELS,
  ACTIVITY_MODULE_LABELS,
  ACTIVITY_PERIOD_LABELS,
  ACTIVITY_PERIODS,
  countActiveFilters,
  DEFAULT_ACTIVITY_FILTERS,
  filtersFromSearchParams,
  filtersToSearchParams,
  formatActivityTime,
  type ActivityFilters,
} from '@/lib/activity-log'
import { ActivityFiltersDialog, type ActivityUserOption } from './ActivityFiltersDialog'
import { ActivityLogList } from './ActivityLogList'

function useOnline() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])
  return online
}

/**
 * Journal d'activité (admin) — BAR-52, maquette de Zoé (BAR-49).
 * La vraie barrière est la RLS (BAR-51) : ici on masque et on redirige.
 */
export function SettingsActivityPage() {
  const { isAdmin } = useAuth()
  if (!isAdmin) return <Navigate to="/settings" replace />
  return <ActivityJournal />
}

function ActivityJournal() {
  const [searchParams, setSearchParams] = useSearchParams()
  const filters = useMemo(() => filtersFromSearchParams(searchParams), [searchParams])
  const [searchInput, setSearchInput] = useState(filters.search)
  const debouncedSearch = useDebouncedValue(searchInput, 300)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [users, setUsers] = useState<ActivityUserOption[]>([])
  const [loadedAt, setLoadedAt] = useState<string | null>(null)
  const online = useOnline()
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const filtersButtonRef = useRef<HTMLButtonElement | null>(null)

  const applyFilters = useCallback(
    (next: ActivityFilters) => setSearchParams(filtersToSearchParams(next), { replace: true }),
    [setSearchParams]
  )

  // Recherche libre : reflétée dans l'URL après 300 ms. L'effet ne réagit qu'à la
  // frappe (debouncedSearch), pas aux changements d'URL venus d'ailleurs (« Voir toute
  // l'activité de X », retour arrière…) : sinon il réinjecterait l'ancienne recherche.
  // (setSearchParams, donc applyFilters, change d'identité à chaque changement d'URL.)
  const filtersRef = useRef(filters)
  filtersRef.current = filters
  const pushedSearchRef = useRef(filters.search.trim())
  const lastDebouncedRef = useRef(debouncedSearch)
  useEffect(() => {
    if (debouncedSearch === lastDebouncedRef.current) return
    lastDebouncedRef.current = debouncedSearch
    const current = filtersRef.current
    const next = debouncedSearch.trim()
    if (next === current.search.trim()) return
    pushedSearchRef.current = next
    applyFilters({ ...current, search: next })
  }, [debouncedSearch, applyFilters])

  // URL modifiée hors du champ : on resynchronise le champ sur l'URL.
  useEffect(() => {
    if (filters.search.trim() === pushedSearchRef.current) return
    pushedSearchRef.current = filters.search.trim()
    setSearchInput(filters.search)
  }, [filters.search])

  useEffect(() => {
    let cancelled = false
    listAppUsers()
      .then((rows) => {
        if (cancelled) return
        setUsers(rows.map((u) => ({ email: u.email, name: u.name || u.email })))
      })
      .catch(() => {
        // Le filtre utilisateur reste vide ; la liste fonctionne sans.
      })
    return () => {
      cancelled = true
    }
  }, [])

  const { entries, status, hasMore, accessDenied, lastBatchSize, decisionTitles, loadMore, retry } =
    useActivityLog(filters)

  useEffect(() => {
    if (status === 'idle') setLoadedAt(new Date().toISOString())
  }, [status])

  // Chargement progressif : IntersectionObserver + bouton de repli.
  useEffect(() => {
    const node = sentinelRef.current
    if (!node || typeof IntersectionObserver === 'undefined' || !online) return
    const observer = new IntersectionObserver((items) => {
      if (items.some((i) => i.isIntersecting)) loadMore()
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [loadMore, online, entries.length])

  if (accessDenied) return <Navigate to="/settings" replace />

  const userName = (email: string) => users.find((u) => u.email === email)?.name ?? email
  const activeCount = countActiveFilters(filters)
  const hasAnyFilter =
    activeCount > 0 || filters.search !== '' || filters.period !== DEFAULT_ACTIVITY_FILTERS.period

  const chips: { key: string; label: string; remove: () => void }[] = [
    ...filters.users.map((email) => ({
      key: `user:${email}`,
      label: userName(email),
      remove: () => applyFilters({ ...filters, users: filters.users.filter((u) => u !== email) }),
    })),
    ...filters.eventTypes.map((t) => ({
      key: `type:${t}`,
      label: ACTIVITY_EVENT_TYPE_LABELS[t],
      remove: () => applyFilters({ ...filters, eventTypes: filters.eventTypes.filter((v) => v !== t) }),
    })),
    ...filters.modules.map((m) => ({
      key: `module:${m}`,
      label: ACTIVITY_MODULE_LABELS[m],
      remove: () => applyFilters({ ...filters, modules: filters.modules.filter((v) => v !== m) }),
    })),
    ...(filters.sensitiveOnly
      ? [
          {
            key: 'sensitive',
            label: 'Sensibles',
            remove: () => applyFilters({ ...filters, sensitiveOnly: false }),
          },
        ]
      : []),
    ...(filters.entityType && filters.entityId
      ? [
          {
            key: 'entity',
            label: 'Objet précis',
            remove: () => applyFilters({ ...filters, entityType: '', entityId: '' }),
          },
        ]
      : []),
  ]

  const resetAll = () => {
    setSearchInput('')
    applyFilters(DEFAULT_ACTIVITY_FILTERS)
  }

  const isInitialLoading = status === 'loading'

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Journal d’activité</h2>
        <p className="text-sm text-foreground/70">Connexions et modifications des membres, heure de Paris.</p>
      </div>

      <div className="space-y-3">
        <div className="relative">
          <Label htmlFor="activity-search" className="sr-only">
            Rechercher dans le journal
          </Label>
          <Search
            aria-hidden="true"
            className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground/60"
          />
          <Input
            id="activity-search"
            type="search"
            placeholder="Rechercher (nom de salle, titre…)"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="pl-9"
          />
        </div>

        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          <Button
            variant="outline"
            size="sm"
            className="shrink-0"
            ref={filtersButtonRef}
            onClick={() => setFiltersOpen(true)}
            aria-label={
              activeCount ? `Filtres, ${activeCount} actif${activeCount > 1 ? 's' : ''}` : 'Filtres'
            }
          >
            <SlidersHorizontal aria-hidden="true" className="mr-1.5 h-4 w-4" />
            Filtres{activeCount ? ` (${activeCount})` : ''}
          </Button>
          <div role="group" aria-label="Période" className="flex gap-2">
            {ACTIVITY_PERIODS.map((p) => (
              <Button
                key={p}
                variant={filters.period === p ? 'default' : 'outline'}
                size="sm"
                className="shrink-0"
                aria-pressed={filters.period === p}
                onClick={() => applyFilters({ ...filters, period: p })}
              >
                {ACTIVITY_PERIOD_LABELS[p]}
              </Button>
            ))}
          </div>
        </div>

        {filters.period === 'custom' && (
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="activity-from">Du</Label>
              <Input
                id="activity-from"
                type="date"
                value={filters.from}
                max={filters.to || undefined}
                onChange={(e) => applyFilters({ ...filters, from: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="activity-to">Au (inclus)</Label>
              <Input
                id="activity-to"
                type="date"
                value={filters.to}
                min={filters.from || undefined}
                onChange={(e) => applyFilters({ ...filters, to: e.target.value })}
              />
            </div>
          </div>
        )}

        {chips.length > 0 && (
          <ul aria-label="Filtres actifs" className="flex flex-wrap items-center gap-2">
            {chips.map((chip) => (
              <li key={chip.key}>
                <button
                  type="button"
                  onClick={chip.remove}
                  aria-label={`Retirer le filtre ${chip.label}`}
                  className="inline-flex min-h-8 items-center gap-1 rounded-full border bg-secondary px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {chip.label}
                  <X aria-hidden="true" className="h-3 w-3" />
                </button>
              </li>
            ))}
            <li>
              <Button variant="link" size="sm" className="h-8 px-1" onClick={resetAll}>
                Tout effacer
              </Button>
            </li>
          </ul>
        )}
      </div>

      {!online && (
        <p role="status" className="flex items-start gap-2 rounded-md border bg-muted p-3 text-sm">
          <WifiOff aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          Hors ligne — affichage des dernières données chargées
          {loadedAt ? ` (à ${formatActivityTime(loadedAt)})` : ''}.
        </p>
      )}

      {status === 'error' && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/40 p-3 text-sm"
        >
          <span>Impossible de charger le journal.</span>
          <Button variant="outline" size="sm" onClick={retry} disabled={!online}>
            Réessayer
          </Button>
        </div>
      )}

      {isInitialLoading && (
        <ul aria-busy="true" aria-label="Chargement du journal" className="space-y-3">
          {Array.from({ length: 6 }, (_, i) => (
            <li key={i} className="flex animate-pulse items-start gap-3 py-2">
              <span className="h-8 w-8 rounded-full bg-muted" />
              <span className="flex-1 space-y-2">
                <span className="block h-3 w-3/4 rounded bg-muted" />
                <span className="block h-3 w-1/3 rounded bg-muted" />
              </span>
            </li>
          ))}
        </ul>
      )}

      {!isInitialLoading && status !== 'error' && entries.length === 0 && (
        <div className="space-y-3 py-8 text-center text-sm">
          {hasAnyFilter ? (
            <>
              <p>Aucun événement ne correspond à ces filtres.</p>
              <p className="text-foreground/70">
                Période : {ACTIVITY_PERIOD_LABELS[filters.period].toLowerCase()}.
              </p>
              <Button variant="outline" onClick={resetAll}>
                Réinitialiser les filtres
              </Button>
            </>
          ) : (
            <p>
              Aucune activité enregistrée pour l’instant. Les connexions et modifications apparaîtront ici.
            </p>
          )}
        </div>
      )}

      {entries.length > 0 && (
        <ActivityLogList
          entries={entries}
          decisionTitles={decisionTitles}
          onShowActor={(email) => {
            setSearchInput('')
            applyFilters({ ...DEFAULT_ACTIVITY_FILTERS, period: filters.period, users: [email] })
          }}
          onShowEntity={(entityType, entityId) => {
            setSearchInput('')
            applyFilters({ ...DEFAULT_ACTIVITY_FILTERS, period: 'all', entityType, entityId })
          }}
        />
      )}

      <div ref={sentinelRef} />

      {entries.length > 0 && (
        <div className="flex flex-col items-center gap-2 pb-2 text-sm">
          {hasMore ? (
            <>
              <Button
                variant="outline"
                onClick={loadMore}
                disabled={!online || status === 'loading-more'}
                aria-describedby={!online ? 'activity-offline-hint' : undefined}
              >
                {status === 'loading-more' && (
                  <Loader2 aria-hidden="true" className="mr-2 h-4 w-4 animate-spin" />
                )}
                Charger plus
              </Button>
              {!online && (
                <p id="activity-offline-hint" className="text-foreground/70">
                  Reconnectez-vous pour charger la suite.
                </p>
              )}
            </>
          ) : (
            status === 'idle' && <p className="text-foreground/70">Début du journal atteint.</p>
          )}
        </div>
      )}

      <p aria-live="polite" className="sr-only">
        {status === 'idle' && entries.length > lastBatchSize && lastBatchSize > 0
          ? `${lastBatchSize} événement${lastBatchSize > 1 ? 's' : ''} supplémentaire${lastBatchSize > 1 ? 's' : ''} chargé${lastBatchSize > 1 ? 's' : ''}`
          : ''}
      </p>

      <ActivityFiltersDialog
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        value={{ ...filters, search: searchInput }}
        users={users}
        onApply={applyFilters}
        returnFocusRef={filtersButtonRef}
      />
    </div>
  )
}
