import { useEffect, useMemo, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import type { ConcertLineup } from '@/lib/concerts'
import { getBandDisplayName } from '@/lib/group-settings'
import { concertLineupSchema, type ConcertLineupFormValues } from '@/lib/validators'

export type LineupDraft = {
  artist_name: string
  is_our_band: boolean
  slot_start: string | null
  slot_end: string | null
}

export function LineupItemFormDialog({
  open,
  onOpenChange,
  initial,
  onSubmit,
  isSubmitting,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initial?: Partial<ConcertLineup>
  onSubmit: (draft: LineupDraft) => Promise<void>
  isSubmitting?: boolean
}) {
  const bandName = useMemo(() => getBandDisplayName(), [])

  const [values, setValues] = useState<ConcertLineupFormValues>(() => ({
    artist_name: initial?.id ? (initial.artist_name ?? '') : (initial?.artist_name || bandName),
    is_our_band: initial?.id ? Boolean(initial.is_our_band) : true,
    slot_start: initial?.slot_start ?? null,
    slot_end: initial?.slot_end ?? null,
  }))
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!open) return
    setValues({
      artist_name: initial?.id ? (initial.artist_name ?? '') : (initial?.artist_name || bandName),
      is_our_band: initial?.id ? Boolean(initial.is_our_band) : true,
      slot_start: initial?.slot_start ?? null,
      slot_end: initial?.slot_end ?? null,
    })
    setErrors({})
  }, [open, initial, bandName])

  const title = useMemo(() => (initial?.id ? 'Modifier le passage' : 'Ajouter un passage'), [initial?.id])

  const validate = () => {
    const parsed = concertLineupSchema.safeParse(values)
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
      artist_name: values.artist_name.trim(),
      is_our_band: Boolean(values.is_our_band),
      slot_start: values.slot_start?.trim() ? values.slot_start : null,
      slot_end: values.slot_end?.trim() ? values.slot_end : null,
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            Configurez les horaires de passage pour cet artiste.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-4">
          <div className="grid gap-2">
            <Label htmlFor="lineup-artist">Artiste</Label>
            <Input
              id="lineup-artist"
              value={values.artist_name}
              onChange={(e) => setValues((x) => ({ ...x, artist_name: e.target.value }))}
              data-testid="lineup-artist"
            />
            {errors.artist_name ? <p className="text-sm text-destructive">{errors.artist_name}</p> : null}
          </div>

          <div className="flex items-center justify-between rounded-md border p-3">
            <div>
              <p className="font-medium">Notre groupe</p>
              <p className="text-sm text-muted-foreground">Marque ce passage comme le nôtre.</p>
            </div>
            <Switch checked={Boolean(values.is_our_band)} onCheckedChange={(checked) => setValues((x) => ({ ...x, is_our_band: checked }))} data-testid="lineup-our-band" />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="lineup-start">Début (HH:mm)</Label>
              <Input
                id="lineup-start"
                placeholder="21:30"
                value={values.slot_start ?? ''}
                onChange={(e) => setValues((x) => ({ ...x, slot_start: e.target.value }))}
                data-testid="lineup-start"
              />
              {errors.slot_start ? <p className="text-sm text-destructive">{errors.slot_start}</p> : null}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="lineup-end">Fin (HH:mm)</Label>
              <Input
                id="lineup-end"
                placeholder="22:10"
                value={values.slot_end ?? ''}
                onChange={(e) => setValues((x) => ({ ...x, slot_end: e.target.value }))}
                data-testid="lineup-end"
              />
              {errors.slot_end ? <p className="text-sm text-destructive">{errors.slot_end}</p> : null}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            Annuler
          </Button>
          <Button onClick={submit} disabled={isSubmitting} data-testid="lineup-submit">
            {isSubmitting ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
