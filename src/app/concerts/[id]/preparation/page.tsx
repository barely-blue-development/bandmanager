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
import { useConcertPreparationMembers } from '@/hooks/useConcertPreparationMembers'
import { listAppUsers, type AppUser } from '@/lib/app-users'
import { getConcert, type Concert } from '@/lib/concerts'
import { isActiveEquipment, listAllEquipment, type Equipment } from '@/lib/equipment'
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
import { MemberChecklistCard } from './MemberChecklistCard'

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

function LoadingCard() {
  return (
    <Card>
      <CardContent className="py-8 text-center text-muted-foreground">Chargement…</CardContent>
    </Card>
  )
}

export default function ConcertPreparationPage() {
  const { id } = useParams()
  const { appUser, user, isAdmin } = useAuth()
  const currentEmail = appUser?.email ?? user?.email

  const [concert, setConcert] = useState<Concert | null>(null)
  const [equipment, setEquipment] = useState<Equipment[]>([])
  const [associations, setAssociations] = useState<ConcertEquipment[]>([])
  const [preparation, setPreparation] = useState<ConcertPreparation | null>(null)
  const [users, setUsers] = useState<AppUser[]>([])
  // Statuts des membres : lus en parallèle du reste, leur échec reste dans leur bloc (BAR-965).
  const members = useConcertPreparationMembers(id)

  const [isLoading, setIsLoading] = useState(true)
  // Le concert existe, mais le matériel, la préparation ou les membres du groupe sont illisibles.
  const [loadFailed, setLoadFailed] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [isSaving, setIsSaving] = useState(false)
  const [selectedEquipmentId, setSelectedEquipmentId] = useState('')
  const [notes, setNotes] = useState<Record<string, string>>({})

  const usersByEmail = useMemo(() => new Map(users.map((u) => [u.email, u])), [users])
  const equipmentById = useMemo(() => new Map(equipment.map((item) => [item.id, item])), [equipment])
  // On n'associe que du matériel actif : la carte « Associer du matériel » ignore le matériel désactivé.
  const activeEquipment = useMemo(() => equipment.filter(isActiveEquipment), [equipment])

  const availableEquipment = useMemo(() => {
    const existing = new Set(associations.map((row) => row.equipment_id))
    return activeEquipment.filter((item) => !existing.has(item.id))
  }, [associations, activeEquipment])

  useEffect(() => {
    let cancelled = false
    const loadEffect = async () => {
      if (!id) return
      setIsLoading(true)
      setLoadFailed(false)
      // Le concert est lu à part : « Concert introuvable. » ne vient que de lui (BAR-965).
      // Le matériel désactivé est lu aussi, quand la RLS le permet (administrateur, propriétaire
      // du matériel personnel) : une association qui le vise compte toujours dans les compteurs et
      // le statut, sa ligne doit donc rester affichée (BAR-1040).
      const [concertResult, dataResult] = await Promise.allSettled([
        getConcert(id),
        Promise.all([
          listAllEquipment({ includeInactive: true }),
          listConcertEquipment(id),
          getConcertPreparation(id),
          listAppUsers(),
        ]),
      ])
      if (cancelled) return
      if (concertResult.status === 'rejected') {
        console.error('[Préparation] concert illisible', concertResult.reason)
        setConcert(null)
      } else if (dataResult.status === 'rejected') {
        console.error('[Préparation] matériel, préparation ou membres du groupe illisibles', dataResult.reason)
        setLoadFailed(true)
      } else {
        const [items, rows, prep, appUsers] = dataResult.value
        setConcert(concertResult.value)
        setEquipment(items)
        setAssociations(rows)
        setPreparation(prep)
        setUsers(appUsers)
        setNotes((prev) => {
          const next = { ...prev }
          for (const row of rows) {
            if (row.notes) next[row.id] = row.notes
          }
          return next
        })
      }
      setIsLoading(false)
    }
    void loadEffect()

    return () => {
      cancelled = true
    }
  }, [id, reloadKey])

  const summary = useMemo(() => buildPreparationSummary(associations), [associations])
  const derivedStatus = useMemo(() => {
    if (!concert) return 'not_started' as ConcertPreparationStatus
    return computePreparationStatus({ concertDate: concert.date_start, equipment: associations })
  }, [associations, concert])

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

  // Même règle que la RLS de `concert_equipment`. Un matériel illisible (partagé ou d'un autre
  // membre, désactivé) ne peut pas être validé par un membre : la base le refuserait aussi.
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

  if (isLoading) return <LoadingCard />

  if (loadFailed) {
    return (
      <Card data-testid="preparation-load-error">
        <CardContent className="space-y-3 py-8 text-center">
          <p role="alert" className="text-sm text-muted-foreground">
            Impossible de charger la préparation.
          </p>
          <Button variant="outline" className="min-h-11" onClick={() => setReloadKey((key) => key + 1)}>
            Réessayer
          </Button>
        </CardContent>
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

  // La page attend aussi les statuts des membres (lus ou en échec) : leur bloc, au-dessus du
  // matériel, ne s'agrandit pas sous le pouce une fois la page affichée.
  if (members.loadState === 'loading') return <LoadingCard />

  const prepStatus = preparation?.status ?? derivedStatus
  const badge = preparationBadge(prepStatus)
  // Le matériel actif est lisible par tous les membres actifs (RLS) : sans matériel actif, c'est
  // l'inventaire du groupe qui est vide, pas un matériel déjà associé (BAR-1033).
  const isInventoryEmpty = activeEquipment.length === 0

  return (
    <div className="space-y-6" data-testid="concert-preparation">
      <div className="flex items-center justify-between gap-3">
        <Button variant="ghost" asChild className="-ml-2">
          <Link to={`/concerts/${concert.id}`}>
            <ArrowLeft className="h-4 w-4" />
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
          <div className="flex flex-wrap items-center gap-2" data-testid="preparation-summary">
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

      <MemberChecklistCard members={members} currentEmail={currentEmail} />

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center justify-between gap-2 text-base">
            <span>Associer du matériel</span>
            {/* Inventaire vide : pas de bouton grisé à côté du lien vers l'inventaire. */}
            {isInventoryEmpty ? null : (
              <Button
                size="sm"
                onClick={() => void onAddEquipment()}
                disabled={!selectedEquipmentId || isSaving}
                data-testid="preparation-add"
              >
                <PackagePlus className="h-4 w-4" />
                Ajouter
              </Button>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {isInventoryEmpty ? (
            // Le lien sert à tous : un membre y ajoute son matériel personnel, un administrateur
            // le matériel partagé.
            <>
              <p className="text-sm text-muted-foreground">Aucun matériel actif dans l'inventaire.</p>
              <Button variant="outline" asChild className="min-h-11 w-full sm:w-auto">
                <Link to="/equipment" data-testid="preparation-inventory-link">
                  <PackagePlus className="h-4 w-4" aria-hidden="true" />
                  Ajouter du matériel
                </Link>
              </Button>
            </>
          ) : availableEquipment.length === 0 ? (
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
            // Aucune ligne sautée : chaque association compte dans les compteurs et le statut (BAR-1040).
            // Un matériel illisible est forcément désactivé : tout membre lit le matériel actif (RLS)
            // et supprimer un matériel supprime ses associations (ON DELETE CASCADE).
            const item = equipmentById.get(row.equipment_id)
            const isInactive = !item || !isActiveEquipment(item)
            const canEdit = canValidate(row)
            const status = row.status ?? 'pending'

            return (
              <Card key={row.id} data-testid="preparation-item">
                <CardContent className="space-y-4 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold">{item?.name ?? "Matériel retiré de l'inventaire"}</p>
                        {isInactive ? (
                          <Badge variant="outline" data-testid="preparation-item-inactive">
                            Désactivé
                          </Badge>
                        ) : null}
                      </div>
                      {item ? (
                        <p className="text-sm text-muted-foreground">
                          {ownerLabel(item, usersByEmail)} · Stocké: {storedAtLabel(item, usersByEmail)}
                        </p>
                      ) : isAdmin ? null : (
                        // Le membre ne peut ni le valider ni le retirer : il sait vers qui se tourner.
                        <p className="text-sm text-muted-foreground">
                          Seul un administrateur peut le retirer du concert.
                        </p>
                      )}
                    </div>
                    {isAdmin ? (
                      <Button
                        variant="outline"
                        size="icon"
                        onClick={() => void onRemove(row)}
                        aria-label="Retirer du concert"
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
                      <CheckCircle2 className="h-4 w-4" />
                      Prêt
                    </Button>
                    <Button
                      size="sm"
                      variant={status === 'issue' ? 'default' : 'outline'}
                      onClick={() => void onUpdateStatus(row, 'issue')}
                      disabled={!canEdit || isSaving}
                      data-testid="preparation-status-issue"
                    >
                      <AlertTriangle className="h-4 w-4" />
                      Problème
                    </Button>
                    <Button
                      size="sm"
                      variant={status === 'missing' ? 'default' : 'outline'}
                      onClick={() => void onUpdateStatus(row, 'missing')}
                      disabled={!canEdit || isSaving}
                      data-testid="preparation-status-missing"
                    >
                      <Ban className="h-4 w-4" />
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
