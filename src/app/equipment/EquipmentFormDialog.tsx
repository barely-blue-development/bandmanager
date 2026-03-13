import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { equipmentSchema, type EquipmentFormValues } from '@/lib/validators'
import type { Equipment, EquipmentCategory, EquipmentOwnerType } from '@/lib/equipment'
import type { AppUser } from '@/lib/app-users'

export type EquipmentDraft = EquipmentFormValues

const categoryOptions: Array<{ value: EquipmentCategory; label: string }> = [
  { value: 'instrument', label: 'Instrument' },
  { value: 'amplification', label: 'Amplification' },
  { value: 'cable', label: 'Câble' },
  { value: 'accessoire', label: 'Accessoire' },
  { value: 'pedale', label: "Pédale d'effet" },
  { value: 'in-ears', label: 'In-ears' },
  { value: 'technique', label: 'Technique' },
  { value: 'autre', label: 'Autre' },
]

const ownerTypeOptions: Array<{ value: EquipmentOwnerType; label: string }> = [
  { value: 'personal', label: 'Personnel' },
  { value: 'shared', label: 'Partagé (groupe)' },
]

const NONE_VALUE = '__none__'

function toValueString(v: string | null | undefined) {
  return (v ?? '').toString()
}

export function EquipmentFormDialog({
  open,
  onOpenChange,
  initial,
  currentEmail,
  appUsers,
  canManageShared,
  onSubmit,
  isSubmitting,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initial?: Equipment
  currentEmail: string
  appUsers: AppUser[]
  canManageShared: boolean
  onSubmit: (values: EquipmentDraft) => Promise<void>
  isSubmitting?: boolean
}) {
  const [values, setValues] = useState<EquipmentDraft>(() => ({
    name: initial?.name ?? '',
    category: (initial?.category as EquipmentCategory) ?? 'autre',
    owner_type: (initial?.owner_type as EquipmentOwnerType) ?? 'personal',
    owner_id: toValueString(initial?.owner_id ?? currentEmail),
    stored_at_user_id: toValueString(initial?.stored_at_user_id ?? currentEmail),
    description: initial?.description ?? '',
    serial_number: (initial as unknown as { serial_number?: string | null } | undefined)?.serial_number ?? '',
    photo_url: initial?.photo_url ?? '',
    notes: initial?.notes ?? '',
    is_active: initial?.is_active ?? true,
  }))
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!open) return
    setValues({
      name: initial?.name ?? '',
      category: (initial?.category as EquipmentCategory) ?? 'autre',
      owner_type: (initial?.owner_type as EquipmentOwnerType) ?? 'personal',
      owner_id: toValueString(initial?.owner_id ?? currentEmail),
      stored_at_user_id: toValueString(initial?.stored_at_user_id ?? currentEmail),
      description: initial?.description ?? '',
      serial_number: (initial as unknown as { serial_number?: string | null } | undefined)?.serial_number ?? '',
      photo_url: initial?.photo_url ?? '',
      notes: initial?.notes ?? '',
      is_active: initial?.is_active ?? true,
    })
    setErrors({})
  }, [open, initial, currentEmail])

  const title = initial?.id ? 'Modifier le matériel' : 'Ajouter du matériel'
  const isEditing = Boolean(initial?.id)

  const validate = (candidate: EquipmentDraft) => {
    const parsed = equipmentSchema.safeParse(candidate)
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
    const ownerType = canManageShared ? values.owner_type : 'personal'

    // Determine the correct owner_id based on permissions and owner type.
    let ownerId = values.owner_id
    if (!canManageShared) {
      // Users without shared-management rights can only assign equipment to themselves.
      ownerId = currentEmail
    } else if (ownerType === 'shared') {
      // Shared equipment does not have a personal owner.
      ownerId = ''
    } else if (!isEditing && !ownerId) {
      // For new personal equipment with no explicit owner selected, default to current user.
      ownerId = currentEmail
    }

    const prepared: EquipmentDraft = {
      ...values,
      owner_type: ownerType,
      owner_id: ownerId,
    }

    setValues(prepared)
    if (!validate(prepared)) return
    await onSubmit(prepared)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Remplissez les informations du matériel ci-dessous.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-4">
          <div className="grid gap-2">
            <Label htmlFor="equipment-name">Nom *</Label>
            <Input
              id="equipment-name"
              data-testid="equipment-name"
              value={values.name}
              onChange={(e) => setValues((v) => ({ ...v, name: e.target.value }))}
              placeholder="Ex: Guitare, DI, In-ears…"
            />
            {errors.name ? <p className="text-sm text-destructive">{errors.name}</p> : null}
          </div>

          <div className="grid gap-2">
            <Label>Catégorie *</Label>
            <Select
              value={values.category}
              onValueChange={(value) => setValues((v) => ({ ...v, category: value as EquipmentCategory }))}
            >
              <SelectTrigger data-testid="equipment-category">
                <SelectValue placeholder="Choisir une catégorie" />
              </SelectTrigger>
              <SelectContent>
                {categoryOptions.map((c) => (
                  <SelectItem key={c.value} value={c.value}>
                    {c.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.category ? <p className="text-sm text-destructive">{errors.category}</p> : null}
          </div>

          {canManageShared ? (
            <div className="grid gap-2">
              <Label>Type *</Label>
              <Select
                value={values.owner_type}
                onValueChange={(value) => setValues((v) => ({ ...v, owner_type: value as EquipmentOwnerType }))}
                disabled={isEditing}
              >
                <SelectTrigger data-testid="equipment-owner-type">
                  <SelectValue placeholder="Choisir" />
                </SelectTrigger>
                <SelectContent>
                  {ownerTypeOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {isEditing ? (
                <p className="text-xs text-muted-foreground">Le type est verrouillé après création.</p>
              ) : null}
            </div>
          ) : null}

          <div className="grid gap-2">
            <Label>Stocké chez</Label>
            <Select
              value={values.stored_at_user_id ? values.stored_at_user_id : NONE_VALUE}
              onValueChange={(value) =>
                setValues((v) => ({ ...v, stored_at_user_id: value === NONE_VALUE ? '' : value }))
              }
            >
              <SelectTrigger data-testid="equipment-stored-at">
                <SelectValue placeholder="Choisir" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_VALUE}>—</SelectItem>
                {appUsers.map((u) => (
                  <SelectItem key={u.email} value={u.email}>
                    <div className="flex items-center gap-1.5">
                      {u.color && <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: u.color }} />}
                      <span>{u.name || u.email}</span>
                    </div>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.stored_at_user_id ? <p className="text-sm text-destructive">{errors.stored_at_user_id}</p> : null}
          </div>

          <div className="grid gap-2">
            <Label htmlFor="equipment-serial">Numéro de série</Label>
            <Input
              id="equipment-serial"
              data-testid="equipment-serial"
              value={values.serial_number ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, serial_number: e.target.value }))}
              placeholder="Optionnel"
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="equipment-desc">Description</Label>
            <Textarea
              id="equipment-desc"
              value={values.description ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, description: e.target.value }))}
              placeholder="Modèle, détails…"
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="equipment-notes">Notes</Label>
            <Textarea
              id="equipment-notes"
              value={values.notes ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, notes: e.target.value }))}
              placeholder="Etat, accessoires, etc."
            />
          </div>

          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <p className="font-medium">Actif</p>
              <p className="text-xs text-muted-foreground">Désactivez pour masquer du quotidien.</p>
            </div>
            <Switch
              checked={Boolean(values.is_active)}
              onCheckedChange={(checked) => setValues((v) => ({ ...v, is_active: checked }))}
              data-testid="equipment-is-active"
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Annuler
          </Button>
          <Button onClick={() => void submit()} disabled={isSubmitting} data-testid="equipment-submit">
            {isSubmitting ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
