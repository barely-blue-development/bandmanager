// Formulaires du profil (spec BAR-838 § 3, écrans 07 à 12) : nom affiché, instrument(s),
// téléphone. Un même formulaire sert à l'écran d'édition (téléphone) et à la modification sur
// place (bureau, écran 19). Vérification à l'envoi, message effacé dès qu'on tape, focus sur
// le champ en erreur ; « Enregistrer » n'est désactivé que pendant l'envoi ou si rien n'a changé.
import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { Check, Eye, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAuth } from '@/contexts/AuthContext'
import {
  INSTRUMENT_OPTIONS,
  NAME_MAX_LENGTH,
  OTHER_INSTRUMENT_MAX_LENGTH,
  buildInstruments,
  classifyProfileSaveError,
  splitInstruments,
  updateOwnProfile,
  validateDisplayName,
  type ProfileField,
  type ProfilePatch,
  type ProfileSaveFailure,
} from '@/lib/profile'
import { PHONE_ERROR_MESSAGE, PHONE_PLACEHOLDER, parsePhoneInput, phoneToInputValue } from '@/lib/phone'
import { cn } from '@/lib/utils'
import { FIELD_ERROR_BORDER, FieldError, FormAlert, InfoBox } from './profile-ui'
import { useRetryToast } from './profile-toasts'

const NBSP = '\u00a0'

/** `screen` : écran d'édition (téléphone) ; `inline` : modification sur place (bureau). */
export type ProfileFormLayout = 'screen' | 'inline'

export interface ProfileFormProps {
  layout: ProfileFormLayout
  /** Après l'enregistrement et la relecture du profil (`refreshAppUser`). */
  onSaved: () => void
  /** Bureau : « Annuler » et Échap. */
  onCancel?: () => void
}

function describedBy(...ids: Array<string | false | null | undefined>): string | undefined {
  return ids.filter(Boolean).join(' ') || undefined
}

/** Refus de la base, affiché par le formulaire (sous le champ, ou en message général). */
type SaveRefusal = Exclude<ProfileSaveFailure, { kind: 'retry' }>

/**
 * Enregistrement de sa propre fiche, un champ par envoi. En cas d'échec, on reste sur le
 * formulaire et la saisie est gardée : hors connexion (écran 16) ou erreur serveur, la
 * notification « Réessayer » relance l'envoi ; un refus de la base (contrainte 23514, droit
 * 42501) passe à `onRefused`, avec un message lisible.
 */
function useProfileSave(field: ProfileField, onSaved: () => void, onRefused: (refusal: SaveRefusal) => void) {
  const { appUser, refreshAppUser } = useAuth()
  // Notification liée au formulaire : fermée quand il disparaît (écran quitté, « Annuler » sur place).
  const { showSaveFailedToast } = useRetryToast()
  const [saving, setSaving] = useState(false)
  const busy = useRef(false)

  const save = async (patch: ProfilePatch, retry: () => void) => {
    if (!appUser || busy.current) return
    busy.current = true
    setSaving(true)
    try {
      await updateOwnProfile(appUser.email, patch)
    } catch (error) {
      // Code et message seulement : le détail d'un refus 23514 recopie la ligne refusée.
      const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown }
      console.error('[Profil] enregistrement impossible', { code, message })
      busy.current = false
      setSaving(false)
      const failure = classifyProfileSaveError(error, field)
      if (failure.kind === 'retry') showSaveFailedToast(failure.offline, retry)
      else onRefused(failure)
      return
    }
    await refreshAppUser()
    busy.current = false
    setSaving(false)
    onSaved()
  }

  return { saving, save }
}

/** Bouton principal : « Enregistrement… » et spinner pendant l'envoi. */
export const SubmitButton = forwardRef<
  HTMLButtonElement,
  {
    pending: boolean
    disabled?: boolean
    pendingLabel?: string
    className?: string
    testId: string
    children: ReactNode
  }
>(function SubmitButton({ pending, disabled = false, pendingLabel = 'Enregistrement…', className, testId, children }, ref) {
  return (
    <Button ref={ref} type="submit" disabled={pending || disabled} className={className} data-testid={testId}>
      {pending ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {pendingLabel}
        </>
      ) : (
        children
      )}
    </Button>
  )
})

interface FrameProps {
  layout: ProfileFormLayout
  formRef: RefObject<HTMLFormElement | null>
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  onCancel?: () => void
  saving: boolean
  unchanged: boolean
  /** Message général (refus de la base), en tête du formulaire ; effacé au prochain envoi. */
  formError?: string | null
  /** Préfixe des `data-testid` : `<préfixe>-form`, `-save`, `-cancel`, `-alert`. */
  testId: string
  /** Bureau : texte à gauche des boutons (compteur, aide). */
  inlineNote?: ReactNode
  children: ReactNode
}

function ProfileFormFrame({
  layout,
  formRef,
  onSubmit,
  onCancel,
  saving,
  unchanged,
  formError = null,
  testId,
  inlineNote,
  children,
}: FrameProps) {
  const alertRef = useRef<HTMLDivElement>(null)

  // Le message général est amené dans la vue (spec § 3, « Message général »).
  useEffect(() => {
    if (formError) alertRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [formError])

  const alert = formError ? (
    <FormAlert ref={alertRef} className={layout === 'screen' ? 'mb-5' : undefined}>
      <span data-testid={`${testId}-alert`}>{formError}</span>
    </FormAlert>
  ) : null

  const save = (
    <SubmitButton
      pending={saving}
      disabled={unchanged}
      className={layout === 'screen' ? 'w-full md:w-auto' : undefined}
      testId={`${testId}-save`}
    >
      Enregistrer
    </SubmitButton>
  )

  if (layout === 'inline') {
    const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
      if (event.key !== 'Escape' || saving) return
      event.preventDefault()
      event.stopPropagation()
      onCancel?.()
    }
    return (
      <form
        ref={formRef}
        noValidate
        onSubmit={onSubmit}
        onKeyDown={onKeyDown}
        className="space-y-3 bg-accent/40 px-3 py-3"
        data-testid={`${testId}-form`}
      >
        {alert}
        {children}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {inlineNote ? <span className="text-xs text-muted-foreground">{inlineNote}</span> : <span />}
          <div className="ml-auto flex gap-2">
            <Button type="button" variant="ghost" onClick={onCancel} disabled={saving} data-testid={`${testId}-cancel`}>
              Annuler
            </Button>
            {save}
          </div>
        </div>
      </form>
    )
  }

  return (
    <form ref={formRef} noValidate onSubmit={onSubmit} data-testid={`${testId}-form`}>
      {alert}
      {children}
      <div className="mt-6">{save}</div>
    </form>
  )
}

// ---------------------------------------------------------------------------
// Nom affiché (07, 08)
// ---------------------------------------------------------------------------

export function NameForm({ layout, onSaved, onCancel }: ProfileFormProps) {
  const { appUser } = useAuth()
  const initial = appUser?.name?.trim() ?? ''
  const [value, setValue] = useState(appUser?.name ?? '')
  const [error, setError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const { saving, save } = useProfileSave('name', onSaved, (refusal) => {
    if (refusal.kind === 'form') {
      setFormError(refusal.message)
    } else {
      setError(refusal.message)
      inputRef.current?.focus()
    }
  })
  const id = useId()
  const inputId = `${id}-input`
  const errorId = `${id}-error`
  const countId = `${id}-count`

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormError(null)
    const result = validateDisplayName(value)
    if (!result.ok) {
      setError(result.message)
      inputRef.current?.focus()
      return
    }
    void save({ name: result.value }, () => formRef.current?.requestSubmit())
  }

  const count = `${value.length}/${NAME_MAX_LENGTH}`
  const input = (
    <Input
      ref={inputRef}
      id={inputId}
      value={value}
      onChange={(event) => {
        setValue(event.target.value)
        setError(null)
      }}
      autoComplete="nickname"
      maxLength={NAME_MAX_LENGTH}
      autoFocus
      aria-invalid={error ? true : undefined}
      aria-describedby={describedBy(error && errorId, countId)}
      className={cn(error && FIELD_ERROR_BORDER)}
      data-testid="profile-name-input"
    />
  )

  return (
    <ProfileFormFrame
      layout={layout}
      formRef={formRef}
      onSubmit={onSubmit}
      onCancel={onCancel}
      saving={saving}
      unchanged={value.trim() === initial}
      formError={formError}
      testId="profile-name"
      inlineNote={<span id={countId}>{count} · visible sur les votes, le matériel, les encaissements</span>}
    >
      {layout === 'inline' ? (
        <>
          <Label htmlFor={inputId}>Nom affiché</Label>
          {input}
          {error && <FieldError id={errorId}>{error}</FieldError>}
        </>
      ) : (
        <div className="space-y-2">
          <Label htmlFor={inputId}>Nom affiché</Label>
          {input}
          <div className="flex items-start justify-between gap-3">
            {error ? <FieldError id={errorId}>{error}</FieldError> : <span />}
            <span id={countId} className="shrink-0 text-xs leading-5 text-muted-foreground">
              {count}
            </span>
          </div>
        </div>
      )}
    </ProfileFormFrame>
  )
}

// ---------------------------------------------------------------------------
// Instrument(s) (09, 10)
// ---------------------------------------------------------------------------

const chipTestId = (label: string) =>
  `profile-instrument-${label.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()}`

/** Puce à cocher : l'état passe par `aria-pressed` et par la coche, pas seulement par la couleur. */
function InstrumentChip({
  label,
  pressed,
  onToggle,
  autoFocus,
}: {
  label: string
  pressed: boolean
  onToggle: () => void
  autoFocus?: boolean
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onToggle}
      autoFocus={autoFocus}
      data-testid={chipTestId(label)}
      className={cn(
        'inline-flex h-11 items-center gap-1.5 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
        pressed
          ? 'border-primary bg-primary/10 text-primary dark:bg-primary/15'
          : 'border-input bg-background text-foreground hover:bg-accent'
      )}
    >
      {pressed && <Check className="h-4 w-4" aria-hidden="true" />}
      {label}
    </button>
  )
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value, index) => value === b[index])

export function InstrumentsForm({ layout, onSaved, onCancel }: ProfileFormProps) {
  const { appUser } = useAuth()
  const [initial] = useState(() => splitInstruments(appUser?.instruments))
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set(initial.selected))
  const [otherChecked, setOtherChecked] = useState(initial.other !== null)
  const [otherText, setOtherText] = useState(initial.other ?? '')
  const [error, setError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const otherRef = useRef<HTMLInputElement>(null)
  const focusOther = useRef(false)
  const formRef = useRef<HTMLFormElement>(null)
  // Un refus de la base ne vise pas une puce en particulier : toujours en message général.
  const { saving, save } = useProfileSave('instruments', onSaved, (refusal) => setFormError(refusal.message))
  const id = useId()
  const otherId = `${id}-other`
  const otherHelpId = `${id}-other-help`
  const errorId = `${id}-error`

  // « Autre » coché : le focus passe dans le champ qui apparaît.
  useEffect(() => {
    if (!otherChecked || !focusOther.current) return
    focusOther.current = false
    otherRef.current?.focus()
  }, [otherChecked])

  const before = buildInstruments(initial.selected, initial.other !== null, initial.other ?? '')
  const now = buildInstruments(selected, otherChecked, otherText)
  const unchanged = before.ok && now.ok && sameList(before.value, now.value)

  const toggle = (option: string) => {
    setSelected((previous) => {
      const next = new Set(previous)
      if (next.has(option)) next.delete(option)
      else next.add(option)
      return next
    })
  }

  const toggleOther = () => {
    focusOther.current = !otherChecked
    setOtherChecked(!otherChecked)
    setError(null)
  }

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormError(null)
    const result = buildInstruments(selected, otherChecked, otherText)
    if (!result.ok) {
      // Les erreurs de saisie portent sur « Autre », seul champ libre ; sinon, message général.
      if (otherChecked) {
        setError(result.message)
        otherRef.current?.focus()
      } else {
        setFormError(result.message)
      }
      return
    }
    void save({ instruments: result.value }, () => formRef.current?.requestSubmit())
  }

  return (
    <ProfileFormFrame
      layout={layout}
      formRef={formRef}
      onSubmit={onSubmit}
      onCancel={onCancel}
      saving={saving}
      unchanged={unchanged}
      formError={formError}
      testId="profile-instruments"
    >
      <fieldset className="space-y-3">
        <legend className={layout === 'inline' ? 'text-sm font-medium leading-none' : 'sr-only'}>Instrument(s)</legend>
        <div className="flex flex-wrap gap-2">
          {INSTRUMENT_OPTIONS.map((option, index) => (
            <InstrumentChip
              key={option}
              label={option}
              pressed={selected.has(option)}
              onToggle={() => toggle(option)}
              autoFocus={index === 0}
            />
          ))}
          <InstrumentChip label="Autre" pressed={otherChecked} onToggle={toggleOther} />
        </div>
        {otherChecked && (
          <div className="space-y-2 pt-1">
            <Label htmlFor={otherId}>Autre instrument</Label>
            <Input
              ref={otherRef}
              id={otherId}
              value={otherText}
              onChange={(event) => {
                setOtherText(event.target.value)
                setError(null)
              }}
              placeholder={`Ex.${NBSP}: saxophone`}
              maxLength={OTHER_INSTRUMENT_MAX_LENGTH}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : otherHelpId}
              className={cn(error && FIELD_ERROR_BORDER)}
              data-testid="profile-instruments-other-input"
            />
            {error ? (
              <FieldError id={errorId}>{error}</FieldError>
            ) : (
              <p id={otherHelpId} className="text-xs text-muted-foreground">
                Un seul instrument, 30 caractères au plus.
              </p>
            )}
          </div>
        )}
      </fieldset>
    </ProfileFormFrame>
  )
}

// ---------------------------------------------------------------------------
// Téléphone (11, 12)
// ---------------------------------------------------------------------------

export function PhoneForm({ layout, onSaved, onCancel }: ProfileFormProps) {
  const { appUser } = useAuth()
  const initialPhone = appUser?.phone ?? null
  const [value, setValue] = useState(() => phoneToInputValue(initialPhone))
  const [error, setError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const { saving, save } = useProfileSave('phone', onSaved, (refusal) => {
    if (refusal.kind === 'form') {
      setFormError(refusal.message)
    } else {
      setError(refusal.message)
      inputRef.current?.focus()
    }
  })
  const id = useId()
  const inputId = `${id}-input`
  const errorId = `${id}-error`
  const infoId = `${id}-info`

  const parsed = parsePhoneInput(value)
  const unchanged = parsed.ok && parsed.e164 === initialPhone

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setFormError(null)
    const result = parsePhoneInput(value)
    if (!result.ok) {
      setError(PHONE_ERROR_MESSAGE)
      inputRef.current?.focus()
      return
    }
    // Toujours le format E.164 (`+33612345678`), jamais l'affichage groupé.
    void save({ phone: result.e164 }, () => formRef.current?.requestSubmit())
  }

  return (
    <ProfileFormFrame
      layout={layout}
      formRef={formRef}
      onSubmit={onSubmit}
      onCancel={onCancel}
      saving={saving}
      unchanged={unchanged}
      formError={formError}
      testId="profile-phone"
    >
      <div className="space-y-2">
        <Label htmlFor={inputId}>Numéro de téléphone</Label>
        <Input
          ref={inputRef}
          id={inputId}
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={value}
          onChange={(event) => {
            setValue(event.target.value)
            setError(null)
          }}
          placeholder={PHONE_PLACEHOLDER}
          autoFocus
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(error && errorId, infoId)}
          className={cn(error && FIELD_ERROR_BORDER)}
          data-testid="profile-phone-input"
        />
        {error && <FieldError id={errorId}>{error}</FieldError>}
      </div>
      <InfoBox id={infoId} icon={Eye} className={layout === 'screen' ? 'mt-4' : undefined}>
        Visible par <span className="font-medium text-foreground">tous les membres du groupe</span>. Videz le champ puis
        enregistrez pour retirer votre numéro.
      </InfoBox>
    </ProfileFormFrame>
  )
}
