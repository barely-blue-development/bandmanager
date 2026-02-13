import { NavLink } from 'react-router-dom'
import { BarChart3, Calendar, MapPin, Music, Settings, Users, Building2, Package, Mail } from 'lucide-react'
import { cn } from '../../lib/utils'

const navItems = [
  { to: '/concerts', icon: Music, label: 'Concerts' },
  { to: '/equipment', icon: Package, label: 'Matériel' },
  { to: '/calendar', icon: Calendar, label: 'Calendrier' },
  { to: '/map', icon: MapPin, label: 'Carte' },
  { to: '/stats', icon: BarChart3, label: 'Stats' },
  { to: '/contacts', icon: Users, label: 'Contacts' },
  { to: '/venues', icon: Building2, label: 'Lieux' },
  { to: '/emails', icon: Mail, label: 'Emails' },
  { to: '/settings', icon: Settings, label: 'Paramètres' },
]

export function MobileNav() {
  return (
    <nav className="fixed bottom-0 left-0 right-0 z-50 border-t bg-background safe-bottom md:hidden">
      <div className="flex h-16 items-center justify-around">
        {navItems.map(({ to, icon: Icon, label }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              cn(
                'flex flex-col items-center justify-center gap-1 px-3 py-2 text-xs touch-target',
                isActive
                  ? 'text-primary'
                  : 'text-muted-foreground hover:text-foreground'
              )
            }
          >
            <Icon className="h-5 w-5" />
            <span>{label}</span>
          </NavLink>
        ))}
      </div>
    </nav>
  )
}
