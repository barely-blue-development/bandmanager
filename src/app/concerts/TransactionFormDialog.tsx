import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import type { ConcertTransaction, TransactionPartyType } from '@/lib/concerts'
import { concertTransactionSchema, type ConcertTransactionFormValues } from '@/lib/validators'

export type TransactionPartyPreset = {
  key: string
  label: string
  value: string
  type: TransactionPartyType
  group: string
}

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
  payerPresets,
  beneficiaryPresets,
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
  payerPresets: TransactionPartyPreset[]
  beneficiaryPresets: TransactionPartyPreset[]
  preset: 'expense' | 'income'
  submitTestId?: string
}) {
  const [values, setValues] = useState<ConcertTransactionFormValues>(() => getInitialValues({ initial, preset, bandName }))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [isPayerExpanded, setIsPayerExpanded] = useState(false)
  const [isBeneficiaryExpanded, setIsBeneficiaryExpanded] = useState(false)

  useEffect(() => {
    if (!open) return
    setValues(getInitialValues({ initial, preset, bandName }))
    setErrors({})
    setIsPayerExpanded(false)
    setIsBeneficiaryExpanded(false)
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
    const presets = party === 'payer' ? payerPresets : beneficiaryPresets
    const presetsByGroup = presets.reduce<Record<string, TransactionPartyPreset[]>>((acc, item) => {
      acc[item.group] = [...(acc[item.group] ?? []), item]
      return acc
    }, {})

    return (
      <div className="grid gap-2">
        <Label>Type</Label>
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

        {presets.length > 0 ? (
          <div className="grid gap-2 pt-1">
            <Label className="text-xs uppercase tracking-wide text-muted-foreground">Presets rapides</Label>
            {Object.entries(presetsByGroup).map(([group, items]) => (
              <div key={group} className="space-y-1">
                <p className="text-xs font-medium text-muted-foreground">{group}</p>
                <div className="flex flex-wrap gap-2">
                  {items.map((item) => {
                    const isActive = values[typeKey] === item.type && (item.type === 'band' || values[valueKey] === item.value)
                    return (
                      <button
                        key={item.key}
                        type="button"
                        className="text-left"
                        onClick={() => {
                          setValues((current) => ({
                            ...current,
                            [typeKey]: item.type,
                            [valueKey]: item.type === 'band' ? bandName : item.value,
                          }))
                        }}
                      >
                        <Badge variant={isActive ? 'default' : 'outline'} className="cursor-pointer hover:bg-muted">
                          {item.label}
                        </Badge>
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        ) : null}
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
          <section className="grid gap-4 rounded-lg border p-4">
            <div>
              <h3 className="font-medium">Infos</h3>
              <p className="text-sm text-muted-foreground">Décrivez la transaction et son montant.</p>
            </div>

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
          </section>

          <section className="grid gap-3 rounded-lg border p-4">
            <button
              type="button"
              className="flex items-center justify-between gap-3 text-left"
              onClick={() => {
                setIsPayerExpanded((current) => {
                  const next = !current
                  if (next) setIsBeneficiaryExpanded(false)
                  return next
                })
              }}
            >
              <div>
                <h3 className="font-medium">Payeur</h3>
                <p className="text-sm text-muted-foreground">Qui a payé cette transaction.</p>
              </div>
              {isPayerExpanded ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
            </button>

            {isPayerExpanded ? renderPartyField('payer') : null}
          </section>

          <section className="grid gap-3 rounded-lg border p-4">
            <button
              type="button"
              className="flex items-center justify-between gap-3 text-left"
              onClick={() => {
                setIsBeneficiaryExpanded((current) => {
                  const next = !current
                  if (next) setIsPayerExpanded(false)
                  return next
                })
              }}
            >
              <div>
                <h3 className="font-medium">Bénéficiaire</h3>
                <p className="text-sm text-muted-foreground">Qui reçoit la transaction.</p>
              </div>
              {isBeneficiaryExpanded ? <ChevronDown className="h-4 w-4 text-muted-foreground" /> : <ChevronRight className="h-4 w-4 text-muted-foreground" />}
            </button>

            {isBeneficiaryExpanded ? renderPartyField('beneficiary') : null}
          </section>

          <section className="grid gap-3 rounded-lg border p-4">
            <div>
              <h3 className="font-medium">Remboursable</h3>
              <p className="text-sm text-muted-foreground">Indique si le groupe doit rembourser cette dépense.</p>
            </div>

            <div className="flex items-center gap-2">
              <Switch
                id="transaction-reimbursable"
                checked={values.reimbursable}
                onCheckedChange={(checked) => setValues((current) => ({ ...current, reimbursable: checked }))}
              />
              <Label htmlFor="transaction-reimbursable">Remboursable par le groupe</Label>
            </div>
          </section>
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