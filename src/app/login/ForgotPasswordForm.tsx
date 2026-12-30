// « Mot de passe oublié » sur /login (BAR-1182) : l'adresse du compte, puis un message neutre,
// le même que le compte existe ou non (pas d'énumération des comptes, voir `classifyResetRequestError`).
import { useState, type FormEvent } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { classifyResetRequestError, requestPasswordReset, RESET_REQUEST_MESSAGES } from '@/lib/password-reset'

interface ForgotPasswordFormProps {
  /** Adresse partagée avec le formulaire de connexion : celle déjà saisie y est reprise. */
  email: string
  onEmailChange: (email: string) => void
}

export function ForgotPasswordForm({ email, onEmailChange }: ForgotPasswordFormProps) {
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Adresse pour laquelle la demande est partie : le message neutre la rappelle (faute de frappe).
  const [sentTo, setSentTo] = useState<string | null>(null)

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const address = email.trim()
    setError(null)
    setSentTo(null)
    if (!address) {
      setError(RESET_REQUEST_MESSAGES.emailRequired)
      return
    }

    setIsSubmitting(true)
    let outcome: ReturnType<typeof classifyResetRequestError> = 'sent'
    try {
      await requestPasswordReset(address)
    } catch (err) {
      outcome = classifyResetRequestError(err)
    } finally {
      setIsSubmitting(false)
    }

    if (outcome === 'sent') setSentTo(address)
    else if (outcome === 'invalid-email') setError(RESET_REQUEST_MESSAGES.emailInvalid)
    else setError(RESET_REQUEST_MESSAGES[outcome])
  }

  return (
    <>
      {error && (
        <div
          role="alert"
          className="mb-4 rounded-md bg-destructive/10 p-3 text-sm font-medium text-destructive"
          data-testid="forgot-password-error"
        >
          {error}
        </div>
      )}
      {sentTo && (
        <div
          role="status"
          className="mb-4 rounded-md bg-emerald-500/10 p-3 text-sm font-medium text-emerald-700 dark:text-emerald-400"
          data-testid="forgot-password-sent"
        >
          {/* « e-mail » d'un seul tenant : sans nowrap, la ligne se coupait au trait d'union à 375 px. */}
          Si un compte existe pour <span className="break-words font-semibold">{sentTo}</span>,{' '}
          <span className="whitespace-nowrap">un e-mail</span> vient de partir avec un lien pour choisir un nouveau mot de
          passe. Pensez à regarder dans les courriers indésirables.
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-4" data-testid="forgot-password-form">
        <div className="space-y-2">
          <Label htmlFor="forgot-email">Adresse email</Label>
          <Input
            id="forgot-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="vous@exemple.com"
            value={email}
            onChange={(event) => onEmailChange(event.target.value)}
            className="bg-background/50"
            data-testid="forgot-password-email"
          />
        </div>
        <Button
          type="submit"
          className="w-full transition-all"
          size="lg"
          disabled={isSubmitting}
          data-testid="forgot-password-submit"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Envoi…
            </>
          ) : (
            'Envoyer le lien'
          )}
        </Button>
      </form>
    </>
  )
}
