import { useEffect, useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { venueSchema, type VenueFormValues } from '@/lib/validators'
import type { Venue, VenueType } from '@/lib/venues'
import type { Contact } from '@/lib/contacts'
import { PlaceAutocomplete } from '@/components/ui/place-autocomplete'
import { Plus, Search, X } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

export type VenueDraft = VenueFormValues & { lat?: number | null; lng?: number | null; contactIds?: string[] }

const venueTypes: Array<{ value: VenueType; label: string }> = [
  { value: 'salle', label: 'Salle' },
  { value: 'festival', label: 'Festival' },
  { value: 'bar', label: 'Bar' },
  { value: 'restaurant', label: 'Restaurant' },
  { value: 'autre', label: 'Autre' },
]

const EMPTY_CONTACTS: Contact[] = []
const EMPTY_STRINGS: string[] = []

export function VenueFormDialog({
  open,
  onOpenChange,
  initial,
  onSubmit,
  isSubmitting,
  contacts = EMPTY_CONTACTS,
  initialContactIds = EMPTY_STRINGS,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initial?: Partial<Venue>
  onSubmit: (values: VenueDraft) => Promise<void>
  isSubmitting?: boolean
  contacts?: Contact[]
  initialContactIds?: string[]
}) {
  const [values, setValues] = useState<VenueDraft>(() => ({
    name: initial?.name ?? '',
    type: (initial?.type as VenueType) ?? 'salle',
    address: initial?.address ?? '',
    city: initial?.city ?? '',
    country: initial?.country ?? '',
    postal_code: initial?.postal_code ?? '',
    capacity: initial?.capacity ?? null,
    website: initial?.website ?? '',
    phone: initial?.phone ?? '',
    email: initial?.email ?? '',
    instagram: initial?.instagram ?? '',
    notes: initial?.notes ?? '',
    lat: initial?.lat ?? null,
    lng: initial?.lng ?? null,
  }))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>(initialContactIds)
  const [contactSearch, setContactSearch] = useState('')
  const [isContactPopoverOpen, setIsContactPopoverOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    setValues({
      name: initial?.name ?? '',
      type: (initial?.type as VenueType) ?? 'salle',
      address: initial?.address ?? '',
      city: initial?.city ?? '',
      country: initial?.country ?? '',
      postal_code: initial?.postal_code ?? '',
      capacity: initial?.capacity ?? null,
      website: initial?.website ?? '',
      phone: initial?.phone ?? '',
      email: initial?.email ?? '',
      instagram: initial?.instagram ?? '',
      notes: initial?.notes ?? '',
      lat: initial?.lat ?? null,
      lng: initial?.lng ?? null,
    })
    setErrors({})
    setSelectedContactIds(initialContactIds)
    setContactSearch('')
    setIsContactPopoverOpen(false)
  }, [open, initial, initialContactIds])

  const title = initial?.id ? 'Modifier le lieu' : 'Ajouter un lieu'




  const validate = () => {
    const parsed = venueSchema.safeParse(values)
    if (parsed.success) {
      setErrors({})
      return true
    }

    const next: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      const key = issue.path.join('.')
      if (!next[key]) next[key] = issue.message
    }
    setErrors(next)
    return false
  }

  const sortedContacts = useMemo(
    () => contacts.slice().sort((a, b) => (a.last_name ?? '').localeCompare(b.last_name ?? '')),
    [contacts]
  )

  const filteredAvailableContacts = useMemo(() => {
    const selectedSet = new Set(selectedContactIds)
    const needle = contactSearch.trim().toLowerCase()
    return sortedContacts
      .filter((c) => !selectedSet.has(c.id))
      .filter((c) => {
        if (!needle) return true
        const hay = `${c.first_name ?? ''} ${c.last_name ?? ''} ${c.email ?? ''} ${c.role ?? ''}`.toLowerCase()
        return hay.includes(needle)
      })
  }, [sortedContacts, selectedContactIds, contactSearch])

  const selectedContacts = useMemo(
    () => selectedContactIds.map((id) => contacts.find((c) => c.id === id)).filter(Boolean) as Contact[],
    [contacts, selectedContactIds]
  )

  const submit = async () => {
    if (!validate()) return
    await onSubmit({ ...values, contactIds: selectedContactIds })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Remplissez les informations ci-dessous.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-4">
          <div className="grid gap-2">
            <Label htmlFor="venue-name">Nom *</Label>
            <PlaceAutocomplete
              id="venue-name"
              data-testid="venue-name"
              value={values.name}
              onChange={(e) => setValues((v) => ({ ...v, name: e.target.value }))}
              onPlaceSelect={(place) => {
                let street_number = ''
                let route = ''
                let city = ''
                let postal_code = ''
                let country = ''

                if (place.address_components) {
                  for (const component of place.address_components) {
                    const types = component.types
                    if (types.includes('street_number')) {
                      street_number = component.long_name
                    }
                    if (types.includes('route')) {
                      route = component.long_name
                    }
                    if (types.includes('locality')) {
                      city = component.long_name
                    }
                    if (types.includes('postal_code')) {
                      postal_code = component.long_name
                    }
                    if (types.includes('country')) {
                      country = component.long_name
                    }
                  }
                }

                const address = street_number && route ? `${street_number} ${route}` : route || ''

                setValues((prev) => ({
                  ...prev,
                  name: place.name || prev.name,
                  address,
                  city: city || prev.city,
                  postal_code: postal_code || prev.postal_code,
                  country: country || prev.country,
                  website: place.website || prev.website,
                  phone: place.formatted_phone_number || prev.phone,
                  lat: place.geometry?.location?.lat() ?? null,
                  lng: place.geometry?.location?.lng() ?? null,
                }))
              }}
              placeholder="Ex: Le Molodoï"
            />
            {errors.name ? <p className="text-sm text-destructive">{errors.name}</p> : null}
          </div>

          <div className="grid gap-2">
            <Label>Type *</Label>
            <Select
              value={values.type}
              onValueChange={(value) => setValues((v) => ({ ...v, type: value as VenueType }))}
            >
              <SelectTrigger data-testid="venue-type">
                <SelectValue placeholder="Choisir un type" />
              </SelectTrigger>
              <SelectContent>
                {venueTypes.map((t) => (
                  <SelectItem key={t.value} value={t.value}>
                    {t.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.type ? <p className="text-sm text-destructive">{errors.type}</p> : null}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="venue-city">Ville</Label>
              <Input
                id="venue-city"
                data-testid="venue-city"
                value={values.city ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, city: e.target.value }))}
                placeholder="Paris"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="venue-capacity">Capacité</Label>
              <Input
                id="venue-capacity"
                type="number"
                inputMode="numeric"
                value={values.capacity ?? ''}
                onChange={(e) =>
                  setValues((v) => ({
                    ...v,
                    capacity: e.target.value === '' ? null : Number(e.target.value),
                  }))
                }
                placeholder="200"
              />
            </div>
          </div>

          {/* ----- Contact association ----- */}
          {contacts.length > 0 && (
            <div className="grid gap-2">
              <Label>Contacts associés</Label>

              {/* Selected chips */}
              {selectedContacts.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {selectedContacts.map((c) => {
                    const label = [c.first_name, c.last_name].filter(Boolean).join(' ') || c.email || 'Contact'
                    return (
                      <span
                        key={c.id}
                        className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
                      >
                        {label}
                        <button
                          type="button"
                          className="ml-0.5 rounded-full p-0.5 hover:bg-primary/20 transition-colors"
                          onClick={() => setSelectedContactIds((ids) => ids.filter((id) => id !== c.id))}
                          aria-label={`Retirer ${label}`}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    )
                  })}
                </div>
              )}

              {/* Search & add via Popover */}
              <Popover open={isContactPopoverOpen} onOpenChange={setIsContactPopoverOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" className="w-full justify-start text-muted-foreground" data-testid="venue-contact-trigger">
                    <Plus className="mr-2 h-4 w-4" />
                    Associer un contact...
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="p-0 w-full sm:w-[400px]" align="start">
                  <div className="flex items-center border-b px-3">
                    <Search className="mr-2 h-4 w-4 shrink-0 opacity-50" />
                    <input
                      className="flex h-11 w-full rounded-md bg-transparent py-3 text-sm outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
                      placeholder="Rechercher un contact..."
                      value={contactSearch}
                      onChange={(e) => setContactSearch(e.target.value)}
                      data-testid="venue-contact-search"
                      autoFocus
                    />
                  </div>
                  <div className="max-h-[300px] overflow-y-auto overflow-x-hidden p-1">
                    {filteredAvailableContacts.length === 0 ? (
                      <p className="py-6 text-center text-sm text-muted-foreground">Aucun contact trouvé.</p>
                    ) : (
                      filteredAvailableContacts.map((c) => {
                        const label = [c.first_name, c.last_name].filter(Boolean).join(' ') || c.email || 'Contact'
                        const sub = c.role || c.email || ''
                        return (
                          <button
                            key={c.id}
                            type="button"
                            className="relative flex w-full cursor-default select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-accent hover:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
                            onClick={() => {
                              setSelectedContactIds((ids) => [...ids, c.id])
                              setContactSearch('')
                              setIsContactPopoverOpen(false)
                            }}
                            data-testid="venue-contact-option"
                          >
                            {label}
                            {sub && <span className="ml-2 text-xs text-muted-foreground">({sub})</span>}
                          </button>
                        )
                      })
                    )}
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          )}

          <div className="grid gap-2">
            <Label htmlFor="venue-notes">Notes</Label>
            <Textarea
              id="venue-notes"
              value={values.notes ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, notes: e.target.value }))}
              placeholder="Infos utiles, contacts, horaires, etc."
            />
          </div>

        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            Annuler
          </Button>
          <Button onClick={submit} disabled={isSubmitting} data-testid="venue-submit">
            {isSubmitting ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
