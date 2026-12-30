// « Ajouter un membre » (BAR-1191, Paramètres › Utilisateurs, admin seulement). Libellés fixés
// avec Léa pour le kit du testeur (BAR-326) : « Nom », « Adresse e-mail », « Rôle » (« Membre »
// par défaut, ou « Administrateur ») et « Ajouter ». Les changer = prévenir Léa.
// Cibles de 44 px : la croix de 16 px de `DialogContent` (son dernier enfant direct) est masquée
// et remplacée par un ✕ de 44 px, comme les feuilles du lot 5 ; les choix du rôle aussi.
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Loader2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { AppUser } from '@/lib/app-users'
import { NAME_MAX_LENGTH } from '@/lib/profile'
import {
  ADD_MEMBER_MESSAGES,
  addMember,
  classifyAddMemberError,
  validateNewMember,
  type MemberRole,
  type NewMemberErrors,
} from '@/lib/members'
import { cn } from '@/lib/utils'
import { FIELD_ERROR_BORDER, FieldError, FormAlert } from '../profile/profile-ui'

interface AddMemberFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Fiche créée : la page l'ajoute à la liste et le dit. Le formulaire se ferme. */
  onAdded: (member: AppUser) => void
}

export function AddMemberFormDialog({ open, onOpenChange, onAdded }: AddMemberFormDialogProps) {
  const [submitting, setSubmitting] = useState(false)

  // Une fermeture pendant l'envoi laisserait la fiche se créer sans le dire.
  const changeOpen = (next: boolean) => {
    if (!next && submitting) return
    onOpenChange(next)
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      {/* Contenu démonté à la fermeture : chaque ouverture repart d'un formulaire vide. */}
      {open && <AddMemberForm submitting={submitting} setSubmitting={setSubmitting} onCancel={() => changeOpen(false)} onAdded={onAdded} />}
    </Dialog>
  )
}

function AddMemberForm({
  submitting,
  setSubmitting,
  onCancel,
  onAdded,
}: {
  submitting: boolean
  setSubmitting: (value: boolean) => void
  onCancel: () => void
  onAdded: (member: AppUser) => void
}) {
  const id = useId()
  const ids = {
    name: `${id}-name`,
    nameError: `${id}-name-error`,
    email: `${id}-email`,
    emailError: `${id}-email-error`,
    role: `${id}-role`,
  }
  const nameRef = useRef<HTMLInputElement>(null)
  const emailRef = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<MemberRole>('member')
  const [errors, setErrors] = useState<NewMemberErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const alertRef = useRef<HTMLDivElement>(null)

  // La description (« Aucune invitation n'est envoyée… ») est annoncée avec le titre. `DialogContent`
  // de shadcn ne relie pas sa description : on lui passe l'identifiant que Radix donne à
  // `DialogDescription`, une fois rendue (sinon Radix signale une description manquante).
  const [descriptionId, setDescriptionId] = useState<string>()
  const descriptionRef = useCallback((node: HTMLParagraphElement | null) => setDescriptionId(node?.id || undefined), [])

  // Le message général est amené dans la vue, comme dans les formulaires du profil.
  useEffect(() => {
    if (formError) alertRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [formError])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (submitting) return
    setFormError(null)

    const parsed = validateNewMember({ name, email, role })
    if (!parsed.ok) {
      setErrors(parsed.errors)
      ;(parsed.errors.name ? nameRef : emailRef).current?.focus()
      return
    }
    setErrors({})
    // La saisie affichée devient celle qui est enregistrée (adresse sans espaces, en minuscules).
    setName(parsed.value.name)
    setEmail(parsed.value.email)

    setSubmitting(true)
    try {
      const result = await addMember(parsed.value)
      if (result.status === 'email_taken') {
        setErrors({ email: ADD_MEMBER_MESSAGES.emailTaken })
        emailRef.current?.focus()
        return
      }
      onAdded(result.member)
    } catch (error) {
      console.error('[Utilisateurs] ajout refusé', error)
      const failure = classifyAddMemberError(error)
      if (failure.field === 'name') {
        setErrors({ name: failure.message })
        nameRef.current?.focus()
      } else if (failure.field === 'email') {
        setErrors({ email: failure.message })
        emailRef.current?.focus()
      } else {
        setFormError(failure.message)
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <DialogContent
      className="[&>button:last-child]:hidden"
      aria-describedby={descriptionId}
      data-testid="add-member-dialog"
      onOpenAutoFocus={(event) => {
        // Le premier champ plutôt que ✕, premier élément du formulaire.
        event.preventDefault()
        nameRef.current?.focus()
      }}
    >
      <form noValidate onSubmit={(event) => void submit(event)} className="space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-1.5 pt-2">
            <DialogTitle>Ajouter un membre</DialogTitle>
            <DialogDescription ref={descriptionRef}>
              La personne se connectera avec cette adresse, par Google ou par e-mail. Aucune invitation n’est envoyée&nbsp;:
              prévenez-la vous-même.
            </DialogDescription>
          </div>
          <DialogClose asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="-mr-2 -mt-1 h-11 w-11 shrink-0"
              aria-label="Fermer"
              disabled={submitting}
              data-testid="add-member-close"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </Button>
          </DialogClose>
        </div>

        {formError && (
          <FormAlert ref={alertRef}>
            <span data-testid="add-member-alert">{formError}</span>
          </FormAlert>
        )}

        <div className="grid gap-2">
          <Label htmlFor={ids.name}>Nom</Label>
          <Input
            ref={nameRef}
            id={ids.name}
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={NAME_MAX_LENGTH}
            autoComplete="off"
            autoCapitalize="words"
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? ids.nameError : undefined}
            className={cn(errors.name && FIELD_ERROR_BORDER)}
            data-testid="add-member-name"
          />
          {errors.name && <FieldError id={ids.nameError}>{errors.name}</FieldError>}
        </div>

        <div className="grid gap-2">
          <Label htmlFor={ids.email}>Adresse e-mail</Label>
          <Input
            ref={emailRef}
            id={ids.email}
            type="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? ids.emailError : undefined}
            className={cn(errors.email && FIELD_ERROR_BORDER)}
            data-testid="add-member-email"
          />
          {errors.email && <FieldError id={ids.emailError}>{errors.email}</FieldError>}
        </div>

        <div className="grid gap-2">
          <Label htmlFor={ids.role}>Rôle</Label>
          <Select value={role} onValueChange={(value) => setRole(value as MemberRole)}>
            <SelectTrigger id={ids.role} data-testid="add-member-role">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="member" className="min-h-11">
                Membre
              </SelectItem>
              <SelectItem value="admin" className="min-h-11">
                Administrateur
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <DialogFooter className="pt-2">
          <Button type="button" variant="outline" onClick={onCancel} disabled={submitting}>
            Annuler
          </Button>
          <Button type="submit" disabled={submitting} data-testid="add-member-submit">
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Ajout…
              </>
            ) : (
              'Ajouter'
            )}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}
