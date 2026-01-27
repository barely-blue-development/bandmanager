import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Link2, Star, Trash2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/hooks/use-toast'
import { deleteContact, getContact, type Contact } from '@/lib/contacts'
import { listVenues, type Venue } from '@/lib/venues'
import {
  addVenueContact,
  listVenueContactsByContact,
  removeVenueContact,
  setPrimaryVenueContact,
  type VenueContact,
} from '@/lib/venue-contacts'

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

  const load = async () => {
    if (!id) return
    try {
      setIsLoading(true)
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
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const onTogglePrimary = async (venue: Venue, isPrimary: boolean) => {
    if (!contact) return
    try {
      await setPrimaryVenueContact(venue.id, contact.id, isPrimary)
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

        <Button variant="outline" onClick={() => void onDeleteContact()}>
          <Trash2 className="mr-2 h-4 w-4" />
          Supprimer
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle>{displayName(contact)}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm text-muted-foreground">
          {contact.role ? <p>{contact.role}</p> : null}
          {contact.email ? <p>{contact.email}</p> : null}
          {contact.phone ? <p>{contact.phone}</p> : null}
        </CardContent>
      </Card>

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
              {linkedVenues.map(({ link, venue }) => (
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
                    <div className="flex items-center gap-2">
                      <Star className={link.is_primary ? 'h-4 w-4 text-yellow-500' : 'h-4 w-4 text-muted-foreground'} />
                      <Switch
                        checked={link.is_primary}
                        onCheckedChange={(checked) => void onTogglePrimary(venue, checked)}
                        aria-label="Contact principal"
                      />
                    </div>

                    <Button variant="outline" size="icon" onClick={() => void onRemove(venue)} aria-label="Retirer">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="rounded-md border bg-muted/20 p-3">
            <p className="mb-2 text-sm font-medium">Associer un lieu</p>
            <Input
              value={associateSearch}
              onChange={(e) => setAssociateSearch(e.target.value)}
              placeholder="Rechercher…"
              data-testid="contact-associate-search"
            />
            <div className="mt-2 max-h-56 overflow-auto">
              {availableVenues.length === 0 ? (
                <p className="py-3 text-sm text-muted-foreground">Aucun lieu disponible.</p>
              ) : (
                <div className="space-y-2 py-2">
                  {availableVenues.map((v) => (
                    <Button
                      key={v.id}
                      variant="outline"
                      className="w-full justify-start"
                      onClick={() => void onAssociate(v)}
                      data-testid="contact-associate-add"
                    >
                      {v.name}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
