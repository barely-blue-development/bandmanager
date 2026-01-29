import { useEffect, useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import type { Contact } from '@/lib/contacts'
import type { ConcertCaptation, CaptationType } from '@/lib/concerts'
import { concertCaptationSchema, type ConcertCaptationFormValues } from '@/lib/validators'

export type CaptationDraft = {
  type: CaptationType
  contact_id: string | null
  contact_name: string | null
  contact_email: string | null
  contact_phone: string | null
  is_paid: boolean
  amount: number | null
  notes: string | null
}

export function CaptationFormDialog({
  open,
  onOpenChange,
  initial,
  contacts,
  onSubmit,
  isSubmitting,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initial?: Partial<ConcertCaptation>
  contacts: Contact[]
  onSubmit: (draft: CaptationDraft) => Promise<void>
  isSubmitting?: boolean
}) {
  const [values, setValues] = useState<ConcertCaptationFormValues>(() => ({
    type: (initial?.type as CaptationType) ?? 'photo',
    contact_id: initial?.contact_id ?? null,
    contact_name: initial?.contact_name ?? null,
    contact_email: initial?.contact_email ?? null,
    contact_phone: initial?.contact_phone ?? null,
    is_paid: Boolean(initial?.is_paid ?? false),
    amount: (initial?.amount as number | null | undefined) ?? null,
    notes: initial?.notes ?? null,
  }))
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!open) return
    setValues({
      type: (initial?.type as CaptationType) ?? 'photo',
      contact_id: initial?.contact_id ?? null,
      contact_name: initial?.contact_name ?? null,
      contact_email: initial?.contact_email ?? null,
      contact_phone: initial?.contact_phone ?? null,
      is_paid: Boolean(initial?.is_paid ?? false),
      amount: (initial?.amount as number | null | undefined) ?? null,
      notes: initial?.notes ?? null,
    })
    setErrors({})
  }, [open, initial])

  const title = useMemo(() => (initial?.id ? 'Modifier la captation' : 'Ajouter une captation'), [initial?.id])

  const validate = () => {
    const parsed = concertCaptationSchema.safeParse(values)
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
    await onSubmit({
      type: values.type as CaptationType,
      contact_id: values.contact_id ? values.contact_id : null,
      contact_name: values.contact_name?.trim() ? values.contact_name : null,
      contact_email: values.contact_email?.trim() ? values.contact_email : null,
      contact_phone: values.contact_phone?.trim() ? values.contact_phone : null,
      is_paid: Boolean(values.is_paid),
      amount: values.amount == null || values.amount === ('' as any) ? null : Number(values.amount),
      notes: values.notes?.trim() ? values.notes : null,
    })
  }

  const contactLabel = (c: Contact) => [c.first_name, c.last_name].filter(Boolean).join(' ') || c.email || 'Contact'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid gap-2">
            <Label>Type</Label>
            <Select value={values.type} onValueChange={(v) => setValues((x) => ({ ...x, type: v as any }))}>
              <SelectTrigger data-testid="captation-type">
                <SelectValue placeholder="Type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="photo">Photo</SelectItem>
                <SelectItem value="video">Vidéo</SelectItem>
                <SelectItem value="audio">Audio</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-2">
            <Label>Contact existant (optionnel)</Label>
            <Select
              value={values.contact_id ?? 'none'}
              onValueChange={(v) => {
                const nextId = v === 'none' ? null : v
                setValues((x) => ({ ...x, contact_id: nextId }))
              }}
            >
              <SelectTrigger data-testid="captation-contact">
                <SelectValue placeholder="Aucun" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Aucun</SelectItem>
                {contacts
                  .slice()
                  .sort((a, b) => (a.last_name ?? '').localeCompare(b.last_name ?? ''))
                  .map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {contactLabel(c)}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="captation-name">Nom (manuel)</Label>
              <Input
                id="captation-name"
                value={values.contact_name ?? ''}
                onChange={(e) => setValues((x) => ({ ...x, contact_name: e.target.value }))}
                data-testid="captation-name"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="captation-email">Email (manuel)</Label>
              <Input
                id="captation-email"
                value={values.contact_email ?? ''}
                onChange={(e) => setValues((x) => ({ ...x, contact_email: e.target.value }))}
                data-testid="captation-email"
              />
              {errors.contact_email ? <p className="text-sm text-destructive">{errors.contact_email}</p> : null}
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="captation-phone">Téléphone (manuel)</Label>
            <Input
              id="captation-phone"
              value={values.contact_phone ?? ''}
              onChange={(e) => setValues((x) => ({ ...x, contact_phone: e.target.value }))}
              data-testid="captation-phone"
            />
          </div>

          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <p className="font-medium">Rémunéré</p>
              <p className="text-sm text-muted-foreground">Si activé, la dépense “captation” est synchronisée.</p>
            </div>
            <Switch checked={Boolean(values.is_paid)} onCheckedChange={(checked) => setValues((x) => ({ ...x, is_paid: checked }))} data-testid="captation-paid" />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="captation-amount">Montant (€)</Label>
            <Input
              id="captation-amount"
              type="number"
              inputMode="decimal"
              value={values.amount ?? ''}
              onChange={(e) => setValues((x) => ({ ...x, amount: e.target.value === '' ? null : Number(e.target.value) }))}
              data-testid="captation-amount"
            />
            {errors.amount ? <p className="text-sm text-destructive">{errors.amount}</p> : null}
          </div>

          <div className="grid gap-2">
            <Label htmlFor="captation-notes">Notes</Label>
            <Textarea
              id="captation-notes"
              value={values.notes ?? ''}
              onChange={(e) => setValues((x) => ({ ...x, notes: e.target.value }))}
              data-testid="captation-notes"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            Annuler
          </Button>
          <Button onClick={submit} disabled={isSubmitting} data-testid="captation-submit">
            {isSubmitting ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
