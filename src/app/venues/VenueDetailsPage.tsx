import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Link2, Star, Trash2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { toast } from '@/hooks/use-toast'
import { deleteVenue, getVenue, type Venue } from '@/lib/venues'
import { listContacts, type Contact } from '@/lib/contacts'
import {
  addVenueContact,
  listVenueContactsByVenue,
  removeVenueContact,
  setPrimaryVenueContact,
  type VenueContact,
} from '@/lib/venue-contacts'

export function VenueDetailsPage() {
  const { id } = useParams()
  const navigate = useNavigate()

  const [venue, setVenue] = useState<Venue | null>(null)
  const [contacts, setContacts] = useState<Contact[]>([])
  const [links, setLinks] = useState<VenueContact[]>([])
  const [isLoading, setIsLoading] = useState(true)

  const [associateSearch, setAssociateSearch] = useState('')

  const load = async () => {
    if (!id) return
    try {
      setIsLoading(true)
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
    void load()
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

  const onTogglePrimary = async (contact: Contact, isPrimary: boolean) => {
    if (!venue) return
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

        <Button variant="outline" onClick={() => void onDeleteVenue()}>
          <Trash2 className="mr-2 h-4 w-4" />
          Supprimer
        </Button>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle>{venue.name}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          <p className="text-muted-foreground">
            {[venue.address, venue.postal_code, venue.city, venue.country].filter(Boolean).join(', ') || '—'}
          </p>
          <p className="text-muted-foreground">Coordonnées: {venue.lat ?? '—'} / {venue.lng ?? '—'}</p>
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
              {linkedContacts.map(({ link, contact }) => (
                <div key={contact.id} className="flex items-center justify-between gap-3 rounded-md border p-3">
                  <div className="min-w-0 flex-1">
                    <Link to={`/contacts/${contact.id}`} className="truncate font-medium hover:underline">
                      {[contact.first_name, contact.last_name].filter(Boolean).join(' ') || contact.email || 'Contact'}
                    </Link>
                    <p className="truncate text-sm text-muted-foreground">{contact.role || contact.email || '—'}</p>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="flex items-center gap-2">
                      <Star className={link.is_primary ? 'h-4 w-4 text-yellow-500' : 'h-4 w-4 text-muted-foreground'} />
                      <Switch
                        checked={link.is_primary}
                        onCheckedChange={(checked) => void onTogglePrimary(contact, checked)}
                        aria-label="Contact principal"
                      />
                    </div>

                    <Button variant="outline" size="icon" onClick={() => void onRemove(contact)} aria-label="Retirer">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="rounded-md border bg-muted/20 p-3">
            <p className="mb-2 text-sm font-medium">Associer un contact</p>
            <Input
              value={associateSearch}
              onChange={(e) => setAssociateSearch(e.target.value)}
              placeholder="Rechercher…"
              data-testid="venue-associate-search"
            />
            <div className="mt-2 max-h-56 overflow-auto">
              {availableContacts.length === 0 ? (
                <p className="py-3 text-sm text-muted-foreground">Aucun contact disponible.</p>
              ) : (
                <div className="space-y-2 py-2">
                  {availableContacts.map((c) => (
                    <Button
                      key={c.id}
                      variant="outline"
                      className="w-full justify-start"
                      onClick={() => void onAssociate(c)}
                      data-testid="venue-associate-add"
                    >
                      {[c.first_name, c.last_name].filter(Boolean).join(' ') || c.email || 'Contact'}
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
