import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Link2, Pencil, Plus, Search, Trash2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { toast } from '@/hooks/use-toast'
import { deleteVenue, getVenue, updateVenue, type Venue } from '@/lib/venues'
import { listContacts, type Contact } from '@/lib/contacts'
import {
  addVenueContact,
  listVenueContactsByVenue,
  removeVenueContact,
  type VenueContact,
} from '@/lib/venue-contacts'
import { geocodeAddress } from '@/lib/google-maps'
import { VenueFormDialog, type VenueDraft } from './VenueFormDialog'

export function VenueDetailsPage() {
  const { id } = useParams()
  const navigate = useNavigate()

  const [venue, setVenue] = useState<Venue | null>(null)
  const [contacts, setContacts] = useState<Contact[]>([])
  const [links, setLinks] = useState<VenueContact[]>([])
  const [isLoading, setIsLoading] = useState(true)

  const [associateSearch, setAssociateSearch] = useState('')
  const [isAssociateOpen, setIsAssociateOpen] = useState(false)

  const load = async (silent = false) => {
    if (!id) return
    try {
      if (!silent) setIsLoading(true)
      const [v, c, l] = await Promise.all([getVenue(id), listContacts(), listVenueContactsByVenue(id)])
      setVenue(v)
      setContacts(c)
      setLinks(l)
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    const loadEffect = async () => {
      if (!id) return
      try {
        if (!cancelled) setIsLoading(true)
        const [v, c, l] = await Promise.all([getVenue(id), listContacts(), listVenueContactsByVenue(id)])
        if (cancelled) return
        setVenue(v)
        setContacts(c)
        setLinks(l)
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
  }, [id])

  const contactById = useMemo(() => {
    const map = new Map<string, Contact>()
    for (const c of contacts) map.set(c.id, c)
    return map
  }, [contacts])

  const linkedContacts = useMemo(() => {
    return links
      .map((l) => ({ link: l, contact: contactById.get(l.contact_id) }))
      .filter((x): x is { link: VenueContact; contact: Contact } => Boolean(x.contact))
  }, [contactById, links])

  const availableContacts = useMemo(() => {
    const linkedIds = new Set(links.map((l) => l.contact_id))
    const needle = associateSearch.trim().toLowerCase()

    return contacts
      .filter((c) => !linkedIds.has(c.id))
      .filter((c) => {
        if (!needle) return true
        const hay = `${c.first_name ?? ''} ${c.last_name ?? ''} ${c.email ?? ''}`.toLowerCase()
        return hay.includes(needle)
      })
  }, [associateSearch, contacts, links])

  const onDeleteVenue = async () => {
    if (!venue) return
    if (!window.confirm(`Supprimer le lieu “${venue.name}” ?`)) return
    try {
      await deleteVenue(venue.id)
      toast({ title: 'Lieu supprimé' })
      navigate('/venues')
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const onAssociate = async (contact: Contact) => {
    if (!venue) return
    try {
      await addVenueContact({ venue_id: venue.id, contact_id: contact.id, is_primary: false })
      toast({ title: 'Contact associé' })
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const onRemove = async (contact: Contact) => {
    if (!venue) return
    if (!window.confirm(`Retirer “${contact.first_name ?? ''} ${contact.last_name ?? ''}” du lieu ?`)) return
    try {
      await removeVenueContact(venue.id, contact.id)
      toast({ title: 'Association supprimée' })
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  /* ---- Edit venue ---- */
  const [isEditOpen, setIsEditOpen] = useState(false)
  const [isEditSaving, setIsEditSaving] = useState(false)

  const currentContactIds = useMemo(() => links.map((l) => l.contact_id), [links])

  const submitEdit = async (draft: VenueDraft) => {
    if (!venue) return
    setIsEditSaving(true)
    try {
      // Geocode if address changed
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

      await updateVenue(venue.id, {
        ...venueData,
        lat: latLng ? latLng.lat : (draft.lat ?? null),
        lng: latLng ? latLng.lng : (draft.lng ?? null),
      })

      // Sync contacts: remove old, add new
      const previousIds = new Set(currentContactIds)
      const nextIds = new Set(newContactIds)

      const toRemove = currentContactIds.filter((cid) => !nextIds.has(cid))
      const toAdd = newContactIds.filter((cid) => !previousIds.has(cid))

      await Promise.all([
        ...toRemove.map((cid) => removeVenueContact(venue.id, cid)),
        ...toAdd.map((cid) => addVenueContact({ venue_id: venue.id, contact_id: cid, is_primary: false })),
      ])

      toast({ title: 'Lieu modifié' })
      setIsEditOpen(false)
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsEditSaving(false)
    }
  }



  if (isLoading) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground">Chargement…</CardContent>
      </Card>
    )
  }

  if (!venue) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground">Lieu introuvable.</CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <Button variant="ghost" className="-ml-2" onClick={() => navigate('/venues')}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Retour
        </Button>

        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => setIsEditOpen(true)} data-testid="venue-edit">
            <Pencil className="mr-2 h-4 w-4" />
            Modifier
          </Button>
          <Button variant="outline" onClick={() => void onDeleteVenue()}>
            <Trash2 className="mr-2 h-4 w-4" />
            Supprimer
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle>{venue.name}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          <p className="text-muted-foreground">
            {[venue.address, venue.postal_code, venue.city, venue.country].filter(Boolean).join(', ') || '—'}
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Link2 className="h-4 w-4" />
            Contacts associés
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {linkedContacts.length === 0 ? (
            <p className="text-sm text-muted-foreground">Aucun contact associé.</p>
          ) : (
            <div className="space-y-2">
              {linkedContacts.map(({ contact }) => (
                <div key={contact.id} className="flex items-center justify-between gap-3 rounded-md border p-3">
                  <div className="min-w-0 flex-1">
                    <Link to={`/contacts/${contact.id}`} className="truncate font-medium hover:underline">
                      {[contact.first_name, contact.last_name].filter(Boolean).join(' ') || contact.email || 'Contact'}
                    </Link>
                    <p className="truncate text-sm text-muted-foreground">{contact.role || contact.email || '—'}</p>
                  </div>

                  <div className="flex items-center gap-3">
                    <Button variant="outline" size="icon" onClick={() => void onRemove(contact)} aria-label="Retirer">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="pt-2">
            <Popover open={isAssociateOpen} onOpenChange={setIsAssociateOpen}>
              <PopoverTrigger asChild>
                <Button variant="outline" className="w-full justify-start text-muted-foreground" data-testid="venue-associate-trigger">
                  <Plus className="mr-2 h-4 w-4" />
                  Associer un contact...
                </Button>
              </PopoverTrigger>
              <PopoverContent className="p-0 w-[400px]" align="start">
                <div className="flex items-center border-b px-3">
                  <Search className="mr-2 h-4 w-4 shrink-0 opacity-50" />
                  <input
                    className="flex h-11 w-full rounded-md bg-transparent py-3 text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
                    placeholder="Rechercher un contact..."
                    value={associateSearch}
                    onChange={(e) => setAssociateSearch(e.target.value)}
                    data-testid="venue-associate-search"
                    autoFocus
                  />
                </div>
                <div className="max-h-[300px] overflow-y-auto overflow-x-hidden p-1">
                  {availableContacts.length === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">Aucun contact trouvé.</p>
                  ) : (
                    availableContacts.map(c => (
                      <button
                        key={c.id}
                        type="button"
                        className="relative flex w-full cursor-default select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-accent hover:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
                        onClick={() => {
                          void onAssociate(c)
                          setIsAssociateOpen(false)
                          setAssociateSearch('')
                        }}
                        data-testid="venue-associate-add"
                      >
                        {[c.first_name, c.last_name].filter(Boolean).join(' ') || c.email || 'Contact'}
                        {c.role || c.email ? (
                          <span className="ml-2 text-xs text-muted-foreground">({c.role || c.email})</span>
                        ) : null}
                      </button>
                    ))
                  )}
                </div>
              </PopoverContent>
            </Popover>
          </div>
        </CardContent>
      </Card>

      <VenueFormDialog
        open={isEditOpen}
        onOpenChange={setIsEditOpen}
        initial={venue}
        onSubmit={submitEdit}
        isSubmitting={isEditSaving}
        contacts={contacts}
        initialContactIds={currentContactIds}
      />
    </div>
  )
}
