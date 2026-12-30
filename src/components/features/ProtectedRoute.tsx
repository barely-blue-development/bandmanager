import { Navigate, useLocation } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { Loader2 } from 'lucide-react'
import { ProfileLoadError } from './ProfileLoadError'
import { RESET_PASSWORD_PATH } from '@/lib/auth-links'

interface ProtectedRouteProps {
  children: React.ReactNode
  requireAdmin?: boolean
}

export function ProtectedRoute({ children, requireAdmin = false }: ProtectedRouteProps) {
  const { isLoading, isAuthenticated, isActive, isAdmin, profileLoadFailed, isPasswordRecovery } = useAuth()
  const location = useLocation()

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    )
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />
  }

  // Lien « mot de passe oublié » revenu ailleurs que sur son écran (adresse de retour non autorisée :
  // Supabase renvoie alors vers la Site URL) : le nouveau mot de passe d'abord (BAR-1182).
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

  if (requireAdmin && !isAdmin) {
    return <Navigate to="/" replace />
  }

  return <>{children}</>
}
