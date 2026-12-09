import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Package } from 'lucide-react'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { toast } from '@/hooks/use-toast'
import { useAuth } from '@/contexts/AuthContext'
import { listAppUsers, type AppUser } from '@/lib/app-users'
import { deleteEquipment, getEquipment, updateEquipment, type Equipment } from '@/lib/equipment'
import { EquipmentFormDialog, type EquipmentDraft } from '../EquipmentFormDialog'

function labelForUser(email: string | null | undefined, usersByEmail: Map<string, AppUser>) {
  if (!email) return '—'
  const user = usersByEmail.get(email)
  if (user?.color) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: user.color }} />
        <span>{user.name || email}</span>
      </span>
    )
  }
  return user?.name || email
}

export default function EquipmentDetailPage() {
  const { id } = useParams()
  const nav = useNavigate()
  const { appUser, user, isAdmin } = useAuth()
  const currentEmail = appUser?.email ?? user?.email

  const [isLoading, setIsLoading] = useState(true)
  const [item, setItem] = useState<Equipment | null>(null)
  const [users, setUsers] = useState<AppUser[]>([])
  const usersByEmail = useMemo(() => new Map(users.map((u) => [u.email, u])), [users])

  const [isEditOpen, setIsEditOpen] = useState(false)
  const [isSaving, setIsSaving] = useState(false)

  const canEdit = useMemo(() => {
    if (!item || !currentEmail) return false
    if (item.owner_type === 'shared') return isAdmin
    return item.owner_id === currentEmail
  }, [item, currentEmail, isAdmin])

  const load = async (silent = false) => {
    if (!id) return
    try {
      if (!silent) setIsLoading(true)
      const [equipment, appUsers] = await Promise.all([getEquipment(id), listAppUsers()])
      setItem(equipment)
      setUsers(appUsers)
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    const loadEffect = async () => {
      if (!id) return
      try {
        if (!cancelled) setIsLoading(true)
        const [equipment, appUsers] = await Promise.all([getEquipment(id), listAppUsers()])
        if (cancelled) return
        setItem(equipment)
        setUsers(appUsers)
      } catch (e) {
        if (cancelled) return
        toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }
    void loadEffect()
    return () => {
      cancelled = true
    }
  }, [id])

  const submit = async (draft: EquipmentDraft) => {
    if (!id) return
    setIsSaving(true)
    try {
      await updateEquipment(id, {
        ...draft,
        owner_id: draft.owner_id ? draft.owner_id : null,
        stored_at_user_id: draft.stored_at_user_id ? draft.stored_at_user_id : null,
        photo_url: draft.photo_url ? draft.photo_url : null,
        description: draft.description ? draft.description : null,
        serial_number: draft.serial_number ? draft.serial_number : null,
        notes: draft.notes ? draft.notes : null,
      })
      toast({ title: 'Matériel mis à jour' })
      setIsEditOpen(false)
      await load()
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSaving(false)
    }
  }

  const onDelete = async () => {
    if (!id || !item) return
    if (!window.confirm(`Supprimer “${item.name}” ?`)) return
    try {
      await deleteEquipment(id)
      toast({ title: 'Matériel supprimé' })
      nav('/equipment')
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <Button variant="outline" asChild>
          <Link to="/equipment" data-testid="equipment-detail-back">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Retour
          </Link>
        </Button>
        {canEdit ? (
          <div className="flex items-center gap-2">
            <Button onClick={() => setIsEditOpen(true)} data-testid="equipment-detail-edit">Modifier</Button>
            <Button variant="outline" onClick={() => void onDelete()} data-testid="equipment-detail-delete">
              Supprimer
            </Button>
          </div>
        ) : null}
      </div>

      {isLoading ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">Chargement…</CardContent>
        </Card>
      ) : !item ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">Introuvable.</CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Package className="h-4 w-4" />
              {item.name}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="text-sm text-muted-foreground">
              Type: {item.owner_type === 'shared' ? 'Groupe' : 'Personnel'}
            </p>
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <span>Propriétaire:</span>
              {labelForUser(item.owner_id, usersByEmail)}
            </p>
            {item.owner_type === 'shared' || item.owner_id !== item.stored_at_user_id ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <span>Stocké chez:</span>
                {labelForUser(item.stored_at_user_id, usersByEmail)}
              </p>
            ) : null}
            {item.description ? <p className="text-sm">{item.description}</p> : null}
            {(item as unknown as { serial_number?: string | null }).serial_number ? (
              <p className="text-sm text-muted-foreground">
                Série: {(item as unknown as { serial_number?: string | null }).serial_number}
              </p>
            ) : null}
            {item.notes ? <p className="text-sm text-muted-foreground">Notes: {item.notes}</p> : null}
          </CardContent>
        </Card>
      )}

      {item && currentEmail ? (
        <EquipmentFormDialog
          open={isEditOpen}
          onOpenChange={setIsEditOpen}
          initial={item}
          currentEmail={currentEmail}
          appUsers={users}
          canManageShared={isAdmin}
          onSubmit={submit}
          isSubmitting={isSaving}
        />
      ) : null}
    </div>
  )
}
