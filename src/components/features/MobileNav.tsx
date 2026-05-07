import { useState } from 'react'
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
  MoreHorizontal,
  X,
} from 'lucide-react'
import { cn } from '../../lib/utils'

const mainNavItems = [
  { to: '/concerts',  icon: Music,          label: 'Concerts' },
  { to: '/decisions', icon: ClipboardCheck, label: 'Décisions' },
  { to: '/equipment', icon: Package,        label: 'Matériel' },
  { to: '/calendar',  icon: Calendar,       label: 'Calendrier' },
]

const moreNavItems = [
  { to: '/emails',   icon: Mail,     label: 'Emails' },
  { to: '/map',      icon: MapPin,   label: 'Carte' },
  { to: '/stats',    icon: BarChart3, label: 'Stats' },
  { to: '/contacts', icon: Users,    label: 'Contacts' },
  { to: '/venues',   icon: Building2, label: 'Lieux' },
  { to: '/settings', icon: Settings, label: 'Paramètres' },
]

export function MobileNav() {
  const [isMoreOpen, setIsMoreOpen] = useState(false)

  return (
    <>
      {/* More Menu Overlay */}
      <div
        className={cn(
          "fixed inset-0 z-50 bg-background/80 backdrop-blur-sm transition-all duration-300 md:hidden",
          isMoreOpen ? "opacity-100" : "pointer-events-none opacity-0"
        )}
        onClick={() => setIsMoreOpen(false)}
      >
        <div
          className={cn(
            "fixed bottom-20 left-4 right-4 z-50 grid grid-cols-3 gap-4 rounded-3xl border bg-card p-6 shadow-2xl transition-all duration-300",
            isMoreOpen ? "translate-y-0 scale-100" : "translate-y-10 scale-95"
          )}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="col-span-3 mb-2 flex items-center justify-between border-b pb-2">
            <h3 className="font-bold">Plus d'options</h3>
            <button onClick={() => setIsMoreOpen(false)} className="rounded-full bg-zinc-800 p-1">
              <X className="h-4 w-4" />
            </button>
          </div>
          {moreNavItems.map(({ to, icon: Icon, label }) => (
            <NavLink
              key={to}
              to={to}
              onClick={() => setIsMoreOpen(false)}
              className={({ isActive }) =>
                cn(
                  'flex flex-col items-center justify-center gap-2 rounded-2xl p-3 transition-colors',
                  isActive ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-zinc-800'
                )
              }
            >
              <Icon className="h-6 w-6" />
              <span className="text-[10px] font-medium">{label}</span>
            </NavLink>
          ))}
        </div>
      </div>

      <nav className="fixed bottom-0 left-0 right-0 z-50 border-t bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 safe-bottom md:hidden shadow-[0_-1px_10px_rgba(0,0,0,0.2)]">
        <div className="flex h-16 items-center justify-around px-2">
          {mainNavItems.map(({ to, icon: Icon, label }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                cn(
                  'relative flex flex-1 flex-col items-center justify-center gap-1 py-1 text-[10px] transition-colors',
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

          <button
            className={cn(
              "flex flex-1 flex-col items-center justify-center gap-1 py-1 text-[10px] transition-colors",
              isMoreOpen ? "text-primary" : "text-muted-foreground hover:text-foreground"
            )}
            onClick={() => setIsMoreOpen(!isMoreOpen)}
          >
            <div className={cn(
              "flex items-center justify-center rounded-full w-10 h-7 transition-all duration-300",
              isMoreOpen ? "bg-primary/10" : ""
            )}>
              <MoreHorizontal className={cn("h-5 w-5", isMoreOpen ? "scale-110" : "")} />
            </div>
            <span className="font-medium">Plus</span>
          </button>
        </div>
      </nav>
    </>
  )
}
