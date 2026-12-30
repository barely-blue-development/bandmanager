// Écran du nouveau mot de passe (BAR-1182), où revient le lien de l'e-mail « mot de passe oublié ».
// Mêmes règles que « Changer mon mot de passe » du profil (BAR-843), sans le mot de passe actuel :
// la session ouverte par le lien en dispense (voir `setNewPassword`, `src/lib/password-change.ts`).
// Cette session ne sert qu'à choisir le mot de passe : une fois celui-ci enregistré, elle est fermée
// et la page de connexion s'ouvre, adresse remplie. « Annuler » la ferme aussi.
import { useId, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { CircleCheck, CloudOff, KeyRound, Link2Off, Loader2, ShieldCheck, WifiOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { PasswordInput } from '@/components/ui/password-input'
import { useAuth } from '@/contexts/AuthContext'
import { APP_HOME_PATH } from '@/lib/auth-links'
import { isOfflineError } from '@/lib/network-errors'
import { classifyNewPasswordError, setNewPassword, validateNewPassword } from '@/lib/password-change'
import { SIGN_OUT_FAILED_MESSAGE, SIGN_OUT_SERVER_FAILED_MESSAGE } from '@/lib/sign-out-messages'
import { cn } from '@/lib/utils'
import type { LoginLocationState } from '@/app/login/LoginPage'
import { FIELD_ERROR_BORDER, FieldError, FormAlert, InfoBox } from '@/app/settings/profile/profile-ui'
import { useRetryToast } from '@/app/settings/profile/profile-toasts'

const NBSP = '\u00a0'

/** Échec de la déconnexion : « Vérifiez votre connexion » seulement hors ligne avéré (textes du profil). */
function signOutFailure(error: unknown) {
  return isOfflineError(error)
    ? { message: SIGN_OUT_FAILED_MESSAGE, icon: WifiOff }
    : { message: SIGN_OUT_SERVER_FAILED_MESSAGE, icon: CloudOff }
}

/**
 * Après l'enregistrement : `closing` pendant la fermeture de la session (le formulaire reste affiché
 * jusqu'à la page de connexion) ; `failed` puis `retrying` si elle n'a pas pu être fermée.
 */
interface AfterSave {
  phase: 'closing' | 'failed' | 'retrying'
  email: string
  message?: string
}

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
  const { isLoading, isAuthenticated, isPasswordRecovery, user, signOut } = useAuth()
  const navigate = useNavigate()
  const { showRetryToast } = useRetryToast()
  // Le serveur a refusé l'enregistrement : la session ne permet plus de choisir un mot de passe.
  const [linkRejected, setLinkRejected] = useState(false)
  const [afterSave, setAfterSave] = useState<AfterSave | null>(null)
  // « Annuler » : le formulaire reste affiché pendant la fermeture de la session.
  const [cancelling, setCancelling] = useState(false)

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" aria-label="Chargement" />
      </div>
    )
  }

  // Session ouverte par un lien d'e-mail (voir `isPasswordRecovery`) : elle ne mène qu'ici.
  const holdsLinkSession = isAuthenticated && isPasswordRecovery
  const email = user?.email ?? ''

  /** Mot de passe enregistré : la session du lien est fermée, puis la page de connexion s'ouvre. */
  const closeAfterSave = async (savedFor: string, phase: 'closing' | 'retrying') => {
    setAfterSave({ phase, email: savedFor })
    try {
      await signOut()
    } catch (error) {
      setAfterSave({ phase: 'failed', email: savedFor, message: signOutFailure(error).message })
      return
    }
    const state: LoginLocationState = { notice: 'password-reset', email: savedFor }
    navigate('/login', { replace: true, state })
  }

  /** Quitter l'écran pour la page de connexion : la session du lien, s'il y en a une, est d'abord fermée. */
  const leaveToLogin = async (state?: LoginLocationState) => {
    if (holdsLinkSession) {
      try {
        await signOut()
      } catch (error) {
        const { message, icon } = signOutFailure(error)
        showRetryToast(message, () => void leaveToLogin(state), icon)
        return false
      }
    }
    navigate('/login', { replace: true, state })
    return true
  }

  const cancel = async () => {
    setCancelling(true)
    if (!(await leaveToLogin())) setCancelling(false)
  }

  let content
  if (afterSave && afterSave.phase !== 'closing') {
    content = (
      <SavedNotClosed
        email={afterSave.email}
        message={afterSave.message}
        retrying={afterSave.phase === 'retrying'}
        onRetry={() => void closeAfterSave(afterSave.email, 'retrying')}
      />
    )
  } else if (afterSave || cancelling || (holdsLinkSession && !linkRejected)) {
    content = (
      <NewPasswordForm
        email={email}
        cancelling={cancelling}
        onSaved={() => void closeAfterSave(email, 'closing')}
        onCancel={() => void cancel()}
        onLinkRejected={() => {
          setLinkRejected(true)
          // La session ne sert plus : fermée tout de suite. Si cela échoue (réseau), elle reste, et
          // les boutons de « Ce lien n'est plus valide » la ferment avant d'ouvrir la connexion.
          void signOut().catch(() => undefined)
        }}
      />
    )
  } else {
    content = (
      <InvalidLink
        canContinue={isAuthenticated && !isPasswordRecovery}
        onContinue={() => navigate(APP_HOME_PATH, { replace: true })}
        onLeave={(state) => void leaveToLogin(state)}
      />
    )
  }

  return (
    <div className="flex min-h-screen flex-col items-center bg-background px-4 pb-8 pt-10 sm:justify-center sm:pt-8">
      <Card className="w-full max-w-md">{content}</Card>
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

/** Lien expiré, déjà utilisé ou refusé, ou page ouverte sans lien. */
function InvalidLink({
  canContinue,
  onContinue,
  onLeave,
}: {
  /** Session ordinaire : l'appli reste ouverte, on y retourne. */
  canContinue: boolean
  onContinue: () => void
  onLeave: (state?: LoginLocationState) => void
}) {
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
        {canContinue ? (
          <>
            <p className="pb-2 text-center text-sm text-muted-foreground">
              Vous êtes connecté{NBSP}: vous pouvez changer votre mot de passe depuis votre profil.
            </p>
            <Button size="lg" className="w-full" onClick={onContinue} data-testid="reset-password-continue">
              Continuer
            </Button>
          </>
        ) : (
          <>
            <Button
              size="lg"
              className="w-full"
              onClick={() => onLeave({ mode: 'forgot' })}
              data-testid="reset-password-new-link"
            >
              Demander un nouveau lien
            </Button>
            <Button
              variant="ghost"
              size="lg"
              className="w-full"
              onClick={() => onLeave()}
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

/**
 * Mot de passe enregistré, mais la session du lien n'a pas pu être fermée (réseau) : ce qui est
 * fait, puis ce qui reste à faire. Ne s'affiche qu'en cas d'échec.
 */
function SavedNotClosed({
  email,
  message,
  retrying,
  onRetry,
}: {
  email: string
  message?: string
  retrying: boolean
  onRetry: () => void
}) {
  return (
    <>
      <CardHeader className="text-center">
        <CardIcon icon={CircleCheck} tone="primary" />
        <CardTitle className="text-2xl">Mot de passe enregistré</CardTitle>
        <CardDescription>
          Pour le compte <span className="break-words font-medium text-foreground">{email}</span>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5" data-testid="reset-password-saved">
        {message && (
          <FormAlert>
            <span data-testid="reset-password-saved-alert">{message}</span>
          </FormAlert>
        )}
        <Button size="lg" className="w-full" onClick={onRetry} disabled={retrying} data-testid="reset-password-saved-retry">
          {retrying ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Déconnexion…
            </>
          ) : (
            'Réessayer'
          )}
        </Button>
      </CardContent>
    </>
  )
}

interface NewPasswordFormProps {
  email: string
  /** « Annuler » en cours : la session se ferme. */
  cancelling: boolean
  onSaved: () => void
  onCancel: () => void
  onLinkRejected: () => void
}

function NewPasswordForm({ email, cancelling, onSaved, onCancel, onLinkRejected }: NewPasswordFormProps) {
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
    // `pending` reste vrai : le bouton garde « Enregistrement… » jusqu'à la page de connexion.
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
            disabled={pending || cancelling}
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
          {/* Garder son mot de passe : la session du lien est fermée, retour à la connexion. */}
          <Button
            type="button"
            variant="ghost"
            size="lg"
            className="mt-2 w-full"
            onClick={onCancel}
            disabled={pending || cancelling}
            data-testid="reset-password-cancel"
          >
            {cancelling ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Déconnexion…
              </>
            ) : (
              'Annuler'
            )}
          </Button>
        </form>
      </CardContent>
    </>
  )
}
