import { useEffect, useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { venueSchema, type VenueFormValues } from '@/lib/validators'
import type { Venue, VenueType } from '@/lib/venues'

export type VenueDraft = VenueFormValues & { lat?: number | null; lng?: number | null }

const venueTypes: Array<{ value: VenueType; label: string }> = [
  { value: 'salle', label: 'Salle' },
  { value: 'festival', label: 'Festival' },
  { value: 'bar', label: 'Bar' },
  { value: 'autre', label: 'Autre' },
]

export function VenueFormDialog({
  open,
  onOpenChange,
  initial,
  onSubmit,
  isSubmitting,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initial?: Partial<Venue>
  onSubmit: (values: VenueDraft) => Promise<void>
  isSubmitting?: boolean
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
  }, [open, initial])

  const title = initial?.id ? 'Modifier le lieu' : 'Ajouter un lieu'

  const addressHint = useMemo(() => {
    const parts = [values.address, values.postal_code, values.city, values.country]
      .map((p) => (p ?? '').toString().trim())
      .filter(Boolean)
    return parts.join(', ')
  }, [values.address, values.city, values.country, values.postal_code])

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

  const submit = async () => {
    if (!validate()) return
    await onSubmit(values)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="venue-name">Nom *</Label>
            <Input
              id="venue-name"
              data-testid="venue-name"
              value={values.name}
              onChange={(e) => setValues((v) => ({ ...v, name: e.target.value }))}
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

          <div className="grid gap-2">
            <Label htmlFor="venue-address">Adresse</Label>
            <Input
              id="venue-address"
              data-testid="venue-address"
              value={values.address ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, address: e.target.value }))}
              placeholder="N° et rue"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="venue-postal">Code postal</Label>
              <Input
                id="venue-postal"
                value={values.postal_code ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, postal_code: e.target.value }))}
              />
            </div>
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
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="venue-country">Pays</Label>
              <Input
                id="venue-country"
                value={values.country ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, country: e.target.value }))}
                placeholder="France"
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

          <div className="grid gap-2">
            <Label htmlFor="venue-website">Site web</Label>
            <Input
              id="venue-website"
              value={values.website ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, website: e.target.value }))}
              placeholder="https://..."
            />
            {errors.website ? <p className="text-sm text-destructive">{errors.website}</p> : null}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="venue-phone">Téléphone</Label>
              <Input
                id="venue-phone"
                value={values.phone ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, phone: e.target.value }))}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="venue-email">Email</Label>
              <Input
                id="venue-email"
                value={values.email ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, email: e.target.value }))}
              />
              {errors.email ? <p className="text-sm text-destructive">{errors.email}</p> : null}
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="venue-instagram">Instagram</Label>
            <Input
              id="venue-instagram"
              value={values.instagram ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, instagram: e.target.value }))}
              placeholder="@..."
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="venue-notes">Notes</Label>
            <Textarea
              id="venue-notes"
              value={values.notes ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, notes: e.target.value }))}
              placeholder="Infos utiles, contacts, horaires, etc."
            />
          </div>

          <div className="rounded-md border bg-muted/30 p-3 text-sm">
            <p className="font-medium">Géocodage</p>
            <p className="text-muted-foreground">
              {addressHint ? `Adresse utilisée : ${addressHint}` : 'Renseignez une adresse/ville/pays pour géocoder.'}
            </p>
            <p className="text-muted-foreground">Coordonnées: {values.lat ?? '—'} / {values.lng ?? '—'}</p>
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
