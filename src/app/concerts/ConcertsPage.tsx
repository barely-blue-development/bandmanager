import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { format, parseISO } from 'date-fns'
import { fr } from 'date-fns/locale'
import { Calendar, MapPin, Pencil, Plus, Trash2 } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { listContacts, type Contact } from '@/lib/contacts'
import { listConcertPreparations, type ConcertPreparationStatus } from '@/lib/concert-preparation'
import {
  createConcert,
  deleteConcert,
  listConcerts,
  updateConcert,
  type Concert,
  type ConcertStatus,
} from '@/lib/concerts'
import { listVenues, type Venue } from '@/lib/venues'
import { ConcertFormDialog, type ConcertDraft } from './ConcertFormDialog'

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

function statusVariant(status: ConcertStatus): 'default' | 'secondary' | 'destructive' {
  switch (status) {
    case 'accepted':
      return 'default'
    case 'refused':
    case 'cancelled':
      return 'destructive'
    default:
      return 'secondary'
  }
}

function formatDateTime(iso: string) {
  try {
    return format(parseISO(iso), "EEE d MMM yyyy '·' HH:mm", { locale: fr })
  } catch {
    return iso
  }
}

const preparationLabels: Record<ConcertPreparationStatus, string> = {
  not_started: 'Préparation non démarrée',
  in_progress: 'Préparation en cours',
  completed: 'Préparation complète',
  overdue: 'Préparation en retard',
}

function preparationBadge(status: ConcertPreparationStatus) {
  switch (status) {
    case 'completed':
      return { variant: 'default' as const, className: 'bg-emerald-600 text-white' }
    case 'overdue':
      return { variant: 'destructive' as const, className: '' }
    case 'in_progress':
      return { variant: 'default' as const, className: 'bg-amber-500 text-white' }
    default:
      return { variant: 'secondary' as const, className: '' }
  }
}

export function ConcertsPage() {
  const [concerts, setConcerts] = useState<Concert[]>([])
  const [venues, setVenues] = useState<Venue[]>([])
  const [contacts, setContacts] = useState<Contact[]>([])
  const [preparationByConcertId, setPreparationByConcertId] = useState<Map<string, ConcertPreparationStatus>>(
    new Map()
  )
  const [isLoading, setIsLoading] = useState(true)

  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 250)
  const [statusFilter, setStatusFilter] = useState<'all' | ConcertStatus>('all')

  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [editing, setEditing] = useState<Concert | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const load = async () => {
    try {
      setIsLoading(true)
      const [c, v, ct] = await Promise.all([listConcerts(), listVenues(), listContacts()])
      setConcerts(c)
      setVenues(v)
      setContacts(ct)

      const prepRows = await listConcertPreparations(c.map((row) => row.id))
      setPreparationByConcertId(
        new Map(prepRows.map((row) => [row.concert_id, row.status as ConcertPreparationStatus]))
      )
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    void load()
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
    () => filtered.filter((c) => {
      try {
        return parseISO(c.date_start) >= now
      } catch {
        return true
      }
    }),
    [filtered, now]
  )

  const past = useMemo(
    () => filtered.filter((c) => {
      try {
        return parseISO(c.date_start) < now
      } catch {
        return false
      }
    }),
    [filtered, now]
  )

  const submitConcert = async (draft: ConcertDraft) => {
    setIsSaving(true)
    try {
      if (editing) {
        await updateConcert(editing.id, draft)
        toast({ title: 'Concert mis à jour' })
        setEditing(null)
      } else {
        await createConcert(draft)
        toast({ title: 'Concert créé' })
        setIsCreateOpen(false)
      }

      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSaving(false)
    }
  }

  const onDelete = async (concert: Concert) => {
    if (!window.confirm('Supprimer ce concert ?')) return
    try {
      await deleteConcert(concert.id)
      toast({ title: 'Concert supprimé' })
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const renderCard = (concert: Concert) => {
    const venue = concert.venue_id ? venueById.get(concert.venue_id) : null
    const preparationStatus = preparationByConcertId.get(concert.id) ?? 'not_started'
    const preparationBadgeMeta = preparationBadge(preparationStatus)
    return (
      <Card key={concert.id} data-testid="concert-card">
        <CardContent className="flex items-start justify-between gap-3 p-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <Link to={`/concerts/${concert.id}`} className="truncate font-semibold hover:underline">
                {venue?.name ?? 'Lieu à définir'}
              </Link>
              <Badge variant={statusVariant(concert.status as ConcertStatus)}>{statusLabel(concert.status as ConcertStatus)}</Badge>
              <Badge
                variant={preparationBadgeMeta.variant}
                className={preparationBadgeMeta.className}
                data-testid="concert-preparation-badge"
              >
                {preparationLabels[preparationStatus]}
              </Badge>
            </div>
            <p className="truncate text-sm text-muted-foreground">
              {formatDateTime(concert.date_start)}
              {venue?.city ? ` · ${venue.city}` : ''}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Button variant="outline" size="icon" onClick={() => setEditing(concert)} aria-label="Modifier">
              <Pencil className="h-4 w-4" />
            </Button>
            <Button variant="outline" size="icon" onClick={() => void onDelete(concert)} aria-label="Supprimer">
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Concerts</h1>
          <p className="text-muted-foreground">À venir et passés, avec préparation et suivi.</p>
        </div>
        <Button onClick={() => setIsCreateOpen(true)} data-testid="concert-add">
          <Plus className="mr-2 h-4 w-4" />
          Ajouter
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher par lieu / ville / statut…"
            data-testid="concert-search"
          />
        </div>
        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as 'all' | ConcertStatus)}>
          <SelectTrigger data-testid="concert-status-filter">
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

      {isLoading ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">Chargement…</CardContent>
        </Card>
      ) : (
        <div className="space-y-6">
          <div className="space-y-3">
            <h2 className="text-lg font-semibold text-muted-foreground">À venir</h2>
            {upcoming.length === 0 ? (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Calendar className="h-4 w-4" />
                    Aucun concert à venir
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground">Ajoutez votre prochain concert pour commencer.</p>
                </CardContent>
              </Card>
            ) : (
              <div className="grid gap-3">{upcoming.map(renderCard)}</div>
            )}
          </div>

          <div className="space-y-3">
            <h2 className="text-lg font-semibold text-muted-foreground">Passés</h2>
            {past.length === 0 ? (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <MapPin className="h-4 w-4" />
                    Aucun concert passé
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground">Vos concerts passés apparaîtront ici.</p>
                </CardContent>
              </Card>
            ) : (
              <div className="grid gap-3">{past.map(renderCard)}</div>
            )}
          </div>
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

      <ConcertFormDialog
        open={!!editing}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
        initial={editing ?? undefined}
        onSubmit={submitConcert}
        isSubmitting={isSaving}
        venues={venues}
        contacts={contacts}
      />
    </div>
  )
}
