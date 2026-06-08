import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { format, parseISO } from 'date-fns'
import { fr } from 'date-fns/locale'
import { ArrowLeft, CheckCircle2, AlertTriangle, Ban, PackagePlus, Trash2 } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useAuth } from '@/contexts/AuthContext'
import { toast } from '@/hooks/use-toast'
import { listAppUsers, type AppUser } from '@/lib/app-users'
import {
  listConcertPreparationMemberStatuses,
  setConcertPreparationMemberChecklistStatus,
  type ConcertPreparationMemberChecklistStatus,
} from '@/lib/concert-preparation-members'
import { getConcert, type Concert } from '@/lib/concerts'
import { listAllEquipment, type Equipment } from '@/lib/equipment'
import {
  buildPreparationSummary,
  computePreparationStatus,
  deleteConcertEquipment,
  getConcertPreparation,
  listConcertEquipment,
  upsertConcertEquipment,
  updateConcertEquipment,
  upsertConcertPreparation,
  type ConcertEquipment,
  type ConcertPreparation,
  type ConcertPreparationStatus,
} from '@/lib/concert-preparation'

const statusLabels: Record<ConcertPreparationStatus, string> = {
  not_started: 'Préparation non démarrée',
  in_progress: 'Préparation en cours',
  completed: 'Préparation complète',
  overdue: 'Préparation en retard',
}

function preparationBadge(status: ConcertPreparationStatus) {
  switch (status) {
    case 'completed':
      return { variant: 'default' as const, className: 'bg-emerald-600 text-white' }
    case 'overdue':
      return { variant: 'destructive' as const, className: '' }
    case 'in_progress':
      return { variant: 'default' as const, className: 'bg-amber-500 text-white' }
    default:
      return { variant: 'secondary' as const, className: '' }
  }
}

function formatDate(iso: string) {
  try {
    return format(parseISO(iso), "EEE d MMM yyyy '·' HH:mm", { locale: fr })
  } catch {
    return iso
  }
}

function formatChecklistDate(iso: string | null) {
  if (!iso) return null

  try {
    return format(parseISO(iso), "d MMM 'à' HH:mm", { locale: fr })
  } catch {
    return iso
  }
}

function ownerLabel(row: Equipment, usersByEmail: Map<string, AppUser>) {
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

export default function ConcertPreparationPage() {
  const { id } = useParams()
  const { appUser, user, isAdmin } = useAuth()
  const currentEmail = appUser?.email ?? user?.email

  const [concert, setConcert] = useState<Concert | null>(null)
  const [equipment, setEquipment] = useState<Equipment[]>([])
  const [associations, setAssociations] = useState<ConcertEquipment[]>([])
  const [preparation, setPreparation] = useState<ConcertPreparation | null>(null)
  const [memberStatuses, setMemberStatuses] = useState<ConcertPreparationMemberChecklistStatus[]>([])
  const [users, setUsers] = useState<AppUser[]>([])

  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [isSavingChecklistStatus, setIsSavingChecklistStatus] = useState(false)
  const [selectedEquipmentId, setSelectedEquipmentId] = useState('')
  const [notes, setNotes] = useState<Record<string, string>>({})

  const usersByEmail = useMemo(() => new Map(users.map((u) => [u.email, u])), [users])
  const equipmentById = useMemo(() => new Map(equipment.map((item) => [item.id, item])), [equipment])

  const availableEquipment = useMemo(() => {
    const existing = new Set(associations.map((row) => row.equipment_id))
    return equipment.filter((item) => !existing.has(item.id))
  }, [associations, equipment])



  useEffect(() => {
    let cancelled = false
    const loadEffect = async () => {
      if (!id) return
      try {
        if (!cancelled) setIsLoading(true)
        const [c, items, rows, prep, appUsers] = await Promise.all([
          getConcert(id),
          listAllEquipment(),
          listConcertEquipment(id),
          getConcertPreparation(id),
          listAppUsers(),
        ])
        const statuses = await listConcertPreparationMemberStatuses(id)
        if (cancelled) return
        setConcert(c)
        setEquipment(items)
        setAssociations(rows)
        setPreparation(prep)
        setMemberStatuses(statuses)
        setUsers(appUsers)
        setNotes((prev) => {
          const next = { ...prev }
          for (const row of rows) {
            if (row.notes) next[row.id] = row.notes
          }
          return next
        })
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

  const summary = useMemo(() => buildPreparationSummary(associations), [associations])
  const currentMemberStatus = useMemo(
    () => memberStatuses.find((status) => status.memberEmail === currentEmail) ?? null,
    [currentEmail, memberStatuses]
  )
  const completedMembersCount = useMemo(
    () => memberStatuses.filter((status) => status.isCompleted).length,
    [memberStatuses]
  )
  const derivedStatus = useMemo(() => {
    if (!concert) return 'not_started' as ConcertPreparationStatus
    return computePreparationStatus({ concertDate: concert.date_start, equipment: associations })
  }, [associations, concert])

  const upsertMemberStatus = (nextStatus: ConcertPreparationMemberChecklistStatus) => {
    setMemberStatuses((previous) => {
      const existingIndex = previous.findIndex((item) => item.memberEmail === nextStatus.memberEmail)
      if (existingIndex < 0) {
        return [...previous, nextStatus]
      }

      const next = [...previous]
      next[existingIndex] = nextStatus
      return next
    })
  }

  const syncPreparationStatus = async (nextAssociations: ConcertEquipment[]) => {
    if (!concert || !id) return
    const status = computePreparationStatus({ concertDate: concert.date_start, equipment: nextAssociations })
    const completedAt = status === 'completed' ? new Date().toISOString() : null
    const updated = await upsertConcertPreparation({
      concert_id: id,
      status,
      completed_at: completedAt,
    })
    setPreparation(updated)
  }

  const canValidate = (row: ConcertEquipment) => {
    if (!currentEmail) return false
    if (isAdmin) return true
    const item = equipmentById.get(row.equipment_id)
    if (!item) return false
    if (item.owner_type === 'personal') return item.owner_id === currentEmail
    return item.stored_at_user_id === currentEmail
  }

  const onAddEquipment = async () => {
    if (!id || !selectedEquipmentId) return
    setIsSaving(true)
    try {
      const created = await upsertConcertEquipment({
        concert_id: id,
        equipment_id: selectedEquipmentId,
        is_required: true,
        status: 'pending',
        checked_by: null,
        checked_at: null,
        notes: null,
      })
      const nextRows = [created, ...associations]
      setAssociations(nextRows)
      setSelectedEquipmentId('')
      await syncPreparationStatus(nextRows)
      toast({ title: 'Matériel ajouté au concert' })
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSaving(false)
    }
  }

  const onRemove = async (row: ConcertEquipment) => {
    if (!window.confirm('Retirer ce matériel du concert ?')) return
    try {
      await deleteConcertEquipment(row.id)
      const nextRows = associations.filter((item) => item.id !== row.id)
      setAssociations(nextRows)
      await syncPreparationStatus(nextRows)
      toast({ title: 'Matériel retiré' })
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    }
  }

  const onUpdateStatus = async (row: ConcertEquipment, status: 'ready' | 'missing' | 'issue' | 'pending') => {
    if (!currentEmail) return
    setIsSaving(true)
    try {
      const patch = {
        status,
        checked_by: status === 'pending' ? null : currentEmail,
        checked_at: status === 'pending' ? null : new Date().toISOString(),
      }
      const updated = await updateConcertEquipment(row.id, patch)
      const nextRows = associations.map((item) => (item.id === row.id ? updated : item))
      setAssociations(nextRows)
      await syncPreparationStatus(nextRows)
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSaving(false)
    }
  }

  const onSaveNote = async (row: ConcertEquipment) => {
    setIsSaving(true)
    try {
      const updated = await updateConcertEquipment(row.id, {
        notes: notes[row.id]?.trim() ? notes[row.id] : null,
      })
      const nextRows = associations.map((item) => (item.id === row.id ? updated : item))
      setAssociations(nextRows)
      toast({ title: 'Note mise à jour' })
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSaving(false)
    }
  }

  const onSetChecklistCompleted = async (isCompleted: boolean) => {
    if (!id) return

    setIsSavingChecklistStatus(true)
    try {
      const nextStatus = await setConcertPreparationMemberChecklistStatus(id, isCompleted)
      upsertMemberStatus(nextStatus)
      toast({
        title: isCompleted ? 'Checklist marquée comme remplie' : 'Checklist remise en attente',
      })
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSavingChecklistStatus(false)
    }
  }

  if (isLoading) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground">Chargement…</CardContent>
      </Card>
    )
  }

  if (!concert) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground">Concert introuvable.</CardContent>
      </Card>
    )
  }

  const prepStatus = preparation?.status ?? derivedStatus
  const badge = preparationBadge(prepStatus)

  return (
    <div className="space-y-6" data-testid="concert-preparation">
      <div className="flex items-center justify-between gap-3">
        <Button variant="ghost" asChild className="-ml-2">
          <Link to={`/concerts/${concert.id}`}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            Retour
          </Link>
        </Button>
        <Badge variant={badge.variant} className={badge.className} data-testid="preparation-status-badge">
          {statusLabels[prepStatus]}
        </Badge>
      </div>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <span className="truncate">Préparation du concert</span>
            <span className="text-sm text-muted-foreground">{formatDate(concert.date_start)}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md border px-2 py-1">Obligatoires: {summary.requiredCount}</span>
            <span className="rounded-md border px-2 py-1 text-emerald-600">Prêts: {summary.readyCount}</span>
            <span className="rounded-md border px-2 py-1 text-amber-600">En attente: {summary.pendingCount}</span>
            <span className="rounded-md border px-2 py-1 text-destructive">Alertes: {summary.missingCount + summary.issueCount}</span>
          </div>
          <p className="text-muted-foreground">
            Chaque musicien valide son matériel personnel ou le matériel partagé qu'il a chez lui.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Checklist des membres</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="rounded-md border px-2 py-1">Membres: {memberStatuses.length}</span>
            <span className="rounded-md border px-2 py-1 text-emerald-600">Checklist validée: {completedMembersCount}</span>
            <span className="rounded-md border px-2 py-1 text-amber-600">
              En attente: {Math.max(memberStatuses.length - completedMembersCount, 0)}
            </span>
          </div>

          {currentEmail ? (
            <div className="rounded-lg border p-4">
              <p className="font-medium">Votre validation</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Quand vous avez fini votre vérification, marquez votre checklist comme remplie pour arrêter les rappels push.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  onClick={() => void onSetChecklistCompleted(true)}
                  disabled={isSavingChecklistStatus || currentMemberStatus?.isCompleted}
                >
                  J&apos;ai rempli ma checklist
                </Button>
                <Button
                  variant="outline"
                  onClick={() => void onSetChecklistCompleted(false)}
                  disabled={isSavingChecklistStatus || !currentMemberStatus?.isCompleted}
                >
                  Remettre en attente
                </Button>
              </div>
              {currentMemberStatus?.completedAt ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  Validée le {formatChecklistDate(currentMemberStatus.completedAt)}.
                </p>
              ) : null}
            </div>
          ) : null}

          <div className="space-y-2">
            {memberStatuses.map((status) => (
              <div key={status.memberEmail} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{status.memberName || status.memberEmail}</p>
                  <p className="truncate text-muted-foreground">{status.memberEmail}</p>
                </div>
                <div className="flex items-center gap-2">
                  {status.completedAt ? (
                    <span className="hidden text-xs text-muted-foreground sm:inline">{formatChecklistDate(status.completedAt)}</span>
                  ) : null}
                  <Badge variant={status.isCompleted ? 'default' : 'secondary'} className={status.isCompleted ? 'bg-emerald-600 text-white' : ''}>
                    {status.isCompleted ? 'Remplie' : 'En attente'}
                  </Badge>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center justify-between gap-2 text-base">
            <span>Associer du matériel</span>
            <Button
              size="sm"
              onClick={() => void onAddEquipment()}
              disabled={!selectedEquipmentId || isSaving}
              data-testid="preparation-add"
            >
              <PackagePlus className="mr-2 h-4 w-4" />
              Ajouter
            </Button>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {availableEquipment.length === 0 ? (
            <p className="text-sm text-muted-foreground">Tout le matériel actif est déjà associé.</p>
          ) : (
            <Select value={selectedEquipmentId} onValueChange={setSelectedEquipmentId}>
              <SelectTrigger data-testid="preparation-equipment-select">
                <SelectValue placeholder="Choisir un équipement" />
              </SelectTrigger>
              <SelectContent>
                {availableEquipment.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </CardContent>
      </Card>

      <div className="space-y-3">
        {associations.length === 0 ? (
          <Card>
            <CardContent className="py-6 text-sm text-muted-foreground">Aucun matériel associé à ce concert.</CardContent>
          </Card>
        ) : (
          associations.map((row) => {
            const item = equipmentById.get(row.equipment_id)
            if (!item) return null
            const canEdit = canValidate(row)
            const status = row.status ?? 'pending'

            return (
              <Card key={row.id} data-testid="preparation-item">
                <CardContent className="space-y-4 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">{item.name}</p>
                      <p className="text-sm text-muted-foreground">
                        {ownerLabel(item, usersByEmail)} · Stocké: {storedAtLabel(item, usersByEmail)}
                      </p>
                    </div>
                    {isAdmin ? (
                      <Button
                        variant="outline"
                        size="icon"
                        onClick={() => void onRemove(row)}
                        data-testid="preparation-remove"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant={status === 'ready' ? 'default' : 'outline'}
                      onClick={() => void onUpdateStatus(row, 'ready')}
                      disabled={!canEdit || isSaving}
                      data-testid="preparation-status-ready"
                    >
                      <CheckCircle2 className="mr-2 h-4 w-4" />
                      Prêt
                    </Button>
                    <Button
                      size="sm"
                      variant={status === 'issue' ? 'default' : 'outline'}
                      onClick={() => void onUpdateStatus(row, 'issue')}
                      disabled={!canEdit || isSaving}
                      data-testid="preparation-status-issue"
                    >
                      <AlertTriangle className="mr-2 h-4 w-4" />
                      Problème
                    </Button>
                    <Button
                      size="sm"
                      variant={status === 'missing' ? 'default' : 'outline'}
                      onClick={() => void onUpdateStatus(row, 'missing')}
                      disabled={!canEdit || isSaving}
                      data-testid="preparation-status-missing"
                    >
                      <Ban className="mr-2 h-4 w-4" />
                      Manquant
                    </Button>
                    <Button
                      size="sm"
                      variant={status === 'pending' ? 'default' : 'outline'}
                      onClick={() => void onUpdateStatus(row, 'pending')}
                      disabled={!canEdit || isSaving}
                      data-testid="preparation-status-pending"
                    >
                      En attente
                    </Button>

                    {canEdit ? null : (
                      <Badge variant="secondary" className="ml-auto">
                        Validation restreinte
                      </Badge>
                    )}
                  </div>

                  <div className="space-y-2">
                    <Textarea
                      value={notes[row.id] ?? ''}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [row.id]: e.target.value }))}
                      placeholder="Notes (optionnel)"
                      rows={3}
                      disabled={!canEdit || isSaving}
                      data-testid="preparation-note"
                    />
                    <div className="flex justify-end">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void onSaveNote(row)}
                        disabled={!canEdit || isSaving}
                        data-testid="preparation-note-save"
                      >
                        Enregistrer la note
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            )
          })
        )}
      </div>
    </div>
  )
}
