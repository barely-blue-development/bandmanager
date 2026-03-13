import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { toast } from '@/hooks/use-toast'
import { deleteContact, getContact, updateContact, type Contact } from '@/lib/contacts'
import { listVenues, type Venue } from '@/lib/venues'
import {
  addVenueContact,
  listVenueContactsByContact,
  removeVenueContact,
  type VenueContact,
} from '@/lib/venue-contacts'
import { ContactFormDialog, type ContactDraft } from './ContactFormDialog'
import { ArrowLeft, Link2, Notebook, Pencil, Plus, Search, Trash2 } from 'lucide-react'

function displayName(c: Contact) {
  const name = [c.first_name, c.last_name].filter(Boolean).join(' ')
  return name || c.email || 'Contact'
}

export function ContactDetailsPage() {
  const { id } = useParams()
  const navigate = useNavigate()

  const [contact, setContact] = useState<Contact | null>(null)
  const [venues, setVenues] = useState<Venue[]>([])
  const [links, setLinks] = useState<VenueContact[]>([])
  const [isLoading, setIsLoading] = useState(true)

  const [associateSearch, setAssociateSearch] = useState('')
  const [isAssociateOpen, setIsAssociateOpen] = useState(false)
  const [isEditOpen, setIsEditOpen] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)

  const load = async (silent = false) => {
    if (!id) return
    try {
      if (!silent) setIsLoading(true)
      const [c, v, l] = await Promise.all([getContact(id), listVenues(), listVenueContactsByContact(id)])
      setContact(c)
      setVenues(v)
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
        const [c, v, l] = await Promise.all([getContact(id), listVenues(), listVenueContactsByContact(id)])
        if (cancelled) return
        setContact(c)
        setVenues(v)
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
  }, [id])

  const venueById = useMemo(() => {
    const map = new Map<string, Venue>()
    for (const v of venues) map.set(v.id, v)
    return map
  }, [venues])

  const linkedVenues = useMemo(() => {
    return links
      .map((l) => ({ link: l, venue: venueById.get(l.venue_id) }))
      .filter((x): x is { link: VenueContact; venue: Venue } => Boolean(x.venue))
  }, [links, venueById])

  const availableVenues = useMemo(() => {
    const linkedIds = new Set(links.map((l) => l.venue_id))
    const needle = associateSearch.trim().toLowerCase()

    return venues
      .filter((v) => !linkedIds.has(v.id))
      .filter((v) => {
        if (!needle) return true
        const hay = `${v.name} ${v.city ?? ''}`.toLowerCase()
        return hay.includes(needle)
      })
  }, [associateSearch, links, venues])

  const onDeleteContact = async () => {
    if (!contact) return
    if (!window.confirm(`Supprimer le contact “${displayName(contact)}” ?`)) return
    try {
      await deleteContact(contact.id)
      toast({ title: 'Contact supprimé' })
      navigate('/contacts')
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const onAssociate = async (venue: Venue) => {
    if (!contact) return
    try {
      await addVenueContact({ venue_id: venue.id, contact_id: contact.id, is_primary: false })
      toast({ title: 'Lieu associé' })
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const onUpdateContact = async (draft: ContactDraft) => {
    if (!contact) return
    try {
      setIsSubmitting(true)
      const { venueIds, ...contactData } = draft
      const newVenueIds = venueIds ?? []

      await updateContact(contact.id, contactData)

      // Sync venues: remove old, add new
      const oldIds = links.map((l) => l.venue_id)
      const toRemove = oldIds.filter((id) => !newVenueIds.includes(id))
      const toAdd = newVenueIds.filter((id) => !oldIds.includes(id))

      await Promise.all(toRemove.map((vid) => removeVenueContact(vid, contact.id)))
      await Promise.all(toAdd.map((vid) => addVenueContact({ venue_id: vid, contact_id: contact.id, is_primary: false })))

      toast({ title: 'Contact mis à jour' })
      setIsEditOpen(false)
      await load(true)
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSubmitting(false)
    }
  }

  const onRemove = async (venue: Venue) => {
    if (!contact) return
    if (!window.confirm(`Retirer “${venue.name}” de ce contact ?`)) return
    try {
      await removeVenueContact(venue.id, contact.id)
      toast({ title: 'Association supprimée' })
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  if (isLoading) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground">Chargement…</CardContent>
      </Card>
    )
  }

  if (!contact) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground">Contact introuvable.</CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <Button variant="ghost" className="-ml-2" onClick={() => navigate('/contacts')}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Retour
        </Button>

        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => setIsEditOpen(true)}>
            <Pencil className="mr-2 h-4 w-4" />
            Modifier
          </Button>
          <Button variant="outline" onClick={() => void onDeleteContact()}>
            <Trash2 className="mr-2 h-4 w-4" />
            Supprimer
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle>{displayName(contact)}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm text-muted-foreground">
          {contact.role ? <p>{contact.role}</p> : null}
          {contact.email ? <p>{contact.email}</p> : null}
          {contact.phone ? <p>{contact.phone}</p> : null}
          {contact.instagram ? (
            <p className="flex items-center gap-1.5">
              <span className="font-medium text-foreground">Instagram:</span>
              <a
                href={`https://instagram.com/${contact.instagram.replace(/^@/, '')}`}
                target="_blank"
                rel="noreferrer"
                className="hover:underline"
              >
                {contact.instagram.startsWith('@') ? contact.instagram : `@${contact.instagram}`}
              </a>
            </p>
          ) : null}
        </CardContent>
      </Card>

      {contact.notes ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Notebook className="h-4 w-4 text-muted-foreground" />
              Notes
            </CardTitle>
          </CardHeader>
          <CardContent className="text-sm border-t pt-4 whitespace-pre-wrap">
            {contact.notes}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Link2 className="h-4 w-4" />
            Lieux associés
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {linkedVenues.length === 0 ? (
            <p className="text-sm text-muted-foreground">Aucun lieu associé.</p>
          ) : (
            <div className="space-y-2">
              {linkedVenues.map(({ venue }) => (
                <div key={venue.id} className="flex items-center justify-between gap-3 rounded-md border p-3">
                  <div className="min-w-0 flex-1">
                    <Link to={`/venues/${venue.id}`} className="truncate font-medium hover:underline">
                      {venue.name}
                    </Link>
                    <p className="truncate text-sm text-muted-foreground">
                      {[venue.city, venue.country].filter(Boolean).join(' · ') || '—'}
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <Button variant="outline" size="icon" onClick={() => void onRemove(venue)} aria-label="Retirer">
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
                <Button variant="outline" className="w-full justify-start text-muted-foreground" data-testid="contact-associate-trigger">
                  <Plus className="mr-2 h-4 w-4" />
                  Associer un lieu...
                </Button>
              </PopoverTrigger>
              <PopoverContent className="p-0 w-[400px]" align="start">
                <div className="flex items-center border-b px-3">
                  <Search className="mr-2 h-4 w-4 shrink-0 opacity-50" />
                  <input
                    className="flex h-11 w-full rounded-md bg-transparent py-3 text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
                    placeholder="Rechercher un lieu..."
                    value={associateSearch}
                    onChange={(e) => setAssociateSearch(e.target.value)}
                    data-testid="contact-associate-search"
                    autoFocus
                  />
                </div>
                <div className="max-h-[300px] overflow-y-auto overflow-x-hidden p-1">
                  {availableVenues.length === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">Aucun lieu trouvé.</p>
                  ) : (
                    availableVenues.map(v => (
                      <button
                        key={v.id}
                        type="button"
                        className="relative flex w-full cursor-default select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-accent hover:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
                        onClick={() => {
                          void onAssociate(v)
                          setIsAssociateOpen(false)
                          setAssociateSearch('')
                        }}
                        data-testid="contact-associate-add"
                      >
                        {v.name}
                        {[v.city, v.country].filter(Boolean).length > 0 ? (
                          <span className="ml-2 text-xs text-muted-foreground">({[v.city, v.country].filter(Boolean).join(', ')})</span>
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

      <ContactFormDialog
        open={isEditOpen}
        onOpenChange={setIsEditOpen}
        initial={contact}
        onSubmit={onUpdateContact}
        isSubmitting={isSubmitting}
        venues={venues}
        initialVenueIds={links.map(l => l.venue_id)}
      />
    </div>
  )
}
