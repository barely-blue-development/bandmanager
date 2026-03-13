import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Plus, Package, Users2, Home, Share2, GripVertical, ChevronDown, ChevronRight } from 'lucide-react'

import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { toast } from '@/hooks/use-toast'
import { useAuth } from '@/contexts/AuthContext'
import { listAppUsers, type AppUser } from '@/lib/app-users'
import {
  createEquipment,
  listEquipment,
  updateEquipment,
  updateEquipmentOrder,
  type Equipment,
  type EquipmentCategory,
} from '@/lib/equipment'
import { EquipmentFormDialog, type EquipmentDraft } from './EquipmentFormDialog'

const categoryConfig: Array<{ value: EquipmentCategory; label: string }> = [
  { value: 'instrument', label: 'Instruments' },
  { value: 'amplification', label: 'Amplification' },
  { value: 'cable', label: 'Câbles' },
  { value: 'accessoire', label: 'Accessoires' },
  { value: 'pedale', label: "Pédales d'effet" },
  { value: 'in-ears', label: 'In-ears' },
  { value: 'technique', label: 'Technique' },
  { value: 'autre', label: 'Autre' },
]

const categoryLabels: Record<string, string> = Object.fromEntries(
  categoryConfig.map((c) => [c.value, c.label]),
)

type ViewKey = 'mine' | 'group' | 'home'

const viewOptions: Array<{ key: ViewKey; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { key: 'mine', label: 'Perso', icon: Package },
  { key: 'group', label: 'Groupe', icon: Share2 },
  { key: 'home', label: 'Chez moi', icon: Home },
]

function badgeLabel(row: Equipment, usersByEmail: Map<string, AppUser>) {
  if (row.owner_type === 'shared') return 'Groupe'
  const ownerEmail = row.owner_id ?? ''
  const owner = ownerEmail ? usersByEmail.get(ownerEmail) : null

  if (owner?.color) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: owner.color }} />
        <span>{owner.name || ownerEmail}</span>
      </span>
    )
  }

  return owner?.name || ownerEmail || 'Personnel'
}

function storedAtLabel(row: Equipment, usersByEmail: Map<string, AppUser>) {
  const email = row.stored_at_user_id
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

// ─── Carte draggable individuelle ───────────────────────────────────────────

function SortableEquipmentCard({
  row,
  usersByEmail,
}: {
  row: Equipment
  usersByEmail: Map<string, AppUser>
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: row.id })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
    zIndex: isDragging ? 10 : undefined,
  }

  return (
    <div ref={setNodeRef} style={style}>
      <Card data-testid="equipment-card">
        <CardContent className="flex items-center gap-3 p-4">
          {/* Poignée de drag */}
          <button
            {...attributes}
            {...listeners}
            className="cursor-grab touch-none text-muted-foreground hover:text-foreground active:cursor-grabbing"
            aria-label="Réordonner"
            tabIndex={-1}
          >
            <GripVertical className="h-5 w-5" />
          </button>

          {/* Contenu */}
          <div className="min-w-0 flex-1">
            <Link
              to={`/equipment/${row.id}`}
              className="truncate font-semibold hover:underline"
              data-testid="equipment-card-name"
            >
              {row.name}
            </Link>
            <div className="flex items-center gap-1.5 truncate text-sm text-muted-foreground">
              {badgeLabel(row, usersByEmail)}
              {row.owner_type === 'shared' || row.owner_id !== row.stored_at_user_id ? (
                <>
                  <span>·</span>
                  <span>Stocké:</span>
                  {storedAtLabel(row, usersByEmail)}
                </>
              ) : null}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

// ─── Page principale ─────────────────────────────────────────────────────────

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
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(new Set())

  const toggleCategory = (cat: string) => {
    setCollapsedCategories((prev) => {
      const next = new Set(prev)
      if (next.has(cat)) next.delete(cat)
      else next.add(cat)
      return next
    })
  }

  // Group rows by category, preserving category order from categoryConfig
  const groupedRows = useMemo(() => {
    const groups: Array<{ category: string; label: string; items: Equipment[] }> = []
    const byCategory = new Map<string, Equipment[]>()

    for (const row of rows) {
      const cat = row.category ?? 'autre'
      if (!byCategory.has(cat)) byCategory.set(cat, [])
      byCategory.get(cat)!.push(row)
    }

    // Follow the order defined in categoryConfig
    for (const { value, label } of categoryConfig) {
      const items = byCategory.get(value)
      if (items && items.length > 0) {
        groups.push({ category: value, label, items })
      }
    }

    // Any category not in config (shouldn't happen but just in case)
    for (const [cat, items] of byCategory) {
      if (!categoryConfig.some((c) => c.value === cat)) {
        groups.push({ category: cat, label: categoryLabels[cat] ?? cat, items })
      }
    }

    return groups
  }, [rows])

  const load = async (silent = false) => {
    if (!currentEmail) return
    try {
      if (!silent) setIsLoading(true)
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
    // If auth is not ready yet, don't start loading — avoid infinite spinner.
    if (!currentEmail) {
      setIsLoading(false)
      return
    }

    let cancelled = false
    const loadEffect = async () => {
      try {
        if (!cancelled) setIsLoading(true)
        const [equipment, appUsers] = await Promise.all([
          listEquipment({ view, currentEmail, includeInactive }),
          listAppUsers(),
        ])
        if (cancelled) return
        setRows(equipment)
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, includeInactive, currentEmail])


  // ─── Drag & drop ──────────────────────────────────────────────────────────

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event
    if (!over || active.id === over.id) return

    const oldIndex = rows.findIndex((r) => r.id === active.id)
    const newIndex = rows.findIndex((r) => r.id === over.id)
    if (oldIndex === -1 || newIndex === -1) return

    const reordered = arrayMove(rows, oldIndex, newIndex)
    setRows(reordered) // mise à jour locale immédiate (optimiste)

    try {
      await updateEquipmentOrder(reordered.map((r) => r.id))
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
      // En cas d'erreur, on recharge l'ordre depuis le serveur
      await load(true)
    }
  }

  // ─── Submit équipement ────────────────────────────────────────────────────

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

  // ─── Rendu ────────────────────────────────────────────────────────────────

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
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={rows.map((r) => r.id)} strategy={verticalListSortingStrategy}>
            <div className="space-y-4">
              {groupedRows.map(({ category, label, items }) => {
                const isCollapsed = collapsedCategories.has(category)
                return (
                  <section key={category} className="space-y-2">
                    <div
                      className="flex items-center gap-2 cursor-pointer select-none hover:opacity-80 transition-opacity"
                      onClick={() => toggleCategory(category)}
                    >
                      {isCollapsed ? (
                        <ChevronRight className="h-5 w-5 text-muted-foreground transition-transform" />
                      ) : (
                        <ChevronDown className="h-5 w-5 text-muted-foreground transition-transform" />
                      )}
                      <h2 className="text-base font-semibold tracking-tight">{label}</h2>
                      <Badge variant="secondary" className="ml-auto">
                        {items.length}
                      </Badge>
                    </div>

                    {!isCollapsed && (
                      <div className="grid gap-2 pl-1">
                        {items.map((row) => (
                          <SortableEquipmentCard key={row.id} row={row} usersByEmail={usersByEmail} />
                        ))}
                      </div>
                    )}
                  </section>
                )
              })}
            </div>
          </SortableContext>
        </DndContext>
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
