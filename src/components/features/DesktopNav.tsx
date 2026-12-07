import { NavLink } from 'react-router-dom'
import { cn } from '../../lib/utils'
import { navItems } from './nav-items'

/**
 * Navigation principale en version bureau (≥ md / 768 px).
 * - md : rail compact de 96 px (icône au-dessus du libellé, comme la barre mobile ;
 *   largeur choisie pour que « Paramètres » tienne même avec une barre de défilement) ;
 * - lg : colonne plus large avec libellé à côté de l'icône.
 * Masquée sous md : la barre du bas (MobileNav) prend le relais.
 */
export function DesktopNav() {
  return (
    <nav
      aria-label="Navigation principale"
      className="sticky top-14 hidden h-[calc(100dvh-3.5rem)] w-24 shrink-0 overflow-y-auto border-r bg-background/60 md:block lg:w-52"
    >
      <ul className="flex flex-col gap-1 p-2">
        {navItems.map(({ to, icon: Icon, label }) => (
          <li key={to}>
            <NavLink
              to={to}
              className={({ isActive }) =>
                cn(
                  'flex flex-col items-center gap-1 rounded-lg px-0.5 py-2 text-[11px] font-medium transition-colors',
                  'lg:flex-row lg:gap-3 lg:px-3 lg:py-2.5 lg:text-sm',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                  isActive
                    ? 'bg-primary/10 text-primary'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                )
              }
            >
              <Icon className="h-5 w-5 shrink-0 lg:h-4 lg:w-4" aria-hidden="true" />
              <span className="max-w-full truncate">{label}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  )
}
