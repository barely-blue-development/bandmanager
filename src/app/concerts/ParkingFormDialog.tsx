import { useEffect, useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { concertParkingSchema, type ConcertParkingFormValues } from '@/lib/validators'
import type { ConcertParking, ConcertParkingStatus } from '@/lib/concerts'

export type ParkingDraft = {
  status: ConcertParkingStatus
  address: string | null
  access_code: string | null
  price: number | null
  notes: string | null
}

export function ParkingFormDialog({
  open,
  onOpenChange,
  initial,
  onSubmit,
  isSubmitting,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initial?: Partial<ConcertParking> | null
  onSubmit: (draft: ParkingDraft) => Promise<void>
  isSubmitting?: boolean
}) {
  const [values, setValues] = useState<ConcertParkingFormValues>(() => ({
    status: (initial?.status as ConcertParkingStatus) ?? 'to_book',
    address: initial?.address ?? null,
    access_code: initial?.access_code ?? null,
    price: (initial?.price as number | null | undefined) ?? null,
    notes: initial?.notes ?? null,
  }))
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!open) return
    setValues({
      status: (initial?.status as ConcertParkingStatus) ?? 'to_book',
      address: initial?.address ?? null,
      access_code: initial?.access_code ?? null,
      price: (initial?.price as number | null | undefined) ?? null,
      notes: initial?.notes ?? null,
    })
    setErrors({})
  }, [open, initial])

  const title = useMemo(() => (initial?.id ? 'Modifier le parking' : 'Gérer le parking'), [initial?.id])

  const validate = () => {
    const parsed = concertParkingSchema.safeParse(values)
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
      status: values.status as ConcertParkingStatus,
      address: values.address?.trim() ? values.address : null,
      access_code: values.access_code?.trim() ? values.access_code : null,
      price: values.price == null ? null : Number(values.price),
      notes: values.notes?.trim() ? values.notes : null,
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Informations sur le stationnement pour le concert.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-4">
          <div className="grid gap-2">
            <Label>Statut</Label>
            <Select
              value={values.status}
              onValueChange={(v) => setValues((x) => ({ ...x, status: v as ConcertParkingStatus }))}
            >
              <SelectTrigger data-testid="parking-status">
                <SelectValue placeholder="Statut" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="reserved">Réservé</SelectItem>
                <SelectItem value="to_book">À réserver</SelectItem>
                <SelectItem value="not_needed">Pas besoin</SelectItem>
                <SelectItem value="free_parking">Parking gratuit</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="parking-address">Adresse</Label>
            <Input
              id="parking-address"
              value={values.address ?? ''}
              onChange={(e) => setValues((x) => ({ ...x, address: e.target.value }))}
              placeholder="Adresse du parking"
              data-testid="parking-address"
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="parking-access">Code d'accès</Label>
            <Input
              id="parking-access"
              value={values.access_code ?? ''}
              onChange={(e) => setValues((x) => ({ ...x, access_code: e.target.value }))}
              placeholder="Ex: 1234, portail…"
              data-testid="parking-access-code"
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="parking-price">Prix (€)</Label>
            <Input
              id="parking-price"
              type="number"
              inputMode="decimal"
              value={values.price ?? ''}
              onChange={(e) => setValues((x) => ({ ...x, price: e.target.value === '' ? null : Number(e.target.value) }))}
              data-testid="parking-price"
            />
            {errors.price ? <p className="text-sm text-destructive">{errors.price}</p> : null}
          </div>

          <div className="grid gap-2">
            <Label htmlFor="parking-notes">Notes</Label>
            <Textarea
              id="parking-notes"
              value={values.notes ?? ''}
              onChange={(e) => setValues((x) => ({ ...x, notes: e.target.value }))}
              data-testid="parking-notes"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            Annuler
          </Button>
          <Button onClick={submit} disabled={isSubmitting} data-testid="parking-submit">
            {isSubmitting ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
