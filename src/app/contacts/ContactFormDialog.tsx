import { useCallback, useEffect, useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { contactSchema, type ContactFormValues } from '@/lib/validators'
import type { Contact } from '@/lib/contacts'
import { listContactRoles, type ContactRole } from '@/lib/contact-roles'
import type { Venue } from '@/lib/venues'
import { X } from 'lucide-react'

export type ContactDraft = ContactFormValues & { venueIds?: string[] }

const EMPTY_IDS: string[] = []
const EMPTY_VENUES: Venue[] = []

export function ContactFormDialog({
  open,
  onOpenChange,
  initial,
  onSubmit,
  isSubmitting,
  venues = EMPTY_VENUES,
  initialVenueIds = EMPTY_IDS,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initial?: Partial<Contact>
  onSubmit: (values: ContactDraft) => Promise<void>
  isSubmitting?: boolean
  venues?: Venue[]
  initialVenueIds?: string[]
}) {
  const [values, setValues] = useState<ContactFormValues>(() => ({
    first_name: initial?.first_name ?? '',
    last_name: initial?.last_name ?? '',
    role: initial?.role ?? '',
    email: initial?.email ?? '',
    phone: initial?.phone ?? '',
    instagram: initial?.instagram ?? '',
    notes: initial?.notes ?? '',
  }))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [selectedVenueIds, setSelectedVenueIds] = useState<string[]>(initialVenueIds)
  const [venueSearch, setVenueSearch] = useState('')
  const [contactRoles, setContactRoles] = useState<ContactRole[]>([])

  const loadRoles = useCallback(async () => {
    try {
      const roles = await listContactRoles()
      setContactRoles(roles)
    } catch {
      // silently ignore – roles will just be empty
    }
  }, [])

  useEffect(() => {
    if (open) void loadRoles()
  }, [open, loadRoles])

  useEffect(() => {
    if (!open) return
    setValues({
      first_name: initial?.first_name ?? '',
      last_name: initial?.last_name ?? '',
      role: initial?.role ?? '',
      email: initial?.email ?? '',
      phone: initial?.phone ?? '',
      instagram: initial?.instagram ?? '',
      notes: initial?.notes ?? '',
    })
    setErrors({})
    setSelectedVenueIds(initialVenueIds)
    setVenueSearch('')
  }, [open, initial, initialVenueIds])

  const title = initial?.id ? 'Modifier le contact' : 'Ajouter un contact'

  const validate = () => {
    const parsed = contactSchema.safeParse(values)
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

  const sortedVenues = useMemo(
    () => venues.slice().sort((a, b) => a.name.localeCompare(b.name)),
    [venues]
  )

  const filteredAvailableVenues = useMemo(() => {
    const selectedSet = new Set(selectedVenueIds)
    const needle = venueSearch.trim().toLowerCase()
    return sortedVenues
      .filter((v) => !selectedSet.has(v.id))
      .filter((v) => {
        if (!needle) return true
        const hay = `${v.name} ${v.city ?? ''}`.toLowerCase()
        return hay.includes(needle)
      })
  }, [sortedVenues, selectedVenueIds, venueSearch])

  const selectedVenues = useMemo(
    () => selectedVenueIds.map((id) => venues.find((v) => v.id === id)).filter(Boolean) as Venue[],
    [venues, selectedVenueIds]
  )

  const submit = async () => {
    if (!validate()) return
    await onSubmit({ ...values, venueIds: selectedVenueIds })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Remplissez les informations du contact ci-dessous.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="contact-first">Prénom</Label>
              <Input
                id="contact-first"
                value={values.first_name ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, first_name: e.target.value }))}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="contact-last">Nom *</Label>
              <Input
                id="contact-last"
                data-testid="contact-last"
                value={values.last_name ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, last_name: e.target.value }))}
              />
              {errors.last_name ? <p className="text-sm text-destructive">{errors.last_name}</p> : null}
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="contact-role">Rôle</Label>
            <Select
              value={values.role || '__none__'}
              onValueChange={(val) =>
                setValues((v) => ({ ...v, role: val === '__none__' ? '' : val }))
              }
            >
              <SelectTrigger id="contact-role">
                <SelectValue placeholder="Sélectionner un rôle" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">— Aucun —</SelectItem>
                {contactRoles.map((role) => (
                  <SelectItem key={role.id} value={role.label}>
                    {role.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="contact-email">Email</Label>
              <Input
                id="contact-email"
                value={values.email ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, email: e.target.value }))}
              />
              {errors.email ? <p className="text-sm text-destructive">{errors.email}</p> : null}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="contact-phone">Téléphone</Label>
              <Input
                id="contact-phone"
                value={values.phone ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, phone: e.target.value }))}
              />
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="contact-instagram">Instagram</Label>
            <Input
              id="contact-instagram"
              value={values.instagram ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, instagram: e.target.value }))}
              placeholder="@..."
            />
          </div>

          {/* ----- Venue association ----- */}
          <div className="grid gap-2">
            <Label>Lieux associés</Label>

            {/* Selected chips */}
            {selectedVenues.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {selectedVenues.map((v) => (
                  <span
                    key={v.id}
                    className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary"
                  >
                    {v.name}
                    <button
                      type="button"
                      className="ml-0.5 rounded-full p-0.5 hover:bg-primary/20 transition-colors"
                      onClick={() => setSelectedVenueIds((ids) => ids.filter((id) => id !== v.id))}
                      aria-label={`Retirer ${v.name}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {venues.length === 0 ? (
              <p className="text-sm text-muted-foreground">Aucun lieu créé. Ajoutez d'abord un lieu dans la section Lieux.</p>
            ) : (
              <>
                {/* Search & add */}
                <Input
                  value={venueSearch}
                  onChange={(e) => setVenueSearch(e.target.value)}
                  placeholder="Rechercher un lieu…"
                  data-testid="contact-venue-search"
                />

                {venueSearch.trim() && (
                  <div className="max-h-40 overflow-auto rounded-md border">
                    {filteredAvailableVenues.length === 0 ? (
                      <p className="px-3 py-2 text-sm text-muted-foreground">Aucun lieu trouvé.</p>
                    ) : (
                      filteredAvailableVenues.map((v) => {
                        const sub = v.city || ''
                        return (
                          <button
                            key={v.id}
                            type="button"
                            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent transition-colors"
                            onClick={() => {
                              setSelectedVenueIds((ids) => [...ids, v.id])
                              setVenueSearch('')
                            }}
                            data-testid="contact-venue-option"
                          >
                            <span className="font-medium">{v.name}</span>
                            {sub && <span className="text-muted-foreground">— {sub}</span>}
                          </button>
                        )
                      })
                    )}
                  </div>
                )}
              </>
            )}
          </div>

          <div className="grid gap-2">
            <Label htmlFor="contact-notes">Notes</Label>
            <Textarea
              id="contact-notes"
              value={values.notes ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, notes: e.target.value }))}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            Annuler
          </Button>
          <Button onClick={submit} disabled={isSubmitting} data-testid="contact-submit">
            {isSubmitting ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
