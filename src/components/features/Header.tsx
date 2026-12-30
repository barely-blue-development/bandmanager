import { useAuth } from '../../contexts/AuthContext'
import { roleLabel } from '../../lib/app-users'
import { nameInitials } from '../../lib/utils'
import { Avatar, AvatarFallback, AvatarImage } from '../ui/avatar'
import { Button } from '../ui/button'
import { LogOut, Music } from 'lucide-react'
import { BetaMenu } from './BetaMenu'

export function Header() {
  const { user, appUser, band, signOut } = useAuth()

  const initials = nameInitials(appUser?.name, user?.email?.[0]?.toUpperCase() || '?')

  return (
    <header className="glass-header">
      <div className="flex h-14 items-center justify-between gap-3 px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Music className="h-6 w-6 shrink-0 text-primary" />
          {/* Groupe du compte connecté (BAR-1173) ; le nom du produit tant qu'il n'est pas connu. */}
          <span className="truncate font-semibold" data-testid="header-band-name">
            {band?.name || 'Band Manager'}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {/* Liens de la bêta fermée (BAR-1186) : absent sans adresse configurée. */}
          <BetaMenu />
          <div className="hidden text-right text-sm sm:block">
            <p className="font-medium">{appUser?.name || user?.email}</p>
            {/* « Membre » / « Administrateur », comme sur la page Profil (Susan, BAR-947). */}
            {appUser && <p className="text-xs text-muted-foreground">{roleLabel(appUser.role)}</p>}
          </div>
          <Avatar className="h-8 w-8">
            <AvatarImage src={user?.user_metadata?.avatar_url} alt={appUser?.name || ''} />
            <AvatarFallback>{initials}</AvatarFallback>
          </Avatar>
          {/* Cible de 44 × 44 px : la taille `icon` de Button, sans surcharge (BAR-1231). */}
          <Button variant="ghost" size="icon" onClick={() => signOut()} title="Se déconnecter">
            <LogOut className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </header>
  )
}
