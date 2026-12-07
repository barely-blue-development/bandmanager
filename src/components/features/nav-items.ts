import {
  Calendar,
  ClipboardCheck,
  Coins,
  MapPin,
  Music,
  Settings,
  Users,
  Building2,
  Package,
  Mail,
  type LucideIcon,
} from 'lucide-react'

export interface NavItem {
  to: string
  icon: LucideIcon
  label: string
}

/** Source unique des onglets principaux, partagée par MobileNav et DesktopNav. */
export const navItems: readonly NavItem[] = [
  { to: '/concerts',  icon: Music,          label: 'Concerts' },
  { to: '/decisions', icon: ClipboardCheck, label: 'Décisions' },
  { to: '/equipment', icon: Package,        label: 'Matériel' },
  { to: '/calendar',  icon: Calendar,       label: 'Calendrier' },
  { to: '/emails',    icon: Mail,           label: 'Emails' },
  { to: '/map',       icon: MapPin,         label: 'Carte' },
  { to: '/finances',  icon: Coins,          label: 'Finances' },
  { to: '/contacts',  icon: Users,          label: 'Contacts' },
  { to: '/venues',    icon: Building2,      label: 'Lieux' },
  { to: '/settings',  icon: Settings,       label: 'Paramètres' },
]
