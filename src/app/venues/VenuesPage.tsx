import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus, MapPin, Pencil, Trash2 } from 'lucide-react'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { geocodeAddress } from '@/lib/google-maps'
import { createVenue, deleteVenue, listVenues, updateVenue, type Venue, type VenueType } from '@/lib/venues'
import { VenueFormDialog, type VenueDraft } from './VenueFormDialog'

const typeOptions: Array<{ value: 'all' | VenueType; label: string }> = [
  { value: 'all', label: 'Tous' },
  { value: 'salle', label: 'Salle' },
  { value: 'festival', label: 'Festival' },
  { value: 'bar', label: 'Bar' },
  { value: 'autre', label: 'Autre' },
]

function typeLabel(type: VenueType) {
  return typeOptions.find((t) => t.value === type)?.label ?? type
}

export function VenuesPage() {
  const [venues, setVenues] = useState<Venue[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 250)
  const [typeFilter, setTypeFilter] = useState<'all' | VenueType>('all')

  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [editing, setEditing] = useState<Venue | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const [page, setPage] = useState(1)
  const pageSize = 20

  const load = async () => {
    try {
      setIsLoading(true)
      const rows = await listVenues({ search: debouncedSearch, type: typeFilter })
      setVenues(rows)
      setPage(1)
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch, typeFilter])

  const paginated = useMemo(() => {
    const start = (page - 1) * pageSize
    return venues.slice(start, start + pageSize)
  }, [page, venues])

  const totalPages = Math.max(1, Math.ceil(venues.length / pageSize))

  const submitVenue = async (draft: VenueDraft) => {
    setIsSaving(true)
    try {
      const shouldGeocode = Boolean(
        (draft.address && draft.address.trim()) || (draft.city && draft.city.trim()) || (draft.country && draft.country.trim())
      )

      let latLng: { lat: number; lng: number } | null = null
      if (shouldGeocode) {
        const parts = [draft.address, draft.postal_code, draft.city, draft.country]
          .map((p) => (p ?? '').toString().trim())
          .filter(Boolean)
        const fullAddress = parts.join(', ')
        if (fullAddress) {
          latLng = await geocodeAddress(fullAddress)
        }
      }

      if (editing) {
        await updateVenue(editing.id, {
          ...draft,
          lat: latLng ? latLng.lat : (draft.lat ?? null),
          lng: latLng ? latLng.lng : (draft.lng ?? null),
        })
        toast({ title: 'Lieu mis à jour' })
        setEditing(null)
      } else {
        await createVenue({
          ...draft,
          lat: latLng ? latLng.lat : (draft.lat ?? null),
          lng: latLng ? latLng.lng : (draft.lng ?? null),
        })
        toast({ title: 'Lieu créé' })
        setIsCreateOpen(false)
      }

      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSaving(false)
    }
  }

  const onDelete = async (venue: Venue) => {
    if (!window.confirm(`Supprimer le lieu “${venue.name}” ?`)) return
    try {
      await deleteVenue(venue.id)
      toast({ title: 'Lieu supprimé' })
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Lieux</h1>
          <p className="text-muted-foreground">Salles, festivals, bars…</p>
        </div>
        <Button onClick={() => setIsCreateOpen(true)} data-testid="venue-add">
          <Plus className="mr-2 h-4 w-4" />
          Ajouter
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="sm:col-span-2">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher par nom ou ville…"
            data-testid="venue-search"
          />
        </div>
        <Select value={typeFilter} onValueChange={(v) => setTypeFilter(v as 'all' | VenueType)}>
          <SelectTrigger data-testid="venue-filter">
            <SelectValue placeholder="Filtrer" />
          </SelectTrigger>
          <SelectContent>
            {typeOptions.map((t) => (
              <SelectItem key={t.value} value={t.value}>
                {t.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">Chargement…</CardContent>
        </Card>
      ) : venues.length === 0 ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <MapPin className="h-4 w-4" />
              Aucun lieu
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              Ajoutez des salles, festivals et autres lieux pour organiser vos concerts.
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3">
          {paginated.map((venue) => (
            <Card key={venue.id} data-testid="venue-card">
              <CardContent className="flex items-start justify-between gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <Link to={`/venues/${venue.id}`} className="truncate font-semibold hover:underline">
                      {venue.name}
                    </Link>
                    <Badge variant="secondary">{typeLabel(venue.type as VenueType)}</Badge>
                  </div>
                  <p className="truncate text-sm text-muted-foreground">
                    {[venue.city, venue.country].filter(Boolean).join(' · ') || '—'}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={() => setEditing(venue)}
                    aria-label="Modifier"
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="outline"
                    size="icon"
                    onClick={() => void onDelete(venue)}
                    aria-label="Supprimer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}

          {venues.length > pageSize ? (
            <div className="flex items-center justify-between pt-2">
              <Button variant="outline" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>
                Précédent
              </Button>
              <span className="text-sm text-muted-foreground">
                Page {page} / {totalPages}
              </span>
              <Button
                variant="outline"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
              >
                Suivant
              </Button>
            </div>
          ) : null}
        </div>
      )}

      <VenueFormDialog
        open={isCreateOpen}
        onOpenChange={(open) => setIsCreateOpen(open)}
        onSubmit={submitVenue}
        isSubmitting={isSaving}
      />

      <VenueFormDialog
        open={!!editing}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
        initial={editing ?? undefined}
        onSubmit={submitVenue}
        isSubmitting={isSaving}
      />
    </div>
  )
}
