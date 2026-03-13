import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { ConcertExpense, ConcertExpenseCategory } from '@/lib/concerts'
import { concertExpenseSchema, type ConcertExpenseFormValues } from '@/lib/validators'
import type { AppUser } from '@/lib/app-users'

export function ExpenseFormDialog({
  open,
  onOpenChange,
  initial,
  users,
  onSubmit,
  isSubmitting,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initial?: Partial<ConcertExpense>
  users: AppUser[]
  onSubmit: (values: ConcertExpenseFormValues) => Promise<void>
  isSubmitting?: boolean
}) {
  const [values, setValues] = useState<ConcertExpenseFormValues>(() => ({
    category: (initial?.category as ConcertExpenseCategory) ?? 'autre',
    description: initial?.description ?? null,
    amount: Number(initial?.amount ?? 0),
    paid_by: initial?.paid_by ?? null,
  }))
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!open) return
    setValues({
      category: (initial?.category as ConcertExpenseCategory) ?? 'autre',
      description: initial?.description ?? null,
      amount: Number(initial?.amount ?? 0),
      paid_by: initial?.paid_by ?? null,
    })
    setErrors({})
  }, [open, initial])

  const title = initial?.id ? 'Modifier la dépense' : 'Ajouter une dépense'

  const validate = () => {
    const parsed = concertExpenseSchema.safeParse(values)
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
      ...values,
      description: values.description?.trim() ? values.description : null,
      paid_by: values.paid_by?.trim() ? values.paid_by : null,
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Ajoutez ou modifiez les détails de cette dépense.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-4">
          <div className="grid gap-2">
            <Label>Catégorie</Label>
            <Select
              value={values.category}
              onValueChange={(v) => setValues((x) => ({ ...x, category: v as ConcertExpenseCategory }))}
            >
              <SelectTrigger data-testid="expense-category">
                <SelectValue placeholder="Catégorie" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="transport">Transport</SelectItem>
                <SelectItem value="hebergement">Hébergement</SelectItem>
                <SelectItem value="repas">Repas</SelectItem>
                <SelectItem value="materiel">Matériel</SelectItem>
                <SelectItem value="captation">Captation</SelectItem>
                <SelectItem value="parking">Parking</SelectItem>
                <SelectItem value="autre">Autre</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="expense-desc">Description</Label>
            <Input
              id="expense-desc"
              value={values.description ?? ''}
              onChange={(e) => setValues((x) => ({ ...x, description: e.target.value }))}
              placeholder="Ex: Essence, hôtel…"
              data-testid="expense-description"
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="expense-amount">Montant</Label>
            <Input
              id="expense-amount"
              type="number"
              inputMode="decimal"
              value={values.amount ?? 0}
              onChange={(e) => setValues((x) => ({ ...x, amount: e.target.value === '' ? 0 : Number(e.target.value) }))}
              data-testid="expense-amount"
            />
            {errors.amount ? <p className="text-sm text-destructive">{errors.amount}</p> : null}
          </div>

          <div className="grid gap-2">
            <Label>Payé par</Label>
            <Select
              value={values.paid_by ?? 'none'}
              onValueChange={(v) => setValues((x) => ({ ...x, paid_by: v === 'none' ? null : v }))}
            >
              <SelectTrigger data-testid="expense-paid-by">
                <SelectValue placeholder="—" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">—</SelectItem>
                {users.map((u) => (
                  <SelectItem key={u.email} value={u.email}>
                    {u.name || u.email}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.paid_by ? <p className="text-sm text-destructive">{errors.paid_by}</p> : null}
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            Annuler
          </Button>
          <Button onClick={submit} disabled={isSubmitting} data-testid="expense-submit">
            {isSubmitting ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
