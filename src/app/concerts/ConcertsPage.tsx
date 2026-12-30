import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { parseISO } from 'date-fns'
import { Calendar, MapPin, Plus, Search, Filter, ChevronDown, ChevronRight } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import { useBandName } from '@/hooks/useBandName'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { listContacts, type Contact } from '@/lib/contacts'
import {
  createConcert,
  listConcerts,
  formatDateTime,
  type Concert,
  type ConcertStatus,
} from '@/lib/concerts'
import { listVenues, type Venue } from '@/lib/venues'
import { ConcertFormDialog, type ConcertDraft } from './ConcertFormDialog'
import { cn } from '@/lib/utils'

const statusOptions: Array<{ value: 'all' | ConcertStatus; label: string }> = [
  { value: 'all', label: 'Tous' },
  { value: 'contacted', label: 'Contacté' },
  { value: 'negotiating', label: 'Négociation' },
  { value: 'accepted', label: 'Accepté' },
  { value: 'refused', label: 'Refusé' },
  { value: 'completed', label: 'Terminé' },
  { value: 'cancelled', label: 'Annulé' },
]

function statusLabel(status: ConcertStatus) {
  return statusOptions.find((s) => s.value === status)?.label ?? status
}

function statusVariant(status: ConcertStatus): 'default' | 'secondary' | 'destructive' | 'outline' {
  switch (status) {
    case 'accepted':
      return 'default'
    case 'refused':
    case 'cancelled':
      return 'destructive'
    case 'completed':
      return 'outline'
    default:
      return 'secondary'
  }
}

// Couleurs du thème, plus aucun gris codé en dur (BAR-1231) : le thème clair prend les valeurs
// standard des autres pages. Les variantes `dark:` gardent au thème sombre, celui par défaut, son
// rendu d'origine : en sombre, `muted` à 50 % sur le fond de page redonne l'ancien gris des fonds.
export default function ConcertsPage() {
  // « Notre groupe » de la programmation créée avec un concert : le groupe du compte (BAR-1173).
  const bandName = useBandName()
  const [concerts, setConcerts] = useState<Concert[]>([])
  const [venues, setVenues] = useState<Venue[]>([])
  const [contacts, setContacts] = useState<Contact[]>([])
  const [isLoading, setIsLoading] = useState(true)

  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 250)
  const [statusFilter, setStatusFilter] = useState<'all' | ConcertStatus>('all')

  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [isSaving, setIsSaving] = useState(false)

  const [isUpcomingExpanded, setIsUpcomingExpanded] = useState(true)
  const [isPastExpanded, setIsPastExpanded] = useState(true)

  const load = async (silent = false) => {
    try {
      if (!silent) setIsLoading(true)
      const [c, v, ct] = await Promise.all([listConcerts(), listVenues(), listContacts()])
      setConcerts(c)
      setVenues(v)
      setContacts(ct)
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    const loadEffect = async () => {
      const t0 = Date.now()
      console.debug('[ConcertsPage] load started')
      try {
        if (!cancelled) setIsLoading(true)

        // Watchdog: warn if still loading after 5 s, then again at 10 s
        const watchdog5 = setTimeout(() => {
          if (!cancelled) console.warn('[ConcertsPage] still loading after 5 s — check network / auth mutex')
        }, 5_000)
        const watchdog10 = setTimeout(() => {
          if (!cancelled) console.error('[ConcertsPage] still loading after 10 s — spinner likely stuck')
        }, 10_000)

        const track = <T,>(label: string, p: Promise<T>): Promise<T> => {
          const start = Date.now()
          return p.then(
            (v) => { console.debug(`[ConcertsPage] ${label} OK (${Date.now() - start}ms)`); return v },
            (e) => { console.error(`[ConcertsPage] ${label} FAILED (${Date.now() - start}ms)`, e); throw e },
          )
        }

        const [c, v, ct] = await Promise.all([
          track('listConcerts', listConcerts()),
          track('listVenues', listVenues()),
          track('listContacts', listContacts()),
        ])

        clearTimeout(watchdog5)
        clearTimeout(watchdog10)
        console.debug(`[ConcertsPage] load complete (${Date.now() - t0}ms)`)

        if (cancelled) return
        setConcerts(c)
        setVenues(v)
        setContacts(ct)
      } catch (e) {
        if (!cancelled) {
          console.error('[ConcertsPage] load error', e)
          toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false)
        }
      }
    }
    void loadEffect()
    return () => {
      cancelled = true
    }
  }, [])

  const venueById = useMemo(() => new Map(venues.map((v) => [v.id, v])), [venues])

  const filtered = useMemo(() => {
    const needle = debouncedSearch.trim().toLowerCase()
    return concerts
      .filter((c) => (statusFilter === 'all' ? true : c.status === statusFilter))
      .filter((c) => {
        if (!needle) return true
        const venue = c.venue_id ? venueById.get(c.venue_id) : null
        const hay = `${venue?.name ?? ''} ${venue?.city ?? ''} ${c.status}`.toLowerCase()
        return hay.includes(needle)
      })
  }, [concerts, debouncedSearch, statusFilter, venueById])

  const now = useMemo(() => new Date(), [])

  const upcoming = useMemo(
    () =>
      filtered
        .filter((c) => {
          try {
            const end = c.date_end ? parseISO(c.date_end) : parseISO(c.date_start)
            return end >= now
          } catch {
            return true
          }
        })
        .sort((a, b) => (a.date_start < b.date_start ? -1 : 1)),
    [filtered, now]
  )

  const past = useMemo(
    () => filtered.filter((c) => {
      try {
        const end = c.date_end ? parseISO(c.date_end) : parseISO(c.date_start)
        return end < now
      } catch {
        return false
      }
    }),
    [filtered, now]
  )

  const submitConcert = async (draft: ConcertDraft) => {
    setIsSaving(true)
    try {
      await createConcert(draft, { bandName })
      toast({ title: 'Concert créé' })
      setIsCreateOpen(false)
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSaving(false)
    }
  }

  const renderCard = (concert: Concert) => {
    const venue = concert.venue_id ? venueById.get(concert.venue_id) : null

    let isPast = false
    try {
      const end = concert.date_end ? parseISO(concert.date_end) : parseISO(concert.date_start)
      isPast = end < now
    } catch {
      // ignore
    }

    const showStatusBadge = !(isPast && concert.status === 'completed')

    return (
      <Card
        key={concert.id}
        data-testid="concert-card"
        className="group relative overflow-hidden transition-all hover:bg-muted/50 hover:shadow-lg active:scale-[0.98] sm:active:scale-100 dark:border-border/50 dark:bg-muted/20 dark:hover:bg-muted/30"
      >
        {concert.status === 'accepted' && (
          <div className="absolute left-0 top-0 h-full w-1 bg-gradient-to-b from-primary to-blue-600" />
        )}
        <CardContent className="p-4">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Link
                  to={`/concerts/${concert.id}`}
                  className="text-lg font-bold tracking-tight hover:underline sm:text-xl"
                >
                  {venue?.name ?? 'Lieu à définir'}
                </Link>
                <div className="flex gap-2">
                  {showStatusBadge && (
                    <Badge
                      variant={statusVariant(concert.status as ConcertStatus)}
                      className={cn(
                        "capitalize",
                        concert.status === 'accepted' && "bg-primary/20 text-primary border-primary/30"
                      )}
                    >
                      {statusLabel(concert.status as ConcertStatus)}
                    </Badge>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <Calendar className="h-3.5 w-3.5" />
                <span>{formatDateTime(concert.date_start, concert.date_end)}</span>
                {venue?.city && (
                  <>
                    <span className="mx-1 text-muted-foreground/35">·</span>
                    <MapPin className="h-3.5 w-3.5" />
                    <span className="truncate">{venue.city}</span>
                  </>
                )}
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-8 py-2">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-3xl font-extrabold tracking-tight sm:text-4xl">Concerts</h1>
        </div>
        <Button
          onClick={() => setIsCreateOpen(true)}
          data-testid="concert-add"
          className="h-11 rounded-full bg-primary px-6 font-semibold shadow-[0_0_20px_rgba(37,99,235,0.3)] hover:shadow-[0_0_25px_rgba(37,99,235,0.5)] active:scale-95"
        >
          <Plus className="h-5 w-5" />
          Nouveau Concert
        </Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground opacity-70" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher par lieu ou ville"
            className="h-11 bg-muted/25 pl-10 focus:ring-primary/20"
            data-testid="concert-search"
          />
        </div>
        <div className="relative">
          <Filter className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground opacity-70" />
          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as 'all' | ConcertStatus)}>
            <SelectTrigger
              className="h-11 w-full bg-muted/25 pl-10 focus:ring-primary/20 sm:w-[180px]"
              data-testid="concert-status-filter"
            >
              <SelectValue placeholder="Statut" />
            </SelectTrigger>
            <SelectContent>
              {statusOptions.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {isLoading ? (
        <div className="flex h-64 items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </div>
      ) : (
        <div className="space-y-10">
          <section className="space-y-4">
            <div
              className="flex items-center gap-2 cursor-pointer hover:opacity-80 transition-opacity"
              onClick={() => setIsUpcomingExpanded(!isUpcomingExpanded)}
            >
              {isUpcomingExpanded ? (
                <ChevronDown className="h-5 w-5 text-muted-foreground transition-transform" />
              ) : (
                <ChevronRight className="h-5 w-5 text-muted-foreground transition-transform" />
              )}
              <div className="h-2 w-2 rounded-full bg-primary" />
              <h2 className="text-xl font-bold tracking-tight select-none">À venir</h2>
              <Badge variant="muted" className="ml-auto dark:bg-muted/50">
                {upcoming.length}
              </Badge>
            </div>

            {isUpcomingExpanded && (
              upcoming.length === 0 ? (
                <Card className="border-dashed bg-transparent py-10">
                  <CardContent className="flex flex-col items-center justify-center text-center">
                    <div className="mb-4 rounded-full bg-muted p-4 dark:bg-muted/25">
                      <Calendar className="h-8 w-8 text-muted-foreground dark:opacity-45" />
                    </div>
                    <h3 className="font-semibold text-foreground/85">Aucun concert à venir</h3>
                  </CardContent>
                </Card>
              ) : (
                <div className="grid gap-4">{upcoming.map(renderCard)}</div>
              )
            )}
          </section>

          <section className="space-y-4">
            <div
              className="flex items-center gap-2 cursor-pointer hover:opacity-80 transition-opacity"
              onClick={() => setIsPastExpanded(!isPastExpanded)}
            >
              {isPastExpanded ? (
                <ChevronDown className="h-5 w-5 text-muted-foreground opacity-70 transition-transform" />
              ) : (
                <ChevronRight className="h-5 w-5 text-muted-foreground opacity-70 transition-transform" />
              )}
              <div className="h-2 w-2 rounded-full bg-muted-foreground/70" />
              <h2 className="text-xl font-bold tracking-tight text-muted-foreground select-none">Passés</h2>
              <Badge variant="muted" className="ml-auto dark:bg-muted/50 dark:text-muted-foreground/70">
                {past.length}
              </Badge>
            </div>

            {isPastExpanded && (
              past.length === 0 ? (
                <Card className="border-dashed bg-transparent py-10">
                  <CardContent className="flex flex-col items-center justify-center text-center">
                    <div className="mb-4 rounded-full bg-muted p-4 dark:bg-muted/25">
                      <MapPin className="h-8 w-8 text-muted-foreground dark:opacity-35" />
                    </div>
                    <p className="text-sm text-muted-foreground dark:text-muted-foreground/70">
                      Vos concerts passés apparaîtront ici.
                    </p>
                  </CardContent>
                </Card>
              ) : (
                <div className="grid gap-3 opacity-80 transition-opacity hover:opacity-100">
                  {past.map(renderCard)}
                </div>
              )
            )}
          </section>
        </div>
      )}

      <ConcertFormDialog
        open={isCreateOpen}
        onOpenChange={setIsCreateOpen}
        onSubmit={submitConcert}
        isSubmitting={isSaving}
        venues={venues}
        contacts={contacts}
      />
    </div>
  )
}
