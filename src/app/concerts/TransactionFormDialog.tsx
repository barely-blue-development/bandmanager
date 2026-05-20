import { useEffect, useMemo, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import type { ConcertTransaction, TransactionPartyType } from '@/lib/concerts'
import { concertTransactionSchema, type ConcertTransactionFormValues } from '@/lib/validators'

const partyTypeOptions: Array<{ value: TransactionPartyType; label: string }> = [
  { value: 'band', label: 'Groupe' },
  { value: 'member', label: 'Membre' },
  { value: 'external', label: 'Tiers' },
]

function getInitialValues(params: {
  initial?: Partial<ConcertTransaction>
  preset: 'expense' | 'income'
  bandName: string
}): ConcertTransactionFormValues {
  const { initial, preset, bandName } = params
  if (initial?.id) {
    return {
      description: initial.description ?? '',
      amount: Number(initial.amount ?? 0),
      payer: initial.payer_type === 'band' ? bandName : initial.payer ?? '',
      payer_type: initial.payer_type ?? 'external',
      beneficiary: initial.beneficiary_type === 'band' ? bandName : initial.beneficiary ?? '',
      beneficiary_type: initial.beneficiary_type ?? 'band',
      reimbursable: initial.reimbursable ?? false,
    }
  }

  if (preset === 'income') {
    return {
      description: '',
      amount: 0,
      payer: '',
      payer_type: 'external',
      beneficiary: bandName,
      beneficiary_type: 'band',
      reimbursable: false,
    }
  }

  return {
    description: '',
    amount: 0,
    payer: bandName,
    payer_type: 'band',
    beneficiary: '',
    beneficiary_type: 'external',
    reimbursable: false,
  }
}

function partyPlaceholder(type: TransactionPartyType) {
  switch (type) {
    case 'member':
      return 'Ex: DD'
    case 'external':
      return 'Ex: Le Klub, Public, Parking'
    default:
      return ''
  }
}

export function TransactionFormDialog({
  open,
  onOpenChange,
  initial,
  onSubmit,
  isSubmitting,
  bandName,
  memberSuggestions,
  preset,
  submitTestId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initial?: Partial<ConcertTransaction>
  onSubmit: (values: ConcertTransactionFormValues) => Promise<void>
  isSubmitting?: boolean
  bandName: string
  memberSuggestions: string[]
  preset: 'expense' | 'income'
  submitTestId?: string
}) {
  const [values, setValues] = useState<ConcertTransactionFormValues>(() => getInitialValues({ initial, preset, bandName }))
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!open) return
    setValues(getInitialValues({ initial, preset, bandName }))
    setErrors({})
  }, [open, initial, preset, bandName])

  const title = initial?.id ? 'Modifier la transaction' : 'Ajouter une transaction'
  const payerSuggestionsId = useMemo(() => `payer-suggestions-${preset}`, [preset])
  const beneficiarySuggestionsId = useMemo(() => `beneficiary-suggestions-${preset}`, [preset])

  const validate = () => {
    const normalized = {
      ...values,
      payer: values.payer_type === 'band' ? bandName : values.payer.trim(),
      beneficiary: values.beneficiary_type === 'band' ? bandName : values.beneficiary.trim(),
    }

    const parsed = concertTransactionSchema.safeParse(normalized)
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
      payer: values.payer_type === 'band' ? bandName : values.payer.trim(),
      beneficiary: values.beneficiary_type === 'band' ? bandName : values.beneficiary.trim(),
    })
  }

  const renderPartyField = (party: 'payer' | 'beneficiary') => {
    const typeKey = `${party}_type` as const
    const valueKey = party
    const type = values[typeKey]
    const suggestionId = party === 'payer' ? payerSuggestionsId : beneficiarySuggestionsId

    return (
      <div className="grid gap-2">
        <Label>{party === 'payer' ? 'Type' : 'Type'}</Label>
        <Select
          value={type}
          onValueChange={(nextType) => {
            setValues((current) => ({
              ...current,
              [typeKey]: nextType as TransactionPartyType,
              [valueKey]: nextType === 'band' ? bandName : current[valueKey],
            }))
          }}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {partyTypeOptions.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Label htmlFor={`${party}-name`}>{party === 'payer' ? 'Nom du payeur' : 'Nom du bénéficiaire'}</Label>
        <Input
          id={`${party}-name`}
          value={type === 'band' ? bandName : values[valueKey]}
          onChange={(event) => setValues((current) => ({ ...current, [valueKey]: event.target.value }))}
          placeholder={partyPlaceholder(type)}
          list={type === 'member' ? suggestionId : undefined}
          disabled={type === 'band'}
        />
        {type === 'member' ? (
          <datalist id={suggestionId}>
            {memberSuggestions.map((member) => (
              <option key={member} value={member} />
            ))}
          </datalist>
        ) : null}
        {errors[valueKey] ? <p className="text-sm text-destructive">{errors[valueKey]}</p> : null}
      </div>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Saisissez le payeur, le bénéficiaire et le montant pour suivre les flux comme dans un tricount.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-4">
          <div className="grid gap-2">
            <Label htmlFor="transaction-desc">Description *</Label>
            <Input
              id="transaction-desc"
              value={values.description}
              onChange={(event) => setValues((current) => ({ ...current, description: event.target.value }))}
              placeholder="Ex: Billetterie cash, location, merch..."
            />
            {errors.description ? <p className="text-sm text-destructive">{errors.description}</p> : null}
          </div>

          <div className="grid gap-2">
            <Label htmlFor="transaction-amount">Montant</Label>
            <Input
              id="transaction-amount"
              type="number"
              inputMode="decimal"
              value={values.amount ?? 0}
              onChange={(event) => setValues((current) => ({ ...current, amount: event.target.value === '' ? 0 : Number(event.target.value) }))}
            />
            {errors.amount ? <p className="text-sm text-destructive">{errors.amount}</p> : null}
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="grid gap-2">
              <Label>Payeur</Label>
              {renderPartyField('payer')}
            </div>
            <div className="grid gap-2">
              <Label>Bénéficiaire</Label>
              {renderPartyField('beneficiary')}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Switch
              id="transaction-reimbursable"
              checked={values.reimbursable}
              onCheckedChange={(checked) => setValues((current) => ({ ...current, reimbursable: checked }))}
            />
            <Label htmlFor="transaction-reimbursable">Remboursable par le groupe</Label>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            Annuler
          </Button>
          <Button onClick={submit} disabled={isSubmitting} data-testid={submitTestId}>
            {isSubmitting ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}