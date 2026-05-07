import { useEffect, useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { ConcertIncome, ConcertIncomeCategory } from '@/lib/concerts'
import { concertIncomeSchema, type ConcertIncomeFormValues } from '@/lib/validators'
import type { AppUser } from '@/lib/app-users'

export function IncomeFormDialog({
    open,
    onOpenChange,
    initial,
    users,
    onSubmit,
    isSubmitting,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    initial?: Partial<ConcertIncome>
    users: AppUser[]
    onSubmit: (values: ConcertIncomeFormValues) => Promise<void>
    isSubmitting?: boolean
}) {
    const bandName = useMemo(() => {
        if (typeof window === 'undefined') return 'Le groupe'
        return localStorage.getItem('band_name') || 'Le groupe'
    }, [])

    const [values, setValues] = useState<ConcertIncomeFormValues>(() => ({
        category: (initial?.category as ConcertIncomeCategory) ?? 'autre',
        description: initial?.description ?? null,
        amount: Number(initial?.amount ?? 0),
        collected_by: initial?.collected_by ?? null,
    }))
    const [errors, setErrors] = useState<Record<string, string>>({})

    useEffect(() => {
        if (!open) return
        setValues({
            category: (initial?.category as ConcertIncomeCategory) ?? 'autre',
            description: initial?.description ?? null,
            amount: Number(initial?.amount ?? 0),
            collected_by: initial?.collected_by ?? null,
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
        await onSubmit({
            ...values,
            description: values.description?.trim() ? values.description : null,
            collected_by: values.collected_by?.trim() ? values.collected_by : null,
        })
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
                        <Label>Catégorie</Label>
                        <Select
                            value={values.category}
                            onValueChange={(v) => setValues((x) => ({ ...x, category: v as ConcertIncomeCategory }))}
                        >
                            <SelectTrigger data-testid="income-category">
                                <SelectValue placeholder="Catégorie" />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="cachet">Cachet</SelectItem>
                                <SelectItem value="merch">Merch</SelectItem>
                                <SelectItem value="billets">Billets</SelectItem>
                                <SelectItem value="bar">Bar</SelectItem>
                                <SelectItem value="subvention">Subvention</SelectItem>
                                <SelectItem value="autre">Autre</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>

                    <div className="grid gap-2">
                        <Label htmlFor="income-desc">Description</Label>
                        <Input
                            id="income-desc"
                            value={values.description ?? ''}
                            onChange={(e) => setValues((x) => ({ ...x, description: e.target.value }))}
                            placeholder="Ex: T-shirts, Entrées…"
                            data-testid="income-description"
                        />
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

                    <div className="grid gap-2">
                        <Label>Récolté par</Label>
                        <Select
                            value={values.collected_by ?? 'none'}
                            onValueChange={(v) => setValues((x) => ({ ...x, collected_by: v === 'none' ? null : v }))}
                        >
                            <SelectTrigger data-testid="income-collected-by">
                                <SelectValue placeholder="—" />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="none">—</SelectItem>
                                <SelectItem value="band">{bandName}</SelectItem>
                                {users.map((u) => (
                                    <SelectItem key={u.email} value={u.email}>
                                        {u.name || u.email}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        {errors.collected_by ? <p className="text-sm text-destructive">{errors.collected_by}</p> : null}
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
