import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { contactSchema, type ContactFormValues } from '@/lib/validators'
import type { Contact } from '@/lib/contacts'

export function ContactFormDialog({
  open,
  onOpenChange,
  initial,
  onSubmit,
  isSubmitting,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  initial?: Partial<Contact>
  onSubmit: (values: ContactFormValues) => Promise<void>
  isSubmitting?: boolean
}) {
  const [values, setValues] = useState<ContactFormValues>(() => ({
    first_name: initial?.first_name ?? '',
    last_name: initial?.last_name ?? '',
    role: initial?.role ?? '',
    email: initial?.email ?? '',
    phone: initial?.phone ?? '',
    instagram: initial?.instagram ?? '',
    notes: initial?.notes ?? '',
  }))
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!open) return
    setValues({
      first_name: initial?.first_name ?? '',
      last_name: initial?.last_name ?? '',
      role: initial?.role ?? '',
      email: initial?.email ?? '',
      phone: initial?.phone ?? '',
      instagram: initial?.instagram ?? '',
      notes: initial?.notes ?? '',
    })
    setErrors({})
  }, [open, initial])

  const title = initial?.id ? 'Modifier le contact' : 'Ajouter un contact'

  const validate = () => {
    const parsed = contactSchema.safeParse(values)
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
    await onSubmit(values)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>

        <div className="grid gap-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="contact-first">Prénom</Label>
              <Input
                id="contact-first"
                value={values.first_name ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, first_name: e.target.value }))}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="contact-last">Nom *</Label>
              <Input
                id="contact-last"
                data-testid="contact-last"
                value={values.last_name ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, last_name: e.target.value }))}
              />
              {errors.last_name ? <p className="text-sm text-destructive">{errors.last_name}</p> : null}
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="contact-role">Rôle</Label>
            <Input
              id="contact-role"
              value={values.role ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, role: e.target.value }))}
              placeholder="Programmateur, organisateur…"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="contact-email">Email</Label>
              <Input
                id="contact-email"
                value={values.email ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, email: e.target.value }))}
              />
              {errors.email ? <p className="text-sm text-destructive">{errors.email}</p> : null}
            </div>
            <div className="grid gap-2">
              <Label htmlFor="contact-phone">Téléphone</Label>
              <Input
                id="contact-phone"
                value={values.phone ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, phone: e.target.value }))}
              />
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="contact-instagram">Instagram</Label>
            <Input
              id="contact-instagram"
              value={values.instagram ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, instagram: e.target.value }))}
              placeholder="@..."
            />
          </div>

          <div className="grid gap-2">
            <Label htmlFor="contact-notes">Notes</Label>
            <Textarea
              id="contact-notes"
              value={values.notes ?? ''}
              onChange={(e) => setValues((v) => ({ ...v, notes: e.target.value }))}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            Annuler
          </Button>
          <Button onClick={submit} disabled={isSubmitting} data-testid="contact-submit">
            {isSubmitting ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
