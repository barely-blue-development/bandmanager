import { NavLink } from 'react-router-dom'
import { useAuth } from '../../contexts/AuthContext'
import { Card, CardContent } from '../../components/ui/card'
import { ChevronRight, Users, Bell, Palette } from 'lucide-react'

const settingsItems = [
  { to: '/settings/users', icon: Users, label: 'Gestion des utilisateurs', adminOnly: true },
  { to: '/settings/notifications', icon: Bell, label: 'Notifications', adminOnly: false },
  { to: '/settings/appearance', icon: Palette, label: 'Apparence', adminOnly: false },
]

export function SettingsPage() {
  const { isAdmin } = useAuth()

  const filteredItems = settingsItems.filter(item => !item.adminOnly || isAdmin)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Paramètres</h1>
        <p className="text-muted-foreground">Configurez votre application.</p>
      </div>

      <div className="space-y-2">
        {filteredItems.map(({ to, icon: Icon, label }) => (
          <NavLink key={to} to={to}>
            <Card className="transition-colors hover:bg-accent">
              <CardContent className="flex items-center gap-4 p-4">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10">
                  <Icon className="h-5 w-5 text-primary" />
                </div>
                <span className="flex-1 font-medium">{label}</span>
                <ChevronRight className="h-5 w-5 text-muted-foreground" />
              </CardContent>
            </Card>
          </NavLink>
        ))}
      </div>
    </div>
  )
}
