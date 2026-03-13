import { useCallback, useEffect, useState } from 'react'
import { GripVertical, Pencil, Plus, Trash2, X, Check } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from '@/hooks/use-toast'
import {
    listContactRoles,
    createContactRole,
    updateContactRole,
    deleteContactRole,
    updateContactRolesOrder,
    type ContactRole,
} from '@/lib/contact-roles'
import {
    DndContext,
    closestCenter,
    KeyboardSensor,
    PointerSensor,
    useSensor,
    useSensors,
    DragEndEvent,
} from '@dnd-kit/core'
import {
    arrayMove,
    SortableContext,
    sortableKeyboardCoordinates,
    verticalListSortingStrategy,
    useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'

// Composant interne pour utiliser le hook useSortable sur chaque élément
function SortableRoleItem({
    role,
    isEditing,
    editingLabel,
    setEditingLabel,
    onSaveEdit,
    onCancelEdit,
    onStartEdit,
    onDelete,
}: {
    role: ContactRole
    isEditing: boolean
    editingLabel: string
    setEditingLabel: (v: string) => void
    onSaveEdit: () => void
    onCancelEdit: () => void
    onStartEdit: () => void
    onDelete: () => void
}) {
    const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: role.id })

    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
        zIndex: isDragging ? 10 : 1,
        position: isDragging ? 'relative' : 'static',
    } as React.CSSProperties

    return (
        <div
            ref={setNodeRef}
            style={style}
            className="flex items-center gap-2 rounded-md border bg-background px-3 py-2 transition-colors hover:bg-accent/50"
        >
            <div
                {...attributes}
                {...listeners}
                // Si on édite l'item, on désactive le drag pour ne pas causer des problèmes avec les clics.
                className={`cursor-grab active:cursor-grabbing p-1 -ml-1 ${isEditing ? 'pointer-events-none opacity-50' : 'text-muted-foreground/50 hover:text-foreground'}`}
            >
                <GripVertical className="h-4 w-4 shrink-0" />
            </div>

            {isEditing ? (
                <>
                    <Input
                        value={editingLabel}
                        onChange={(e) => setEditingLabel(e.target.value)}
                        className="h-8 flex-1"
                        autoFocus
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') void onSaveEdit()
                            if (e.key === 'Escape') onCancelEdit()
                        }}
                    />
                    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => void onSaveEdit()}>
                        <Check className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onCancelEdit}>
                        <X className="h-4 w-4" />
                    </Button>
                </>
            ) : (
                <>
                    <span className="flex-1 text-sm">{role.label}</span>
                    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onStartEdit}>
                        <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive" onClick={onDelete}>
                        <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                </>
            )}
        </div>
    )
}

export function SettingsContactRoles() {
    const [roles, setRoles] = useState<ContactRole[]>([])
    const [isLoading, setIsLoading] = useState(true)

    // New role input
    const [newLabel, setNewLabel] = useState('')
    const [isAdding, setIsAdding] = useState(false)

    // Inline edit
    const [editingId, setEditingId] = useState<string | null>(null)
    const [editingLabel, setEditingLabel] = useState('')

    // Set up DND sensors (allow clicking without initiating drag instantly)
    const sensors = useSensors(
        useSensor(PointerSensor, {
            activationConstraint: {
                distance: 5,
            },
        }),
        useSensor(KeyboardSensor, {
            coordinateGetter: sortableKeyboardCoordinates,
        })
    )

    const load = useCallback(async (silent = false) => {
        try {
            if (!silent) setIsLoading(true)
            const data = await listContactRoles()
            setRoles(data)
        } catch (e) {
            toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
        } finally {
            setIsLoading(false)
        }
    }, [])

    useEffect(() => {
        let cancelled = false
        const loadEffect = async () => {
            try {
                if (!cancelled) setIsLoading(true)
                const data = await listContactRoles()
                if (cancelled) return
                setRoles(data)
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
    }, [])

    const onAdd = async () => {
        const label = newLabel.trim()
        if (!label) return
        try {
            setIsAdding(true)
            const maxOrder = roles.reduce((max, r) => Math.max(max, r.sort_order), 0)
            await createContactRole(label, maxOrder + 1)
            setNewLabel('')
            await load()
            toast({ title: 'Rôle ajouté' })
        } catch (e) {
            toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
        } finally {
            setIsAdding(false)
        }
    }

    const onDelete = async (role: ContactRole) => {
        if (!window.confirm(`Supprimer le rôle "${role.label}" ?`)) return
        try {
            await deleteContactRole(role.id)
            await load()
            toast({ title: 'Rôle supprimé' })
        } catch (e) {
            toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
        }
    }

    const startEdit = (role: ContactRole) => {
        setEditingId(role.id)
        setEditingLabel(role.label)
    }

    const cancelEdit = () => {
        setEditingId(null)
        setEditingLabel('')
    }

    const saveEdit = async () => {
        if (!editingId) return
        const label = editingLabel.trim()
        if (!label) return
        try {
            await updateContactRole(editingId, { label })
            setEditingId(null)
            setEditingLabel('')
            await load()
            toast({ title: 'Rôle mis à jour' })
        } catch (e) {
            toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
        }
    }

    const handleDragEnd = async (event: DragEndEvent) => {
        const { active, over } = event

        if (over && active.id !== over.id) {
            const oldIndex = roles.findIndex((r) => r.id === active.id)
            const newIndex = roles.findIndex((r) => r.id === over.id)

            // Mise à jour de l'UI directement (optimiste)
            const newRoles = arrayMove(roles, oldIndex, newIndex)
            setRoles(newRoles)

            // Préparer un tableau avec les nouveaux ordres basés sur les index (on met sort_order en ajoutant 1)
            const updates = newRoles.map((role, idx) => ({
                id: role.id,
                sort_order: idx + 1,
            }))

            try {
                // Enregistrement par lot en bas de données
                await updateContactRolesOrder(updates)
            } catch (e) {
                toast({ title: 'Erreur lors du déplacement', description: (e as Error).message, variant: 'destructive' })
                await load() // Annulation pessimiste
            }
        }
    }

    return (
        <Card>
            <CardHeader className="pb-3">
                <CardTitle className="text-base">Rôles de contact</CardTitle>
                <p className="text-sm text-muted-foreground">
                    Gérez les rôles disponibles dans le formulaire de création / édition de contact.
                </p>
            </CardHeader>
            <CardContent className="space-y-3">
                {isLoading ? (
                    <p className="py-3 text-center text-sm text-muted-foreground">Chargement…</p>
                ) : roles.length === 0 ? (
                    <p className="py-3 text-center text-sm text-muted-foreground">Aucun rôle configuré.</p>
                ) : (
                    <div className="space-y-1">
                        <DndContext
                            sensors={sensors}
                            collisionDetection={closestCenter}
                            onDragEnd={handleDragEnd}
                        >
                            <SortableContext
                                items={roles.map((r) => r.id)}
                                strategy={verticalListSortingStrategy}
                            >
                                {roles.map((role) => (
                                    <SortableRoleItem
                                        key={role.id}
                                        role={role}
                                        isEditing={editingId === role.id}
                                        editingLabel={editingLabel}
                                        setEditingLabel={setEditingLabel}
                                        onSaveEdit={saveEdit}
                                        onCancelEdit={cancelEdit}
                                        onStartEdit={() => startEdit(role)}
                                        onDelete={() => void onDelete(role)}
                                    />
                                ))}
                            </SortableContext>
                        </DndContext>
                    </div>
                )}

                {/* Add new role */}
                <div className="flex items-center gap-2 pt-2">
                    <Input
                        value={newLabel}
                        onChange={(e) => setNewLabel(e.target.value)}
                        placeholder="Nouveau rôle…"
                        className="h-9"
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') void onAdd()
                        }}
                    />
                    <Button size="sm" onClick={() => void onAdd()} disabled={isAdding || !newLabel.trim()}>
                        <Plus className="mr-1 h-4 w-4" />
                        Ajouter
                    </Button>
                </div>
            </CardContent>
        </Card>
    )
}
