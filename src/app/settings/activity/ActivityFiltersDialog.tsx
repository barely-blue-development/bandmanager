import { useEffect, useState, type RefObject } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import {
  ACTIVITY_EVENT_TYPE_LABELS,
  ACTIVITY_EVENT_TYPES,
  ACTIVITY_MODULE_LABELS,
  ACTIVITY_MODULES,
  countActivityLog,
  DEFAULT_ACTIVITY_FILTERS,
  type ActivityFilters,
} from '@/lib/activity-log'

export interface ActivityUserOption {
  email: string
  name: string
}

interface ActivityFiltersDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  value: ActivityFilters
  users: ActivityUserOption[]
  onApply: (filters: ActivityFilters) => void
  /** Élément qui reprend le focus à la fermeture (le bouton « Filtres »). */
  returnFocusRef?: RefObject<HTMLElement | null>
}

function toggle<T>(list: T[], item: T): T[] {
  return list.includes(item) ? list.filter((v) => v !== item) : [...list, item]
}

const checkboxClass =
  'h-5 w-5 shrink-0 rounded border-input accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const optionClass = 'flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2 text-sm hover:bg-accent'

/**
 * Feuille de filtres (maquette BAR-49 §3). Les choix restent en brouillon
 * jusqu'à « Afficher N résultats ». Radix gère le piège de focus, Échap et
 * le retour du focus sur le bouton « Filtres ».
 */
export function ActivityFiltersDialog({
  open,
  onOpenChange,
  value,
  users,
  onApply,
  returnFocusRef,
}: ActivityFiltersDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="flex max-h-[calc(100svh-2rem)] flex-col gap-0 p-0 sm:p-0"
        onCloseAutoFocus={(event) => {
          if (!returnFocusRef?.current) return
          event.preventDefault()
          returnFocusRef.current.focus()
        }}
      >
        {/* Monté à chaque ouverture : le brouillon repart des filtres appliqués. */}
        <FiltersForm
          initial={value}
          users={users}
          onApply={(filters) => {
            onApply(filters)
            onOpenChange(false)
          }}
        />
      </DialogContent>
    </Dialog>
  )
}

function FiltersForm({
  initial,
  users,
  onApply,
}: {
  initial: ActivityFilters
  users: ActivityUserOption[]
  onApply: (filters: ActivityFilters) => void
}) {
  const [draft, setDraft] = useState<ActivityFilters>(initial)
  const [count, setCount] = useState<number | null>(null)
  const debouncedDraft = useDebouncedValue(draft, 300)

  useEffect(() => {
    let cancelled = false
    setCount(null)
    countActivityLog(debouncedDraft)
      .then((n) => {
        if (!cancelled) setCount(n)
      })
      .catch(() => {
        if (!cancelled) setCount(null)
      })
    return () => {
      cancelled = true
    }
  }, [debouncedDraft])

  const update = (patch: Partial<ActivityFilters>) => setDraft((d) => ({ ...d, ...patch }))

  return (
    <>
      <DialogHeader className="border-b p-4">
        <DialogTitle>Filtres</DialogTitle>
      </DialogHeader>

      <div className="flex-1 space-y-6 overflow-y-auto p-4">
        <fieldset className="space-y-1">
          <legend className="mb-1 text-sm font-semibold">Utilisateur</legend>
          {users.length === 0 && <p className="text-sm text-muted-foreground">Aucun membre chargé.</p>}
          {users.map((u) => (
            <label key={u.email} className={optionClass}>
              <input
                type="checkbox"
                className={checkboxClass}
                checked={draft.users.includes(u.email)}
                onChange={() => update({ users: toggle(draft.users, u.email) })}
              />
              <span className="min-w-0 truncate">{u.name}</span>
            </label>
          ))}
        </fieldset>

        <fieldset className="space-y-1">
          <legend className="mb-1 text-sm font-semibold">Type d’événement</legend>
          {ACTIVITY_EVENT_TYPES.map((t) => (
            <label key={t} className={optionClass}>
              <input
                type="checkbox"
                className={checkboxClass}
                checked={draft.eventTypes.includes(t)}
                onChange={() => update({ eventTypes: toggle(draft.eventTypes, t) })}
              />
              {ACTIVITY_EVENT_TYPE_LABELS[t]}
            </label>
          ))}
        </fieldset>

        <fieldset className="space-y-1">
          <legend className="mb-1 text-sm font-semibold">Module</legend>
          <div className="grid grid-cols-1 min-[400px]:grid-cols-2">
            {ACTIVITY_MODULES.map((m) => (
              <label key={m} className={optionClass}>
                <input
                  type="checkbox"
                  className={checkboxClass}
                  checked={draft.modules.includes(m)}
                  onChange={() => update({ modules: toggle(draft.modules, m) })}
                />
                {ACTIVITY_MODULE_LABELS[m]}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="flex min-h-11 items-center justify-between gap-3">
          <Label htmlFor="activity-sensitive-only">Événements sensibles uniquement</Label>
          <Switch
            id="activity-sensitive-only"
            checked={draft.sensitiveOnly}
            onCheckedChange={(checked) => update({ sensitiveOnly: checked })}
          />
        </div>

        {draft.entityType && draft.entityId && (
          <div className="flex items-center justify-between gap-3 text-sm">
            <span>Historique d’un objet précis</span>
            <Button variant="ghost" size="sm" onClick={() => update({ entityType: '', entityId: '' })}>
              Retirer
            </Button>
          </div>
        )}
      </div>

      <DialogFooter className="flex-row gap-2 border-t p-4 sm:justify-between">
        <Button
          variant="outline"
          className="flex-1 sm:flex-none"
          onClick={() =>
            setDraft({
              ...DEFAULT_ACTIVITY_FILTERS,
              search: draft.search,
              period: draft.period,
              from: draft.from,
              to: draft.to,
            })
          }
        >
          Réinitialiser
        </Button>
        <Button className="flex-1 sm:flex-none" onClick={() => onApply(draft)}>
          {count === null ? 'Afficher les résultats' : `Afficher ${count} résultat${count > 1 ? 's' : ''}`}
        </Button>
      </DialogFooter>
    </>
  )
}
