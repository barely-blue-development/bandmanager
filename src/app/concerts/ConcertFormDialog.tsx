import { useEffect, useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import type { Contact } from '@/lib/contacts'
import type { Venue } from '@/lib/venues'
import type { Concert, ConcertStatus } from '@/lib/concerts'
import { concertSchema, type ConcertFormValues } from '@/lib/validators'
import { CalendarIcon, Plus, X } from 'lucide-react'
import { format } from 'date-fns'
import { fr } from 'date-fns/locale'
import { cn } from '@/lib/utils'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

export type ConcertDraft = {
  date_start: string
  date_end: string | null
  doors_time: string | null
  soundcheck_time: string | null
  concert_start_time: string | null
  status: ConcertStatus
  venue_id: string | null
  contact_ids: string[]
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

function isoToDate(iso: string | null | undefined) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}



function dateToIso(date: string) {
  if (!date.trim()) return ''
  // Ajoute l'heure pour traiter comme local et éviter le décalage UTC
  const d = new Date(`${date}T00:00:00`)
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
  initial?: Partial<Concert> & { contact_ids?: string[] }
  onSubmit: (draft: ConcertDraft) => Promise<void>
  isSubmitting?: boolean
  venues: Venue[]
  contacts: Contact[]
}) {
  const [values, setValues] = useState<ConcertFormValues>(() => ({
    date_start: isoToDate(initial?.date_start),
    date_end: isoToDate(initial?.date_end) || null,
    doors_time: initial?.doors_time ?? null,
    soundcheck_time: initial?.soundcheck_time ?? null,
    concert_start_time: initial?.concert_start_time ?? null,
    status: (initial?.status as ConcertStatus) ?? 'contacted',
    venue_id: initial?.venue_id ?? '',
    contact_ids: initial?.contact_ids ?? (initial?.contact_id ? [initial.contact_id] : []),
    notes: initial?.notes ?? null,
  }))

  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!open) return
    setValues({
      date_start: isoToDate(initial?.date_start),
      date_end: isoToDate(initial?.date_end) || null,
      doors_time: initial?.doors_time ?? null,
      soundcheck_time: initial?.soundcheck_time ?? null,
      concert_start_time: initial?.concert_start_time ?? null,
      status: (initial?.status as ConcertStatus) ?? 'contacted',
      venue_id: initial?.venue_id ?? '',
      contact_ids: initial?.contact_ids ?? (initial?.contact_id ? [initial.contact_id] : []),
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

    const dateStartIso = dateToIso(values.date_start)
    const dateEndIso = values.date_end ? dateToIso(values.date_end) : null

    const draft: ConcertDraft = {
      date_start: dateStartIso,
      date_end: dateEndIso,
      doors_time: normalizeTime(values.doors_time),
      soundcheck_time: normalizeTime(values.soundcheck_time),
      concert_start_time: normalizeTime(values.concert_start_time),
      status: values.status as ConcertStatus,
      venue_id: values.venue_id ? values.venue_id : null,
      contact_ids: values.contact_ids || [],
      notes: values.notes ? values.notes : null,
    }

    await onSubmit(draft)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Remplissez les informations du concert ci-dessous.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-4">

          <div className="grid gap-2">
            <Label htmlFor="concert-date-start">Date{values.date_end ? '(s)' : ''} *</Label>
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      variant={"outline"}
                      className={cn(
                        "flex-1 justify-start text-left font-normal",
                        !values.date_start && "text-muted-foreground"
                      )}
                      id="concert-date-start"
                      data-testid="concert-date-start-trigger"
                    >
                      <CalendarIcon className="mr-2 h-4 w-4" />
                      {values.date_start ? format(new Date(`${values.date_start}T00:00:00`), "PPP", { locale: fr }) : <span>Choisir une date</span>}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" collisionPadding={16} sideOffset={4}>
                    <Calendar
                      mode="single"
                      selected={values.date_start ? new Date(`${values.date_start}T00:00:00`) : undefined}
                      onSelect={(date) => setValues((v) => ({ ...v, date_start: date ? format(date, 'yyyy-MM-dd') : '' }))}
                      locale={fr}
                      autoFocus
                    />
                  </PopoverContent>
                </Popover>

                {!values.date_end && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setValues(v => ({ ...v, date_end: v.date_start }))}
                    className="shrink-0"
                    title="Ajouter une date de fin"
                  >
                    <Plus className="h-4 w-4 mr-2" />
                    Plage dates
                  </Button>
                )}
              </div>

              {values.date_end !== null && (
                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground w-8 text-center pt-1 flex justify-center -rotate-90 sm:rotate-0">↳</span>
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button
                        variant={"outline"}
                        className={cn(
                          "flex-1 justify-start text-left font-normal",
                          !values.date_end && "text-muted-foreground"
                        )}
                        id="concert-date-end"
                        data-testid="concert-date-end-trigger"
                      >
                        <CalendarIcon className="mr-2 h-4 w-4" />
                        {values.date_end ? format(new Date(`${values.date_end}T00:00:00`), "PPP", { locale: fr }) : <span>Date de fin</span>}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0" collisionPadding={16} sideOffset={4}>
                      <Calendar
                        mode="single"
                        selected={values.date_end ? new Date(`${values.date_end}T00:00:00`) : undefined}
                        onSelect={(date) => setValues((v) => ({ ...v, date_end: date ? format(date, 'yyyy-MM-dd') : null }))}
                        locale={fr}
                        autoFocus
                      />
                    </PopoverContent>
                  </Popover>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => setValues(v => ({ ...v, date_end: null }))}
                    className="shrink-0 text-muted-foreground hover:text-destructive"
                    title="Retirer la date de fin"
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </div>
              )}
            </div>
            {errors.date_start ? <p className="text-sm text-destructive">{errors.date_start}</p> : null}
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
            <Label>Contact(s) (optionnel)</Label>
            {[...(values.contact_ids || []), ''].map((currentId, index) => {
              const orderedContacts = contacts
                .slice()
                .sort((a, b) => (a.last_name ?? '').localeCompare(b.last_name ?? ''))

              return (
                <div key={`${index}-${currentId}`} className="flex gap-2 items-center">
                  <Select
                    value={currentId || 'none'}
                    onValueChange={(value) => {
                      setValues((v) => {
                        const nextIds = [...(v.contact_ids || [])]
                        if (value === 'none') {
                          if (index < nextIds.length) nextIds.splice(index, 1)
                        } else {
                          nextIds[index] = value
                        }
                        // Remove duplicates
                        return { ...v, contact_ids: Array.from(new Set(nextIds)) }
                      })
                    }}
                  >
                    <SelectTrigger data-testid={`concert-contact-${index}`} className="flex-1">
                      <SelectValue placeholder="Aucun" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Aucun</SelectItem>
                      {orderedContacts.map((c) => {
                        const label = [c.first_name, c.last_name].filter(Boolean).join(' ') || c.email || 'Contact'
                        return (
                          <SelectItem key={c.id} value={c.id}>
                            {label}
                          </SelectItem>
                        )
                      })}
                    </SelectContent>
                  </Select>

                  {currentId && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => {
                        setValues((v) => {
                          const nextIds = [...(v.contact_ids || [])]
                          nextIds.splice(index, 1)
                          return { ...v, contact_ids: nextIds }
                        })
                      }}
                      className="shrink-0 text-muted-foreground hover:text-destructive"
                      title="Retirer ce contact"
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              )
            })}
          </div>

          <div className="grid gap-2">
            <Label>Statut</Label>
            <Select value={values.status} onValueChange={(value) => setValues((v) => ({ ...v, status: value as ConcertStatus }))}>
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
              <Label htmlFor="concert-doors">Ouverture des portes</Label>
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
