import { NavLink } from 'react-router-dom'
import {
  BarChart3,
  Calendar,
  ClipboardCheck,
  MapPin,
  Music,
  Settings,
  Users,
  Building2,
  Package,
  Mail,
} from 'lucide-react'
import { cn } from '../../lib/utils'

const navItems = [
  { to: '/concerts',  icon: Music,          label: 'Concerts' },
  { to: '/decisions', icon: ClipboardCheck, label: 'Décisions' },
  { to: '/equipment', icon: Package,        label: 'Matériel' },
  { to: '/calendar',  icon: Calendar,       label: 'Calendrier' },
  { to: '/emails',    icon: Mail,           label: 'Emails' },
  { to: '/map',       icon: MapPin,         label: 'Carte' },
  { to: '/stats',     icon: BarChart3,      label: 'Stats' },
  { to: '/contacts',  icon: Users,          label: 'Contacts' },
  { to: '/venues',    icon: Building2,      label: 'Lieux' },
  { to: '/settings',  icon: Settings,       label: 'Paramètres' },
]

export function MobileNav() {
  return (
    <nav className="fixed bottom-0 left-0 right-0 z-50 border-t bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 safe-bottom md:hidden shadow-[0_-1px_10px_rgba(0,0,0,0.2)]">
      <div className="flex h-16 items-center overflow-x-auto scrollbar-none scroll-smooth px-2 gap-1">
        {navItems.map(({ to, icon: Icon, label }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              cn(
                'relative flex shrink-0 flex-col items-center justify-center gap-1 py-1 text-[10px] transition-colors w-16',
                isActive
                  ? 'text-primary'
                  : 'text-muted-foreground hover:text-foreground'
              )
            }
          >
            {({ isActive }) => (
              <>
                <div className={cn(
                  "flex items-center justify-center rounded-full w-10 h-7 transition-all duration-300",
                  isActive ? "bg-primary/10" : ""
                )}>
                  <Icon className={cn("h-5 w-5", isActive ? "scale-110" : "")} />
                </div>
                <span className="font-medium">{label}</span>
                {isActive && (
                  <span className="absolute -top-[1px] left-1/2 h-[2px] w-8 -translate-x-1/2 bg-primary rounded-full transition-all" />
                )}
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  )
}
