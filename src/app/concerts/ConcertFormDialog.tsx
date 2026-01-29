import { useEffect, useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import type { Contact } from '@/lib/contacts'
import type { Venue } from '@/lib/venues'
import type { Concert, ConcertStatus } from '@/lib/concerts'
import { concertSchema, type ConcertFormValues } from '@/lib/validators'

export type ConcertDraft = {
  date_start: string
  date_end: string | null
  doors_time: string | null
  soundcheck_time: string | null
  concert_start_time: string | null
  status: ConcertStatus
  venue_id: string | null
  contact_id: string | null
  cachet: number | null
  notes: string | null
}

const statusOptions: Array<{ value: ConcertStatus; label: string }> = [
  { value: 'contacted', label: 'Contacté' },
  { value: 'negotiating', label: 'Négociation' },
  { value: 'accepted', label: 'Accepté' },
  { value: 'refused', label: 'Refusé' },
  { value: 'completed', label: 'Terminé' },
  { value: 'cancelled', label: 'Annulé' },
]

function isoToDateTimeLocal(iso: string | null | undefined) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function dateTimeLocalToIso(local: string) {
  if (!local.trim()) return ''
  const d = new Date(local)
  if (Number.isNaN(d.getTime())) return ''
  return d.toISOString()
}

function normalizeTime(value: string | null | undefined): string | null {
  const v = (value ?? '').trim()
  return v ? v : null
}

export function ConcertFormDialog({
  open,
  onOpenChange,
  initial,
  onSubmit,
  isSubmitting,
  venues,
  contacts,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initial?: Partial<Concert>
  onSubmit: (draft: ConcertDraft) => Promise<void>
  isSubmitting?: boolean
  venues: Venue[]
  contacts: Contact[]
}) {
  const [values, setValues] = useState<ConcertFormValues>(() => ({
    date_start: isoToDateTimeLocal(initial?.date_start),
    date_end: initial?.date_end ? isoToDateTimeLocal(initial.date_end) : null,
    doors_time: initial?.doors_time ?? null,
    soundcheck_time: initial?.soundcheck_time ?? null,
    concert_start_time: initial?.concert_start_time ?? null,
    status: (initial?.status as ConcertStatus) ?? 'contacted',
    venue_id: initial?.venue_id ?? '',
    contact_id: initial?.contact_id ?? null,
    cachet: (initial?.cachet as number | null | undefined) ?? null,
    notes: initial?.notes ?? null,
  }))

  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!open) return
    setValues({
      date_start: isoToDateTimeLocal(initial?.date_start),
      date_end: initial?.date_end ? isoToDateTimeLocal(initial.date_end) : null,
      doors_time: initial?.doors_time ?? null,
      soundcheck_time: initial?.soundcheck_time ?? null,
      concert_start_time: initial?.concert_start_time ?? null,
      status: (initial?.status as ConcertStatus) ?? 'contacted',
      venue_id: initial?.venue_id ?? '',
      contact_id: initial?.contact_id ?? null,
      cachet: (initial?.cachet as number | null | undefined) ?? null,
      notes: initial?.notes ?? null,
    })
    setErrors({})
  }, [open, initial])

  const title = initial?.id ? 'Modifier le concert' : 'Ajouter un concert'

  const venueOptions = useMemo(() => venues.slice().sort((a, b) => a.name.localeCompare(b.name)), [venues])

  const validate = () => {
    const parsed = concertSchema.safeParse({
      ...values,
      venue_id: values.venue_id ?? '',
    })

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

    const dateStartIso = dateTimeLocalToIso(values.date_start)
    const dateEndIso = values.date_end ? dateTimeLocalToIso(values.date_end) : ''

    const draft: ConcertDraft = {
      date_start: dateStartIso,
      date_end: dateEndIso ? dateEndIso : null,
      doors_time: normalizeTime(values.doors_time),
      soundcheck_time: normalizeTime(values.soundcheck_time),
      concert_start_time: normalizeTime(values.concert_start_time),
      status: values.status as ConcertStatus,
      venue_id: values.venue_id ? values.venue_id : null,
      contact_id: values.contact_id ? values.contact_id : null,
      cachet: values.cachet == null || values.cachet === ('' as any) ? null : Number(values.cachet),
      notes: values.notes ? values.notes : null,
    }

    await onSubmit(draft)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label htmlFor="concert-date-start">Date *</Label>
            <Input
              id="concert-date-start"
              type="datetime-local"
              value={values.date_start}
              onChange={(e) => setValues((v) => ({ ...v, date_start: e.target.value }))}
              data-testid="concert-date-start"
            />
            {errors.date_start ? <p className="text-sm text-destructive">{errors.date_start}</p> : null}
          </div>

          <div className="grid gap-2">
            <Label htmlFor="concert-date-end">Fin (optionnel)</Label>
            <Input
              id="concert-date-end"
              type="datetime-local"
              value={values.date_end ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, date_end: e.target.value || null }))}
              data-testid="concert-date-end"
            />
          </div>

          <div className="grid gap-2">
            <Label>Lieu *</Label>
            <Select
              value={values.venue_id ?? ''}
              onValueChange={(value) => {
                const venue = venueOptions.find((v) => v.id === value)
                setValues((prev) => {
                  const next: ConcertFormValues = { ...prev, venue_id: value }

                  // Suggest times from venue opening time if available and fields empty
                  if (venue?.opening_time && !next.doors_time) next.doors_time = venue.opening_time.slice(0, 5)
                  return next
                })
              }}
            >
              <SelectTrigger data-testid="concert-venue">
                <SelectValue placeholder="Choisir un lieu" />
              </SelectTrigger>
              <SelectContent>
                {venueOptions.map((v) => (
                  <SelectItem key={v.id} value={v.id}>
                    {v.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.venue_id ? <p className="text-sm text-destructive">{errors.venue_id}</p> : null}
          </div>

          <div className="grid gap-2">
            <Label>Contact (optionnel)</Label>
            <Select value={values.contact_id ?? 'none'} onValueChange={(value) => setValues((v) => ({ ...v, contact_id: value === 'none' ? null : value }))}>
              <SelectTrigger data-testid="concert-contact">
                <SelectValue placeholder="Aucun" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Aucun</SelectItem>
                {contacts
                  .slice()
                  .sort((a, b) => (a.last_name ?? '').localeCompare(b.last_name ?? ''))
                  .map((c) => {
                    const label = [c.first_name, c.last_name].filter(Boolean).join(' ') || c.email || 'Contact'
                    return (
                      <SelectItem key={c.id} value={c.id}>
                        {label}
                      </SelectItem>
                    )
                  })}
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-2">
            <Label>Statut</Label>
            <Select value={values.status} onValueChange={(value) => setValues((v) => ({ ...v, status: value as any }))}>
              <SelectTrigger data-testid="concert-status">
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

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="grid gap-2">
              <Label htmlFor="concert-doors">Portes</Label>
              <Input
                id="concert-doors"
                type="time"
                value={values.doors_time ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, doors_time: e.target.value || null }))}
                data-testid="concert-doors"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="concert-soundcheck">Balance</Label>
              <Input
                id="concert-soundcheck"
                type="time"
                value={values.soundcheck_time ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, soundcheck_time: e.target.value || null }))}
                data-testid="concert-soundcheck"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="concert-start">Début</Label>
              <Input
                id="concert-start"
                type="time"
                value={values.concert_start_time ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, concert_start_time: e.target.value || null }))}
                data-testid="concert-start"
              />
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="concert-cachet">Cachet</Label>
            <Input
              id="concert-cachet"
              type="number"
              inputMode="decimal"
              value={values.cachet ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, cachet: e.target.value === '' ? null : Number(e.target.value) }))}
              data-testid="concert-cachet"
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="concert-notes">Notes</Label>
            <Textarea
              id="concert-notes"
              value={values.notes ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, notes: e.target.value }))}
              placeholder="Infos, horaires confirmés, etc."
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            Annuler
          </Button>
          <Button onClick={submit} disabled={isSubmitting} data-testid="concert-submit">
            {isSubmitting ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
