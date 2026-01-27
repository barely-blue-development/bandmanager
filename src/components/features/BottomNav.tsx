import { NavLink } from 'react-router-dom'
import { Home, Music, FileText, Map, MoreHorizontal } from 'lucide-react'
import { cn } from '@/lib/utils'

const navItems = [
  { to: '/concerts', icon: Home, label: 'Concerts' },
  { to: '/publications', icon: FileText, label: 'Publications' },
  { to: '/map', icon: Map, label: 'Carte' },
  { to: '/equipment', icon: Music, label: 'Matériel' },
  { to: '/settings', icon: MoreHorizontal, label: 'Plus' },
]

export default function BottomNav() {
  return (
    <nav className="fixed bottom-0 left-0 right-0 z-50 border-t bg-background/95 pb-safe backdrop-blur supports-[backdrop-filter]:bg-background/60 md:hidden">
      <div className="flex h-16 items-center justify-around px-2">
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) =>
              cn(
                'flex flex-col items-center justify-center gap-1 rounded-lg px-3 py-2 text-xs font-medium transition-colors',
                isActive ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
              )
            }
          >
            <item.icon className="h-5 w-5" />
            <span>{item.label}</span>
          </NavLink>
        ))}
      </div>
    </nav>
  )
}
