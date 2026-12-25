// Écrans 18 et 18 bis : « Mes données » (spec BAR-838 § 3). La demande de copie ou de
// suppression passe par un administrateur actif du groupe, par e-mail prérempli (`mailto:`).
import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { Info, Mail, RotateCw } from 'lucide-react'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { useAuth } from '@/contexts/AuthContext'
import { memberDisplayName } from '@/lib/app-users'
import { buildDataRequestMailto, listOtherActiveAdmins, type GroupAdmin } from '@/lib/profile'
import { nameInitials } from '@/lib/utils'
import { EditScreen } from './profile-ui'
import { ProfileHelp, ProfileSectionBlock } from './ProfileRows'
import { useScrollToTopOnMount } from './profile-return'

const NBSP = '\u00a0'

type AdminsState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; admins: GroupAdmin[] }

const INLINE_LINK = 'font-medium text-primary underline underline-offset-4'

export function ProfileDataScreen() {
  useScrollToTopOnMount()
  const { appUser, isAdmin } = useAuth()
  const email = appUser?.email ?? ''
  const [state, setState] = useState<AdminsState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const helpId = useId()

  useEffect(() => {
    if (!email) return
    let cancelled = false
    listOtherActiveAdmins(email).then(
      (admins) => {
        if (!cancelled) setState({ status: 'ready', admins })
      },
      (error) => {
        console.error('[Profil] administrateurs indisponibles', error)
        if (!cancelled) setState({ status: 'error' })
      }
    )
    return () => {
      cancelled = true
    }
  }, [email, attempt])

  const retry = () => {
    setState({ status: 'loading' })
    setAttempt((value) => value + 1)
  }

  const hasAdmins = state.status === 'ready' && state.admins.length > 0

  return (
    <EditScreen
      title="Mes données"
      description="Vous pouvez demander une copie de vos données ou leur suppression. Pour l’instant, la demande est traitée par un administrateur du groupe."
    >
      <ProfileSectionBlock
        title="Administrateurs"
        help={
          hasAdmins && (
            <ProfileHelp id={helpId} icon={Info}>
              «{NBSP}Écrire{NBSP}» ouvre votre messagerie avec un message prêt à envoyer.
            </ProfileHelp>
          )
        }
      >
        {state.status === 'loading' && <AdminsSkeleton />}
        {state.status === 'error' && (
          <div role="alert" className="space-y-3 px-3 py-3 text-sm text-muted-foreground" data-testid="profile-data-error">
            <p>Impossible de charger la liste des administrateurs.</p>
            <Button variant="outline" className="w-full" onClick={retry} data-testid="profile-data-retry">
              <RotateCw className="h-4 w-4" aria-hidden="true" />
              Réessayer
            </Button>
          </div>
        )}
        {state.status === 'ready' &&
          state.admins.map((admin) => {
            const name = memberDisplayName({ email: admin.email, name: admin.name ?? '' })
            return (
              <div key={admin.email} className="flex min-h-14 items-center gap-3 px-3 py-2" data-testid="profile-data-admin">
                <Avatar className="h-8 w-8">
                  <AvatarFallback className="text-xs">{nameInitials(name)}</AvatarFallback>
                </Avatar>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{name}</span>
                  <span className="block break-all text-xs text-muted-foreground">{admin.email}</span>
                </span>
                {appUser && (
                  <Button asChild variant="outline" className="shrink-0 px-3">
                    <a
                      href={buildDataRequestMailto(admin, appUser)}
                      aria-label={`Écrire à ${name}`}
                      aria-describedby={helpId}
                      data-testid="profile-data-write"
                    >
                      <Mail className="h-4 w-4" aria-hidden="true" />
                      Écrire
                    </a>
                  </Button>
                )}
              </div>
            )
          })}
        {state.status === 'ready' && state.admins.length === 0 && (
          <p className="px-3 py-3 text-sm text-muted-foreground" data-testid="profile-data-no-admin">
            {isAdmin ? (
              <>
                Vous êtes le seul administrateur du groupe. Pour qu’une autre personne traite votre demande, nommez un
                second administrateur dans{' '}
                <Link to="/settings/users" className={INLINE_LINK}>
                  Utilisateurs
                </Link>
                .
              </>
            ) : (
              'Aucun administrateur actif pour l’instant. Parlez-en au groupe.'
            )}
          </p>
        )}
      </ProfileSectionBlock>

      <div className="mt-6 space-y-1 text-sm text-muted-foreground">
        <p className="font-medium text-foreground">Si vous quittez le groupe</p>
        <p>Votre compte est désactivé et votre nom reste dans l’historique (concerts, votes, encaissements).</p>
      </div>
    </EditScreen>
  )
}

function AdminsSkeleton() {
  return (
    <div aria-busy="true" className="divide-y">
      <span className="sr-only">Chargement des administrateurs…</span>
      {[0, 1].map((row) => (
        <div key={row} className="flex min-h-14 items-center gap-3 px-3 py-2">
          <Skeleton className="h-8 w-8 rounded-full" />
          <div className="flex-1 space-y-1.5">
            <Skeleton className="h-4 w-24" />
            <Skeleton className="h-3 w-40" />
          </div>
          <Skeleton className="h-11 w-24" />
        </div>
      ))}
    </div>
  )
}
