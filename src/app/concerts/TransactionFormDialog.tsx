import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import type { ConcertTransaction, TransactionPartyType } from '@/lib/concerts'
import { concertTransactionSchema, type ConcertTransactionFormValues } from '@/lib/validators'

export type TransactionPartyPreset = {
  key: string
  label: string
  value: string
  type: TransactionPartyType
  group: string
  isOther?: boolean
}

const presetColumns = ['Rapide', 'Groupe', 'Salle', 'Contacts', 'Line-up', 'Membres', 'Autre'] as const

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

function findMatchingPreset(params: {
  presets: TransactionPartyPreset[]
  type: TransactionPartyType
  value: string
  bandName: string
}) {
  const normalizedValue = params.type === 'band' ? params.bandName : params.value.trim()
  return params.presets.find((preset) => preset.type === params.type && !preset.isOther && preset.value === normalizedValue) ?? null
}

export function TransactionFormDialog({
  open,
  onOpenChange,
  initial,
  onSubmit,
  isSubmitting,
  bandName,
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
  payerPresets: TransactionPartyPreset[]
  beneficiaryPresets: TransactionPartyPreset[]
  preset: 'expense' | 'income'
  submitTestId?: string
}) {
  const [values, setValues] = useState<ConcertTransactionFormValues>(() => getInitialValues({ initial, preset, bandName }))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [isPayerExpanded, setIsPayerExpanded] = useState(false)
  const [isBeneficiaryExpanded, setIsBeneficiaryExpanded] = useState(false)
  const [selectedPayerPresetKey, setSelectedPayerPresetKey] = useState<string | null>(null)
  const [selectedBeneficiaryPresetKey, setSelectedBeneficiaryPresetKey] = useState<string | null>(null)

  const otherPayerPreset = useMemo(() => payerPresets.find((presetItem) => presetItem.isOther) ?? null, [payerPresets])
  const otherBeneficiaryPreset = useMemo(() => beneficiaryPresets.find((presetItem) => presetItem.isOther) ?? null, [beneficiaryPresets])

  useEffect(() => {
    if (!open) return
    const nextValues = getInitialValues({ initial, preset, bandName })
    const matchingPayerPreset = findMatchingPreset({ presets: payerPresets, type: nextValues.payer_type, value: nextValues.payer, bandName })
    const matchingBeneficiaryPreset = findMatchingPreset({ presets: beneficiaryPresets, type: nextValues.beneficiary_type, value: nextValues.beneficiary, bandName })

    setValues(nextValues)
    setErrors({})
    setIsPayerExpanded(false)
    setIsBeneficiaryExpanded(false)
    setSelectedPayerPresetKey(matchingPayerPreset?.key ?? otherPayerPreset?.key ?? null)
    setSelectedBeneficiaryPresetKey(matchingBeneficiaryPreset?.key ?? otherBeneficiaryPreset?.key ?? null)
  }, [open, initial, preset, bandName, payerPresets, beneficiaryPresets, otherPayerPreset?.key, otherBeneficiaryPreset?.key])

  const title = initial?.id ? 'Modifier la transaction' : 'Ajouter une transaction'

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
    const presets = party === 'payer' ? payerPresets : beneficiaryPresets
    const selectedPresetKey = party === 'payer' ? selectedPayerPresetKey : selectedBeneficiaryPresetKey
    const selectedPreset = presets.find((presetItem) => presetItem.key === selectedPresetKey) ?? null
    const isOtherSelected = Boolean(selectedPreset?.isOther)
    const presetsByGroup = presetColumns.map((column) => ({
      column,
      items: presets.filter((item) => item.group === column),
    }))

    const setSelectedPreset = (presetItem: TransactionPartyPreset) => {
      setValues((current) => ({
        ...current,
        [typeKey]: presetItem.type,
        [valueKey]: presetItem.isOther ? current[valueKey] : presetItem.type === 'band' ? bandName : presetItem.value,
      }))

      if (party === 'payer') {
        setSelectedPayerPresetKey(presetItem.key)
      } else {
        setSelectedBeneficiaryPresetKey(presetItem.key)
      }
    }

    return (
      <div className="grid gap-2">
        <Label>{party === 'payer' ? 'Sélection du payeur' : 'Sélection du bénéficiaire'}</Label>
        <div className="overflow-x-auto overflow-y-auto rounded-md border">
          <div className="grid min-w-[900px] grid-cols-7 gap-px bg-border">
            {presetsByGroup.map(({ column, items }) => (
              <div key={column} className="grid auto-rows-min gap-px bg-border">
                <div className="bg-muted px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {column}
                </div>
                <div className="flex max-h-56 min-h-24 flex-col gap-px overflow-y-auto bg-border">
                  {items.length === 0 ? (
                    <div className="flex-1 bg-background px-3 py-2 text-xs text-muted-foreground">Aucun</div>
                  ) : (
                    items.map((item) => {
                      const isActive = selectedPresetKey === item.key
                      return (
                        <button
                          key={item.key}
                          type="button"
                          className={isActive ? 'bg-primary px-3 py-2 text-left text-sm text-primary-foreground' : 'bg-background px-3 py-2 text-left text-sm hover:bg-muted'}
                          onClick={() => setSelectedPreset(item)}
                          data-testid={`transaction-${party}-option`}
                        >
                          {item.label}
                        </button>
                      )
                    })
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {selectedPreset ? (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Badge variant="outline">{selectedPreset.group}</Badge>
            <Badge variant="secondary">{selectedPreset.type === 'band' ? 'Groupe' : selectedPreset.type === 'member' ? 'Membre' : 'Tiers'}</Badge>
          </div>
        ) : null}

        {isOtherSelected ? (
          <div className="grid gap-2">
            <Label htmlFor={`${party}-name`}>{party === 'payer' ? 'Nom du payeur' : 'Nom du bénéficiaire'}</Label>
            <Input
              id={`${party}-name`}
              data-testid={`transaction-${party}-name`}
              value={values[valueKey]}
              onChange={(event) => setValues((current) => ({ ...current, [valueKey]: event.target.value }))}
              placeholder={partyPlaceholder(selectedPreset?.type ?? 'external')}
            />
          </div>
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
          <section className="grid gap-4 rounded-lg border p-4">
            <div>
              <h3 className="font-medium">Infos</h3>
              <p className="text-sm text-muted-foreground">Décrivez la transaction et son montant.</p>
            </div>

            <div className="grid gap-2">
              <Label htmlFor="transaction-desc">Description *</Label>
              <Input
                id="transaction-desc"
                data-testid={`${preset}-description`}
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
                data-testid={`${preset}-amount`}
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
              data-testid="transaction-payer-toggle"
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
              data-testid="transaction-beneficiary-toggle"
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