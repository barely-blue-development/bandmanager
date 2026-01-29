import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus, Package, Users2, Home, Share2 } from 'lucide-react'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { useAuth } from '@/contexts/AuthContext'
import { listAppUsers, type AppUser } from '@/lib/app-users'
import { createEquipment, deleteEquipment, listEquipment, updateEquipment, type Equipment } from '@/lib/equipment'
import { EquipmentFormDialog, type EquipmentDraft } from './EquipmentFormDialog'

type ViewKey = 'mine' | 'group' | 'home'

const viewOptions: Array<{ key: ViewKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'mine', label: 'Mon matériel', icon: Package },
  { key: 'group', label: 'Matériel du groupe', icon: Share2 },
  { key: 'home', label: 'Chez moi', icon: Home },
]

function badgeLabel(row: Equipment, usersByEmail: Map<string, AppUser>) {
  if (row.owner_type === 'shared') return 'Groupe'
  const ownerEmail = row.owner_id ?? ''
  const owner = ownerEmail ? usersByEmail.get(ownerEmail) : null
  return owner?.name || ownerEmail || 'Personnel'
}

function storedAtLabel(row: Equipment, usersByEmail: Map<string, AppUser>) {
  const email = row.stored_at_user_id
  if (!email) return '—'
  return usersByEmail.get(email)?.name || email
}

export function EquipmentInventoryPage() {
  const { appUser, user, isAdmin } = useAuth()
  const currentEmail = appUser?.email ?? user?.email

  const [view, setView] = useState<ViewKey>('mine')
  const [includeInactive, setIncludeInactive] = useState(false)

  const [rows, setRows] = useState<Equipment[]>([])
  const [users, setUsers] = useState<AppUser[]>([])
  const usersByEmail = useMemo(() => new Map(users.map((u) => [u.email, u])), [users])

  const [isLoading, setIsLoading] = useState(true)
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [editing, setEditing] = useState<Equipment | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  const load = async () => {
    if (!currentEmail) return
    try {
      setIsLoading(true)
      const [equipment, appUsers] = await Promise.all([
        listEquipment({ view, currentEmail, includeInactive }),
        listAppUsers(),
      ])
      setRows(equipment)
      setUsers(appUsers)
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, includeInactive, currentEmail])

  const submitEquipment = async (draft: EquipmentDraft) => {
    if (!currentEmail) return

    setIsSaving(true)
    try {
      const normalized = {
        ...draft,
        owner_id: draft.owner_id ? draft.owner_id : null,
        stored_at_user_id: draft.stored_at_user_id ? draft.stored_at_user_id : null,
        photo_url: draft.photo_url ? draft.photo_url : null,
        description: draft.description ? draft.description : null,
        serial_number: draft.serial_number ? draft.serial_number : null,
        notes: draft.notes ? draft.notes : null,
      }

      if (editing) {
        await updateEquipment(editing.id, normalized)
        toast({ title: 'Matériel mis à jour' })
        setEditing(null)
      } else {
        await createEquipment({
          ...normalized,
          owner_type: isAdmin ? normalized.owner_type : 'personal',
          owner_id: isAdmin
            ? (normalized.owner_type === 'shared'
                ? null
                : (normalized.owner_id ?? currentEmail))
            : currentEmail,
          stored_at_user_id: normalized.stored_at_user_id ?? currentEmail,
        })
        toast({ title: 'Matériel ajouté' })
        setIsCreateOpen(false)
      }

      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSaving(false)
    }
  }

  const onDelete = async (row: Equipment) => {
    if (!window.confirm(`Supprimer “${row.name}” ?`)) return
    try {
      await deleteEquipment(row.id)
      toast({ title: 'Matériel supprimé' })
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const canEditRow = (row: Equipment) => {
    if (!currentEmail) return false
    if (row.owner_type === 'shared') return Boolean(isAdmin)
    return (row.owner_id ?? '') === currentEmail
  }

  if (!currentEmail) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground">Email utilisateur introuvable.</CardContent>
      </Card>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Matériel</h1>
          <p className="text-muted-foreground">Inventaire et localisation</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" asChild>
            <Link to="/equipment/distribution" data-testid="equipment-distribution-link">
              <Users2 className="mr-2 h-4 w-4" />
              Répartition
            </Link>
          </Button>
          <Button onClick={() => setIsCreateOpen(true)} data-testid="equipment-add">
            <Plus className="mr-2 h-4 w-4" />
            Ajouter
          </Button>
        </div>
      </div>

      <div className="flex gap-2">
        {viewOptions.map(({ key, label, icon: Icon }) => (
          <Button
            key={key}
            variant={view === key ? 'default' : 'outline'}
            className="flex-1"
            onClick={() => setView(key)}
            data-testid={`equipment-view-${key}`}
          >
            <Icon className="mr-2 h-4 w-4" />
            {label}
          </Button>
        ))}
      </div>

      <div className="flex items-center gap-3">
        <Switch id="equipment-include-inactive" checked={includeInactive} onCheckedChange={setIncludeInactive} />
        <Label htmlFor="equipment-include-inactive">Inclure inactifs</Label>
      </div>

      {isLoading ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">Chargement…</CardContent>
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Package className="h-4 w-4" />
              Aucun matériel
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">Ajoutez vos instruments, câbles, in-ears et autres équipements.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-3">
          {rows.map((row) => (
            <Card key={row.id} data-testid="equipment-card">
              <CardContent className="flex items-start justify-between gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <Link to={`/equipment/${row.id}`} className="truncate font-semibold hover:underline">
                    {row.name}
                  </Link>
                  <p className="truncate text-sm text-muted-foreground">
                    {badgeLabel(row, usersByEmail)} · Stocké: {storedAtLabel(row, usersByEmail)}
                  </p>
                </div>

                {canEditRow(row) ? (
                  <div className="flex shrink-0 items-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => setEditing(row)} data-testid="equipment-edit">
                      Modifier
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void onDelete(row)}
                      data-testid="equipment-delete"
                    >
                      Supprimer
                    </Button>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <EquipmentFormDialog
        open={isCreateOpen || !!editing}
        onOpenChange={(open) => {
          if (!open) {
            setIsCreateOpen(false)
            setEditing(null)
          }
        }}
        initial={editing ?? undefined}
        currentEmail={currentEmail}
        appUsers={users}
        canManageShared={isAdmin}
        onSubmit={submitEquipment}
        isSubmitting={isSaving}
      />
    </div>
  )
}
