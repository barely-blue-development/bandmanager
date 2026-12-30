// Écrans 13 à 15 (et 14 bis, 16) : changer son mot de passe (spec BAR-838 § 3, BAR-843 A2 et A3).
// Ordre : contrôles du navigateur, puis confirmation, puis vérification du mot de passe actuel par
// Supabase (`updateUser({ password, current_password })`). La saisie est gardée en cas d'erreur.
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Navigate } from 'react-router-dom'
import { Eye, EyeOff, Loader2, ShieldCheck } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAuth } from '@/contexts/AuthContext'
import {
  PASSWORD_CHANGED_MESSAGE,
  PASSWORD_FIELDS,
  changePassword,
  classifyPasswordChangeError,
  validatePasswordChange,
  type PasswordChangeInput,
  type PasswordField,
  type PasswordFieldErrors,
} from '@/lib/password-change'
import { signInMethods } from '@/lib/profile'
import { cn } from '@/lib/utils'
import { EditScreen, FIELD_ERROR_BORDER, FieldError, FormAlert, InfoBox } from './profile-ui'
import { SubmitButton } from './ProfileForms'
import { PROFILE_PATH, useReturnToProfile, useScrollToTopOnMount } from './profile-return'
import { showSavedToast, useRetryToast } from './profile-toasts'

const NBSP = '\u00a0'

const FIELD_LABELS: Record<PasswordField, string> = {
  current: 'Mot de passe actuel',
  next: 'Nouveau mot de passe',
  confirm: 'Confirmer le nouveau mot de passe',
}

const AUTOCOMPLETE: Record<PasswordField, string> = {
  current: 'current-password',
  next: 'new-password',
  confirm: 'new-password',
}

const EMPTY: PasswordChangeInput = { current: '', next: '', confirm: '' }

type FocusTarget = PasswordField | 'submit'

export function ProfilePasswordScreen() {
  useScrollToTopOnMount()
  const { user } = useAuth()
  // Compte Google seul : pas de mot de passe à vérifier, la ligne est masquée et la route fermée (A2).
  if (!signInMethods(user).email) return <Navigate to={PROFILE_PATH} replace />
  return (
    <EditScreen title="Changer mon mot de passe">
      <PasswordForm email={user?.email ?? ''} />
    </EditScreen>
  )
}

function PasswordForm({ email }: { email: string }) {
  const [values, setValues] = useState<PasswordChangeInput>(EMPTY)
  // Saisie à jour pour « Réessayer », appelé depuis une notification après coup.
  const latest = useRef<PasswordChangeInput>(EMPTY)
  const [errors, setErrors] = useState<PasswordFieldErrors>({})
  const [formAlert, setFormAlert] = useState<string | null>(null)
  const [shown, setShown] = useState<Record<PasswordField, boolean>>({ current: false, next: false, confirm: false })
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const { showSaveFailedToast } = useRetryToast()
  const formRef = useRef<HTMLFormElement>(null)
  const inputs = useRef<Partial<Record<PasswordField, HTMLInputElement | null>>>({})
  const submitRef = useRef<HTMLButtonElement>(null)
  const alertRef = useRef<HTMLDivElement>(null)
  const focusAfterClose = useRef<FocusTarget | null>(null)
  const returnToProfile = useReturnToProfile('password')
  const id = useId()
  const ruleId = `${id}-rule`

  // Message général (limite de tentatives) : amené dans la vue (écran 14 bis).
  useEffect(() => {
    if (formAlert) alertRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [formAlert])

  const focusTarget = (target: FocusTarget) => {
    if (target === 'submit') submitRef.current?.focus()
    else inputs.current[target]?.focus()
  }

  const onChange = (field: PasswordField, value: string) => {
    const next = { ...latest.current, [field]: value }
    latest.current = next
    setValues(next)
    setErrors((previous) => (previous[field] ? { ...previous, [field]: undefined } : previous))
  }

  /** Contrôles du navigateur, avant toute confirmation : on ne confirme pas une action qui va échouer. */
  const checkLocally = (input: PasswordChangeInput): boolean => {
    const found = validatePasswordChange(input)
    setErrors(found)
    const first = PASSWORD_FIELDS.find((field) => found[field])
    if (first) {
      focusTarget(first)
      return false
    }
    return true
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormAlert(null)
    if (checkLocally(latest.current)) setConfirmOpen(true)
  }

  const run = async (fromDialog: boolean) => {
    const input = latest.current
    setPending(true)
    try {
      await changePassword(input.current, input.next)
    } catch (error) {
      const failure = classifyPasswordChangeError(error)
      let target: FocusTarget = 'submit'
      if (failure.kind === 'field') {
        setErrors({ [failure.field]: failure.message })
        target = failure.field
      } else if (failure.kind === 'form') {
        setFormAlert(failure.message)
      } else {
        showSaveFailedToast(failure.offline, retry)
      }
      setPending(false)
      if (fromDialog) {
        // La boîte se ferme, puis le focus va sur la cible (onCloseAutoFocus).
        focusAfterClose.current = target
        setConfirmOpen(false)
      } else {
        focusTarget(target)
      }
      return
    }
    setPending(false)
    setConfirmOpen(false)
    returnToProfile()
    showSavedToast(PASSWORD_CHANGED_MESSAGE)
  }

  /** « Réessayer » (écran 16) : relance l'envoi avec la saisie du moment, après les mêmes contrôles. */
  function retry() {
    if (!formRef.current) return // écran quitté entre-temps : rien à relancer
    setFormAlert(null)
    if (checkLocally(latest.current)) void run(false)
  }

  return (
    <>
      <form ref={formRef} noValidate onSubmit={onSubmit} data-testid="profile-password-form">
        {/* Pour les gestionnaires de mots de passe : le compte dont on change le mot de passe. */}
        <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
        {formAlert && (
          <FormAlert ref={alertRef} className="mb-5">
            {formAlert}
          </FormAlert>
        )}
        <InfoBox id={ruleId} icon={ShieldCheck} className="mb-5">
          Au moins <span className="font-medium text-foreground">8{NBSP}caractères</span>. Évitez un mot de passe déjà
          utilisé ailleurs.
        </InfoBox>
        <div className="space-y-4">
          {PASSWORD_FIELDS.map((field) => {
            const inputId = `${id}-${field}`
            const errorId = `${id}-${field}-error`
            const error = errors[field]
            const describedBy = [error && errorId, field === 'next' && ruleId].filter(Boolean).join(' ') || undefined
            return (
              <div key={field} className="space-y-2">
                <Label htmlFor={inputId}>{FIELD_LABELS[field]}</Label>
                <div className="relative">
                  <Input
                    ref={(element) => {
                      inputs.current[field] = element
                    }}
                    id={inputId}
                    type={shown[field] ? 'text' : 'password'}
                    autoComplete={AUTOCOMPLETE[field]}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={values[field]}
                    onChange={(event) => onChange(field, event.target.value)}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={describedBy}
                    className={cn('pr-12', error && FIELD_ERROR_BORDER)}
                    data-testid={`profile-password-${field}`}
                  />
                  <button
                    type="button"
                    onClick={() => setShown((previous) => ({ ...previous, [field]: !previous[field] }))}
                    aria-label={shown[field] ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
                    aria-pressed={shown[field]}
                    aria-controls={inputId}
                    className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    data-testid={`profile-password-${field}-toggle`}
                  >
                    {shown[field] ? (
                      <EyeOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Eye className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
                {error && <FieldError id={errorId}>{error}</FieldError>}
              </div>
            )
          })}
        </div>
        <div className="mt-6">
          <SubmitButton
            ref={submitRef}
            pending={pending && !confirmOpen}
            className="w-full md:w-auto"
            testId="profile-password-save"
          >
            Changer le mot de passe
          </SubmitButton>
        </div>
      </form>

      <AlertDialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (!pending) setConfirmOpen(open)
        }}
      >
        <AlertDialogContent
          data-testid="profile-password-dialog"
          onCloseAutoFocus={(event) => {
            const target = focusAfterClose.current
            focusAfterClose.current = null
            if (!target) return
            event.preventDefault()
            focusTarget(target)
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Changer le mot de passe{NBSP}?</AlertDialogTitle>
            {/* Auth ferme les sessions des autres appareils au changement : on l'annonce avant (Zoé, BAR-948). */}
            <AlertDialogDescription>
              Vous utiliserez le nouveau mot de passe à votre prochaine connexion. Vos autres appareils seront déconnectés.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Annuler</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              onClick={(event) => {
                // La boîte reste ouverte pendant l'envoi.
                event.preventDefault()
                void run(true)
              }}
              data-testid="profile-password-dialog-confirm"
            >
              {pending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Enregistrement…
                </>
              ) : (
                'Changer le mot de passe'
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
