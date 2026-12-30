// Page Paramètres > Profil (spec BAR-838 § 2, écrans 01 à 04, 06 et 19 ; BAR-843).
// Lit le profil du contexte d'authentification (déjà chargé par ProtectedRoute) : pas d'attente
// à l'ouverture. Seules la connexion précédente et l'état push de l'appareil se chargent ici.
// Profil illisible (écran 05) : ProtectedRoute affiche ProfileLoadError à la place de l'appli.
import { useEffect, useId, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Eye, Info, Mail, Palette } from 'lucide-react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { useAuth } from '@/contexts/AuthContext'
import { DESKTOP_MEDIA_QUERY, useMediaQuery } from '@/hooks/useMediaQuery'
import { memberDisplayName, roleLabel } from '@/lib/app-users'
import { getStoredBandName } from '@/lib/group-settings'
import { memberColorName } from '@/lib/member-colors'
import { formatPhoneForDisplay } from '@/lib/phone'
import {
  fetchPreviousLogin,
  formatInstruments,
  formatPreviousLogin,
  signInMethods,
  signInMethodsLabel,
  type SignInMethods,
} from '@/lib/profile'
import { getPushNotificationStatus } from '@/lib/push-notifications'
import { readStoredTheme, type Theme } from '@/lib/theme'
import { cn, nameInitials } from '@/lib/utils'
import { GoogleLogo } from './profile-ui'
import { EditableRow, ProfileHelp, ProfileSectionBlock, ReadOnlyRow, StackedRow } from './ProfileRows'
import { InstrumentsForm, NameForm, PhoneForm, type ProfileFormProps } from './ProfileForms'
import { ProfileSignOut } from './ProfileSignOut'
import { FROM_PROFILE_STATE, PROFILE_PATH, useProfileReturn, type ProfileRowKey } from './profile-return'
import { showSavedToast } from './profile-toasts'

const THEME_LABELS: Record<Theme, string> = { system: 'Système', light: 'Clair', dark: 'Sombre' }

const INLINE_LINK = 'font-medium text-primary underline underline-offset-4'

/** Lignes modifiables sur place au bureau (écran 19). Mot de passe et Mes données gardent leur route. */
type InlineRow = 'name' | 'instruments' | 'phone'

const INLINE_FORMS: Record<InlineRow, (props: ProfileFormProps) => ReactNode> = {
  name: NameForm,
  instruments: InstrumentsForm,
  phone: PhoneForm,
}

const isInlineRow = (row: ProfileRowKey): row is InlineRow => row in INLINE_FORMS

/** Clic gauche simple : un Ctrl/⌘-clic ou un clic du milieu ouvre toujours l'écran dans un onglet. */
const isPlainClick = (event: MouseEvent) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey

type Loadable<T> = { status: 'loading' } | { status: 'error' } | { status: 'ready'; value: T }

const LOADING: Loadable<never> = { status: 'loading' }

/**
 * Donnée chargée à part de la page, relue quand `key` change (`null` : rien à charger).
 * Le résultat est rangé avec sa clé : quand `key` change (autre compte), l'ancienne valeur
 * disparaît et la ligne repasse en chargement jusqu'à la réponse pour la nouvelle clé.
 */
function useLoadable<T>(key: string | null, load: (key: string) => Promise<T>, context: string): Loadable<T> {
  const [result, setResult] = useState<{ key: string; state: Loadable<T> } | null>(null)
  useEffect(() => {
    if (key === null) return
    let cancelled = false
    load(key).then(
      (value) => {
        if (!cancelled) setResult({ key, state: { status: 'ready', value } })
      },
      (error) => {
        console.error(`[Profil] ${context} indisponible`, error)
        if (!cancelled) setResult({ key, state: { status: 'error' } })
      }
    )
    return () => {
      cancelled = true
    }
  }, [key, load, context])
  return result !== null && result.key === key ? result.state : LOADING
}

/** Valeur chargée à part : barre de squelette, puis la valeur, ou « Indisponible » (écran 05). */
function LoadableValue<T>({ state, children }: { state: Loadable<T>; children: (value: T) => ReactNode }) {
  if (state.status === 'loading') {
    return (
      <>
        <Skeleton className="my-0.5 h-4 w-20" aria-hidden="true" />
        <span className="sr-only">Chargement…</span>
      </>
    )
  }
  if (state.status === 'error') return <>Indisponible</>
  return <>{children(state.value)}</>
}

function SignInMethodValue({ methods }: { methods: SignInMethods }) {
  const label = signInMethodsLabel(methods)
  if (!label) return <span>Indisponible</span>
  return (
    <span className="flex items-center gap-1.5">
      {methods.google ? <GoogleLogo /> : <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />}
      <span>{label}</span>
    </span>
  )
}

function ColorSwatch({ color }: { color: string | null }) {
  if (!color) {
    return <span className="h-4 w-4 shrink-0 rounded-full border border-dashed border-muted-foreground" aria-hidden="true" />
  }
  return (
    <span
      className="h-4 w-4 shrink-0 rounded-full ring-1 ring-inset ring-black/10 dark:ring-white/20"
      style={{ background: color }}
      aria-hidden="true"
    />
  )
}

export function ProfilePage() {
  const { user, appUser, isAdmin } = useAuth()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const profileReturn = useProfileReturn()
  const [inline, setInline] = useState<InlineRow | null>(null)
  const rows = useRef<Partial<Record<ProfileRowKey, HTMLAnchorElement | null>>>({})
  const focusAfterInline = useRef<ProfileRowKey | null>(null)
  const colorHelpId = useId()
  const phoneHelpId = useId()
  const emailHelpId = useId()

  const previousLogin = useLoadable(appUser?.email ?? null, fetchPreviousLogin, 'connexion précédente')
  const push = useLoadable('this-device', loadPushSubscribed, 'état des notifications')

  // Retour d'un écran d'édition : même position de défilement, focus sur la ligne touchée ou
  // modifiée (A7). Écran ouvert sans la ligne (lien direct, page rechargée, BAR-997) : pas de
  // position à rendre, le navigateur amène la ligne dans la vue si besoin.
  useEffect(() => {
    const back = profileReturn?.consume()
    if (!back) return
    const row = rows.current[back.row]
    if (back.scrollY === null) {
      row?.focus()
      return
    }
    window.scrollTo({ top: back.scrollY })
    row?.focus({ preventScroll: true })
  }, [profileReturn])

  // Bureau : à la fermeture de l'édition sur place, le focus revient sur la ligne.
  useEffect(() => {
    if (inline !== null || !focusAfterInline.current) return
    rows.current[focusAfterInline.current]?.focus()
    focusAfterInline.current = null
  }, [inline])

  // ProtectedRoute n'affiche la page qu'avec un profil actif chargé (sinon écran 05 ou refus).
  if (!appUser) return null

  const displayName = memberDisplayName(appUser)
  const instruments = formatInstruments(appUser.instruments)
  const color = appUser.color?.trim() || null
  const methods = signInMethods(user)
  // Groupe du compte (BAR-1173), sinon le nom saisi sur cet appareil (page Groupe, avant le multi-groupe).
  const bandName = appUser.band?.name || getStoredBandName()
  const avatarUrl = typeof user?.user_metadata?.avatar_url === 'string' ? user.user_metadata.avatar_url : undefined
  const openInline = isDesktop ? inline : null

  const closeInline = () => {
    focusAfterInline.current = inline
    setInline(null)
  }

  const onRowClick = (row: ProfileRowKey) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (isDesktop && isInlineRow(row) && isPlainClick(event)) {
      event.preventDefault()
      setInline(row)
      return
    }
    profileReturn?.remember(row)
  }

  const rowRef = (row: ProfileRowKey) => (element: HTMLAnchorElement | null) => {
    rows.current[row] = element
  }

  const editRow = (row: InlineRow, label: string, value: string, describedBy?: string) => {
    if (openInline === row) {
      const Form = INLINE_FORMS[row]
      return (
        <Form
          key={row}
          layout="inline"
          onCancel={closeInline}
          onSaved={() => {
            closeInline()
            showSavedToast()
          }}
        />
      )
    }
    return (
      <EditableRow
        key={row}
        ref={rowRef(row)}
        to={`${PROFILE_PATH}/${row}`}
        state={FROM_PROFILE_STATE}
        label={label}
        value={value}
        onClick={onRowClick(row)}
        describedBy={describedBy}
        testId={`profile-row-${row}`}
      />
    )
  }

  // Aide de la couleur (spec § 2 ; admin sans couleur : texte de Zoé, BAR-948).
  const usersLink = (
    <Link to="/settings/users" className={INLINE_LINK} data-testid="profile-color-users-link">
      Utilisateurs
    </Link>
  )
  let colorHelp: ReactNode
  if (color) {
    colorHelp = isAdmin ? (
      <>Couleur attribuée par un administrateur. Vous pouvez la changer dans {usersLink}.</>
    ) : (
      'Couleur attribuée par un administrateur.'
    )
  } else {
    colorHelp = isAdmin ? (
      <>Aucune couleur pour l’instant. Vous pouvez vous en attribuer une dans {usersLink}.</>
    ) : (
      'Aucune couleur pour l’instant. Un administrateur peut vous en attribuer une.'
    )
  }

  return (
    <div className="space-y-6" data-testid="profile-page">
      <div>
        <h2 className="text-xl font-semibold">Profil</h2>
        <p className="text-sm text-muted-foreground">Gérez vos informations personnelles.</p>
      </div>

      <div className="flex flex-col items-center gap-3 text-center" data-testid="profile-identity">
        <Avatar
          className={cn('h-20 w-20', color && 'ring-2 ring-offset-2 ring-offset-card')}
          style={color ? ({ '--tw-ring-color': color } as CSSProperties) : undefined}
        >
          <AvatarImage src={avatarUrl} alt="" />
          <AvatarFallback className="text-2xl">{nameInitials(appUser.name, appUser.email[0]?.toUpperCase())}</AvatarFallback>
        </Avatar>
        <div className="space-y-1">
          <p className="text-lg font-semibold leading-tight">{displayName}</p>
          {instruments && <p className="text-sm text-muted-foreground">{instruments}</p>}
        </div>
      </div>

      <ProfileSectionBlock title="Mon groupe">
        <ReadOnlyRow label="Groupe" testId="profile-row-group">
          {bandName ? <span className="truncate text-foreground">{bandName}</span> : <span>Non renseigné</span>}
        </ReadOnlyRow>
        <ReadOnlyRow label="Rôle" testId="profile-row-role">
          <Badge variant={isAdmin ? 'default' : 'secondary'}>{roleLabel(appUser.role)}</Badge>
        </ReadOnlyRow>
      </ProfileSectionBlock>

      <ProfileSectionBlock
        title="Identité"
        help={
          <ProfileHelp id={colorHelpId} icon={Palette}>
            {colorHelp}
          </ProfileHelp>
        }
      >
        {editRow('name', 'Nom affiché', appUser.name?.trim() ?? '')}
        <ReadOnlyRow label="Ma couleur" describedBy={colorHelpId} testId="profile-row-color">
          <ColorSwatch color={color} />
          <span>{color ? memberColorName(color) : 'Non attribuée'}</span>
        </ReadOnlyRow>
      </ProfileSectionBlock>

      <ProfileSectionBlock
        title="Dans le groupe"
        help={
          <ProfileHelp id={phoneHelpId} icon={Eye}>
            Votre téléphone est visible par tous les membres du groupe.
          </ProfileHelp>
        }
      >
        {editRow('instruments', 'Instrument(s)', instruments)}
        {editRow('phone', 'Téléphone', formatPhoneForDisplay(appUser.phone), phoneHelpId)}
      </ProfileSectionBlock>

      <ProfileSectionBlock
        title="Compte"
        help={
          <ProfileHelp id={emailHelpId} icon={Info}>
            Pour changer d’adresse e-mail, contactez un administrateur.
          </ProfileHelp>
        }
      >
        <StackedRow label="E-mail" describedBy={emailHelpId} testId="profile-row-email">
          {appUser.email}
        </StackedRow>
        <ReadOnlyRow label="Connexion" testId="profile-row-sign-in">
          <SignInMethodValue methods={methods} />
        </ReadOnlyRow>
        {/* Empilée comme l'e-mail : « Aujourd’hui, 9 h 05 » ne tient pas à côté du libellé à 375 px (Susan, BAR-947). */}
        <StackedRow label="Connexion précédente" testId="profile-row-previous-login">
          <LoadableValue state={previousLogin}>{(iso) => formatPreviousLogin(iso)}</LoadableValue>
        </StackedRow>
        {methods.email && (
          <EditableRow
            ref={rowRef('password')}
            to={`${PROFILE_PATH}/password`}
            state={FROM_PROFILE_STATE}
            label="Changer mon mot de passe"
            value={null}
            onClick={onRowClick('password')}
            testId="profile-row-password"
          />
        )}
      </ProfileSectionBlock>

      <ProfileSectionBlock title="Préférences">
        <EditableRow
          to="/settings/notifications"
          label="Notifications"
          value={<LoadableValue state={push}>{(on) => (on ? 'Activées' : 'Désactivées')}</LoadableValue>}
          testId="profile-row-notifications"
        />
        <EditableRow to="/settings/theme" label="Thème" value={THEME_LABELS[readStoredTheme()]} testId="profile-row-theme" />
      </ProfileSectionBlock>

      <ProfileSectionBlock title="Mes données">
        <EditableRow
          ref={rowRef('data')}
          to={`${PROFILE_PATH}/data`}
          state={FROM_PROFILE_STATE}
          label="Télécharger ou supprimer"
          value={null}
          onClick={onRowClick('data')}
          testId="profile-row-data"
        />
      </ProfileSectionBlock>

      <ProfileSignOut />
    </div>
  )
}

/** Abonnement push de CET appareil (même source que la page Notifications, BAR-849). */
async function loadPushSubscribed(): Promise<boolean> {
  return (await getPushNotificationStatus()).subscribed
}
