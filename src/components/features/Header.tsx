import { useAuth } from '../../contexts/AuthContext'
import { roleLabel } from '../../lib/app-users'
import { nameInitials } from '../../lib/utils'
import { Avatar, AvatarFallback, AvatarImage } from '../ui/avatar'
import { Button } from '../ui/button'
import { LogOut, Music } from 'lucide-react'
import { BetaMenu } from './BetaMenu'

export function Header() {
  const { user, appUser, signOut } = useAuth()

  const initials = nameInitials(appUser?.name, user?.email?.[0]?.toUpperCase() || '?')

  return (
    <header className="glass-header">
      <div className="flex h-14 items-center justify-between px-4">
        <div className="flex items-center gap-2">
          <Music className="h-6 w-6 text-primary" />
          <span className="font-semibold">Band Manager</span>
        </div>
        <div className="flex items-center gap-3">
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
          <Button
            variant="ghost"
            size="icon"
            onClick={() => signOut()}
            className="h-8 w-8"
            title="Se déconnecter"
          >
            <LogOut className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </header>
  )
}
