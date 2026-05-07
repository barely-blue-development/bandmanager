import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus, MapPin } from 'lucide-react'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from '@/hooks/use-toast'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { geocodeAddress } from '@/lib/google-maps'
import { createVenue, listVenues, type Venue, type VenueType } from '@/lib/venues'
import { listContacts, type Contact } from '@/lib/contacts'
import { addVenueContact } from '@/lib/venue-contacts'
import { VenueFormDialog, type VenueDraft } from './VenueFormDialog'

const typeOptions: Array<{ value: 'all' | VenueType; label: string }> = [
  { value: 'all', label: 'Tous' },
  { value: 'salle', label: 'Salle' },
  { value: 'festival', label: 'Festival' },
  { value: 'bar', label: 'Bar' },
  { value: 'restaurant', label: 'Restaurant' },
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
  const [isSaving, setIsSaving] = useState(false)
  const [contacts, setContacts] = useState<Contact[]>([])

  const [page, setPage] = useState(1)
  const pageSize = 20

  const load = async (silent = false) => {
    try {
      if (!silent) setIsLoading(true)
      const [rows, allContacts] = await Promise.all([listVenues({ search: debouncedSearch, type: typeFilter }), listContacts()])
      setVenues(rows)
      setContacts(allContacts)
      setPage(1)
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    const loadEffect = async () => {
      try {
        if (!cancelled) setIsLoading(true)
        const [rows, allContacts] = await Promise.all([listVenues({ search: debouncedSearch, type: typeFilter }), listContacts()])
        if (cancelled) return
        setVenues(rows)
        setContacts(allContacts)
        setPage(1)
      } catch (e) {
        if (cancelled) return
        toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }
    void loadEffect()
    return () => {
      cancelled = true
    }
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

      const { contactIds, ...venueData } = draft
      const newContactIds = contactIds ?? []

      const created = await createVenue({
        ...venueData,
        lat: latLng ? latLng.lat : (draft.lat ?? null),
        lng: latLng ? latLng.lng : (draft.lng ?? null),
      })

      // Associate contacts
      await Promise.all(newContactIds.map((cid) => addVenueContact({ venue_id: created.id, contact_id: cid, is_primary: false })))

      toast({ title: 'Lieu créé' })
      setIsCreateOpen(false)

      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSaving(false)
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
        contacts={contacts}
      />


    </div>
  )
}
