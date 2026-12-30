// Écran du nouveau mot de passe (BAR-1182), où revient le lien de l'e-mail « mot de passe oublié ».
// Mêmes règles que « Changer mon mot de passe » du profil (BAR-843), sans le mot de passe actuel :
// la session ouverte par le lien en dispense (voir `src/lib/password-reset.ts`). Après
// l'enregistrement, on reste connecté et l'appli s'ouvre (ou « Accès refusé » hors `app_users`).
import { useId, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { KeyRound, Link2Off, Loader2, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/ui/password-input'
import { useAuth } from '@/contexts/AuthContext'
import { PASSWORD_CHANGED_MESSAGE, validateNewPassword } from '@/lib/password-change'
import { classifyNewPasswordError, setNewPassword } from '@/lib/password-reset'
import { cn } from '@/lib/utils'
import { FIELD_ERROR_BORDER, FieldError, FormAlert, InfoBox } from '@/app/settings/profile/profile-ui'
import { showSavedToast, useRetryToast } from '@/app/settings/profile/profile-toasts'

const NBSP = '\u00a0'
/** Page ouverte une fois le mot de passe enregistré (celle de l'appli après connexion). */
const AFTER_RESET_PATH = '/concerts'

type Field = 'next' | 'confirm'
type Values = Record<Field, string>
type Errors = Partial<Record<Field, string>>

const FIELDS: readonly Field[] = ['next', 'confirm']
const FIELD_LABELS: Record<Field, string> = {
  next: 'Nouveau mot de passe',
  confirm: 'Confirmer le nouveau mot de passe',
}
const EMPTY: Values = { next: '', confirm: '' }

export function ResetPasswordPage() {
  const { isLoading, isAuthenticated, isPasswordRecovery, user, endPasswordRecovery } = useAuth()
  const navigate = useNavigate()
  // Le serveur a refusé l'enregistrement : la session ne permet plus de choisir un mot de passe.
  const [linkRejected, setLinkRejected] = useState(false)
  // Mot de passe enregistré : le formulaire reste affiché jusqu'à l'ouverture de l'appli (la
  // navigation passe après la fin du parcours, qui sinon afficherait « lien plus valide »).
  const [saved, setSaved] = useState(false)

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" aria-label="Chargement" />
      </div>
    )
  }

  // Le formulaire n'apparaît que dans l'onglet où le lien a ouvert la session (voir `isPasswordRecovery`).
  const canChoose = saved || (isAuthenticated && isPasswordRecovery && !linkRejected)

  return (
    <div className="flex min-h-screen flex-col items-center bg-background px-4 pb-8 pt-10 sm:justify-center sm:pt-8">
      <Card className="w-full max-w-md">
        {canChoose ? (
          <NewPasswordForm
            email={user?.email ?? ''}
            onSaved={() => {
              // Fin du parcours avant d'ouvrir l'appli : sinon ProtectedRoute ramènerait ici.
              setSaved(true)
              endPasswordRecovery()
              navigate(AFTER_RESET_PATH, { replace: true })
              showSavedToast(PASSWORD_CHANGED_MESSAGE)
            }}
            onLinkRejected={() => {
              endPasswordRecovery()
              setLinkRejected(true)
            }}
          />
        ) : (
          <InvalidLink isAuthenticated={isAuthenticated} />
        )}
      </Card>
    </div>
  )
}

function CardIcon({ icon: Icon, tone }: { icon: typeof KeyRound; tone: 'primary' | 'destructive' }) {
  return (
    <div
      className={cn(
        'mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-full',
        tone === 'primary' ? 'bg-primary/10 text-primary' : 'bg-destructive/10 text-destructive'
      )}
    >
      <Icon className="h-7 w-7" aria-hidden="true" />
    </div>
  )
}

/** Lien expiré, déjà utilisé, ouvert dans un autre onglet, ou page ouverte sans lien. */
function InvalidLink({ isAuthenticated }: { isAuthenticated: boolean }) {
  const navigate = useNavigate()
  return (
    <>
      <CardHeader className="text-center">
        <CardIcon icon={Link2Off} tone="destructive" />
        <CardTitle className="text-2xl">Ce lien n’est plus valide</CardTitle>
        <CardDescription>
          Un lien pour choisir un nouveau mot de passe ne sert qu’une fois et expire au bout d’un moment.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-2" data-testid="reset-password-invalid">
        {isAuthenticated ? (
          <>
            <p className="pb-2 text-center text-sm text-muted-foreground">
              Vous êtes connecté{NBSP}: vous pouvez changer votre mot de passe depuis votre profil.
            </p>
            <Button
              size="lg"
              className="w-full"
              onClick={() => navigate(AFTER_RESET_PATH, { replace: true })}
              data-testid="reset-password-continue"
            >
              Continuer
            </Button>
          </>
        ) : (
          <>
            <Button
              size="lg"
              className="w-full"
              onClick={() => navigate('/login', { replace: true, state: { mode: 'forgot' } })}
              data-testid="reset-password-new-link"
            >
              Demander un nouveau lien
            </Button>
            <Button
              variant="ghost"
              size="lg"
              className="w-full"
              onClick={() => navigate('/login', { replace: true })}
              data-testid="reset-password-back"
            >
              Retour à la connexion
            </Button>
          </>
        )}
      </CardContent>
    </>
  )
}

interface NewPasswordFormProps {
  email: string
  onSaved: () => void
  onLinkRejected: () => void
}

function NewPasswordForm({ email, onSaved, onLinkRejected }: NewPasswordFormProps) {
  const [values, setValues] = useState<Values>(EMPTY)
  // Saisie à jour pour « Réessayer », appelé depuis une notification après coup.
  const latest = useRef<Values>(EMPTY)
  const [errors, setErrors] = useState<Errors>({})
  const [formAlert, setFormAlert] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const { showSaveFailedToast } = useRetryToast()
  const formRef = useRef<HTMLFormElement>(null)
  const inputs = useRef<Partial<Record<Field, HTMLInputElement | null>>>({})
  const submitRef = useRef<HTMLButtonElement>(null)
  const id = useId()
  const ruleId = `${id}-rule`

  const onChange = (field: Field, value: string) => {
    const next = { ...latest.current, [field]: value }
    latest.current = next
    setValues(next)
    setErrors((previous) => (previous[field] ? { ...previous, [field]: undefined } : previous))
  }

  /** Règles du profil, vérifiées avant l'envoi ; le focus va sur le premier champ en erreur. */
  const checkLocally = (input: Values): boolean => {
    const found = validateNewPassword(input.next, input.confirm)
    setErrors(found)
    const first = FIELDS.find((field) => found[field])
    if (first) {
      inputs.current[first]?.focus()
      return false
    }
    return true
  }

  const run = async () => {
    setPending(true)
    try {
      await setNewPassword(latest.current.next)
    } catch (error) {
      setPending(false)
      const failure = classifyNewPasswordError(error)
      if (failure.kind === 'link') {
        onLinkRejected()
      } else if (failure.kind === 'field') {
        setErrors({ [failure.field]: failure.message })
        inputs.current[failure.field]?.focus()
      } else if (failure.kind === 'form') {
        setFormAlert(failure.message)
        submitRef.current?.focus()
      } else {
        showSaveFailedToast(failure.offline, retry)
        submitRef.current?.focus()
      }
      return
    }
    // `pending` reste vrai : le bouton garde « Enregistrement… » jusqu'à l'ouverture de l'appli.
    onSaved()
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormAlert(null)
    if (checkLocally(latest.current)) void run()
  }

  /** « Réessayer » (notification) : relance l'envoi avec la saisie du moment, après les mêmes contrôles. */
  function retry() {
    if (!formRef.current) return // écran quitté entre-temps : rien à relancer
    setFormAlert(null)
    if (checkLocally(latest.current)) void run()
  }

  return (
    <>
      <CardHeader className="text-center">
        <CardIcon icon={KeyRound} tone="primary" />
        <CardTitle className="text-2xl">Nouveau mot de passe</CardTitle>
        <CardDescription>
          Pour le compte <span className="break-words font-medium text-foreground">{email}</span>
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form ref={formRef} noValidate onSubmit={onSubmit} data-testid="reset-password-form">
          {/* Pour les gestionnaires de mots de passe : le compte dont le mot de passe change. */}
          <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
          {formAlert && (
            <FormAlert className="mb-5">
              <span data-testid="reset-password-alert">{formAlert}</span>
            </FormAlert>
          )}
          <InfoBox id={ruleId} icon={ShieldCheck} className="mb-5">
            Au moins <span className="font-medium text-foreground">8{NBSP}caractères</span>. Évitez un mot de passe déjà
            utilisé ailleurs.
          </InfoBox>
          <div className="space-y-4">
            {FIELDS.map((field) => {
              const inputId = `${id}-${field}`
              const errorId = `${id}-${field}-error`
              const error = errors[field]
              const describedBy = [error && errorId, field === 'next' && ruleId].filter(Boolean).join(' ') || undefined
              return (
                <div key={field} className="space-y-2">
                  <Label htmlFor={inputId}>{FIELD_LABELS[field]}</Label>
                  <PasswordInput
                    ref={(element) => {
                      inputs.current[field] = element
                    }}
                    id={inputId}
                    autoComplete="new-password"
                    value={values[field]}
                    onChange={(event) => onChange(field, event.target.value)}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={describedBy}
                    className={cn(error && FIELD_ERROR_BORDER)}
                    data-testid={`reset-password-${field}`}
                    toggleTestId={`reset-password-${field}-toggle`}
                  />
                  {error && <FieldError id={errorId}>{error}</FieldError>}
                </div>
              )
            })}
          </div>
          <Button
            ref={submitRef}
            type="submit"
            size="lg"
            className="mt-6 w-full"
            disabled={pending}
            data-testid="reset-password-save"
          >
            {pending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Enregistrement…
              </>
            ) : (
              'Enregistrer le mot de passe'
            )}
          </Button>
        </form>
      </CardContent>
    </>
  )
}
