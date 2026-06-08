import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { ConcertTransaction } from '@/lib/concerts'
import { concertIncomeSchema, type ConcertIncomeFormValues } from '@/lib/validators'

export function IncomeFormDialog({
  open,
  onOpenChange,
  initial,
  onSubmit,
  isSubmitting,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initial?: Partial<ConcertTransaction>
  onSubmit: (values: ConcertIncomeFormValues) => Promise<void>
  isSubmitting?: boolean
}) {
  const [values, setValues] = useState<ConcertIncomeFormValues>(() => ({
    description: initial?.description ?? '',
    amount: Number(initial?.amount ?? 0),
  }))
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!open) return
    setValues({
      description: initial?.description ?? '',
      amount: Number(initial?.amount ?? 0),
    })
    setErrors({})
  }, [open, initial])

  const title = initial?.id ? 'Modifier le revenu' : 'Ajouter un revenu'

  const validate = () => {
    const parsed = concertIncomeSchema.safeParse(values)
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
          <DialogDescription>
            Ajoutez ou modifiez les détails de ce revenu.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-4">
          <div className="grid gap-2">
            <Label htmlFor="income-desc">Description *</Label>
            <Input
              id="income-desc"
              value={values.description}
              onChange={(e) => setValues((x) => ({ ...x, description: e.target.value }))}
              placeholder="Ex: Cachet, merch, billets…"
              data-testid="income-description"
            />
            {errors.description ? <p className="text-sm text-destructive">{errors.description}</p> : null}
          </div>

          <div className="grid gap-2">
            <Label htmlFor="income-amount">Montant</Label>
            <Input
              id="income-amount"
              type="number"
              inputMode="decimal"
              value={values.amount ?? 0}
              onChange={(e) => setValues((x) => ({ ...x, amount: e.target.value === '' ? 0 : Number(e.target.value) }))}
              data-testid="income-amount"
            />
            {errors.amount ? <p className="text-sm text-destructive">{errors.amount}</p> : null}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            Annuler
          </Button>
          <Button onClick={submit} disabled={isSubmitting} data-testid="income-submit">
            {isSubmitting ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
