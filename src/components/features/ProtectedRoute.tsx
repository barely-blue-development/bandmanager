import { useEffect } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { Loader2 } from 'lucide-react'
import { ProfileLoadError } from './ProfileLoadError'
import { RESET_PASSWORD_PATH } from '@/lib/auth-links'
import { useHostBand } from '@/hooks/useHostBand'
import { bandRedirectUrl, replaceLocation } from '@/lib/bands'

interface ProtectedRouteProps {
  children: React.ReactNode
  requireAdmin?: boolean
}

function FullScreenSpinner({ label }: { label?: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center" role={label ? 'status' : undefined}>
      <Loader2 className="h-8 w-8 animate-spin text-primary" aria-hidden={label ? true : undefined} />
      {label && <span className="sr-only">{label}</span>}
    </div>
  )
}

export function ProtectedRoute({ children, requireAdmin = false }: ProtectedRouteProps) {
  const { isLoading, isAuthenticated, isActive, isAdmin, profileLoadFailed, isPasswordRecovery, band } = useAuth()
  const location = useLocation()
  const hostBand = useHostBand()

  // Compte actif connecté sur l'adresse d'un autre groupe (BAR-1173) : renvoyé vers l'adresse du
  // sien. Pur confort : la RLS borne déjà les données au groupe du compte, quelle que soit
  // l'adresse ; sans groupe lisible, pas de redirection. Jamais pendant une session de lien
  // d'e-mail (BAR-1182) : elle ne suit pas d'une adresse à l'autre, le nouveau mot de passe se
  // choisit donc là où le lien l'a ouverte (Supabase renvoie vers la Site URL si l'adresse du
  // groupe n'est pas autorisée). Le renvoi vient à la connexion suivante.
  const bandRedirect =
    !isLoading && isAuthenticated && !isPasswordRecovery && isActive && !profileLoadFailed
      ? bandRedirectUrl({ hostBand, accountBand: band, origin: window.location.origin, pathname: location.pathname })
      : null

  useEffect(() => {
    if (bandRedirect) replaceLocation(bandRedirect)
  }, [bandRedirect])

  if (isLoading) {
    return <FullScreenSpinner />
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />
  }

  // Session ouverte par un lien d'e-mail (voir `isPasswordRecovery`) : elle ne mène qu'à l'écran
  // du nouveau mot de passe, quel que soit l'onglet ou la page demandée (BAR-1182).
  if (isPasswordRecovery) {
    return <Navigate to={RESET_PASSWORD_PATH} replace />
  }

  // Profil illisible (réseau, serveur) : on ne sait pas si le compte est actif. L'appli ne
  // s'affiche pas (une erreur n'ouvre jamais l'accès), et ce n'est pas un refus non plus :
  // écran 05, qui laisse la place à la page dès que le profil est relu (BAR-843, recette BAR-905).
  if (profileLoadFailed) {
    return <ProfileLoadError />
  }

  if (!isActive) {
    return <Navigate to="/access-denied" replace />
  }

  if (bandRedirect) {
    return <FullScreenSpinner label="Ouverture de l’adresse de votre groupe…" />
  }

  if (requireAdmin && !isAdmin) {
    return <Navigate to="/" replace />
  }

  return <>{children}</>
}
