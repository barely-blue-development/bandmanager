import { Suspense } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { PageLoader } from '@/components/features/PageLoader'
import { ProfileSkeleton } from './profile/ProfileSkeleton'
import { useAuth } from '../../contexts/AuthContext'
import {
    Settings,
    Palette,
    Wrench,
    Info,
    User,
    Bell,
    Globe,
    Sun,
    LayoutDashboard,
    Users,
    Mail,
    Music,
    Database,
    ShieldCheck,
    History,
    ChevronLeft,
    type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'

interface SettingsMenuItem {
    to: string
    icon: LucideIcon
    label: string
    adminOnly?: boolean
}

interface SettingsMenuSection {
    title: string
    icon: LucideIcon
    items: SettingsMenuItem[]
}

const settingsSections: SettingsMenuSection[] = [
    {
        title: 'Général',
        icon: Settings,
        items: [
            { to: '/settings/profile', icon: User, label: 'Profil' },
            { to: '/settings/group', icon: Music, label: 'Groupe' },
            { to: '/settings/notifications', icon: Bell, label: 'Notifications' },
            { to: '/settings/locale', icon: Globe, label: 'Langue & Région' },
        ],
    },
    {
        title: 'Apparence',
        icon: Palette,
        items: [
            { to: '/settings/theme', icon: Sun, label: 'Thème' },
            { to: '/settings/display', icon: LayoutDashboard, label: 'Affichage' },
        ],
    },
    {
        title: 'Configuration',
        icon: Wrench,
        items: [
            { to: '/settings/roles', icon: ShieldCheck, label: 'Rôles de contact', adminOnly: true },
            { to: '/settings/users', icon: Users, label: 'Utilisateurs', adminOnly: true },
            { to: '/settings/integrations', icon: Mail, label: 'Intégrations', adminOnly: true },
            { to: '/settings/data', icon: Database, label: 'Données', adminOnly: true },
            { to: '/settings/activity', icon: History, label: 'Journal d’activité', adminOnly: true },
        ],
    },
    {
        title: 'À propos',
        icon: Info,
        items: [
            { to: '/settings/about', icon: Info, label: 'À propos' },
        ],
    },
]

export function SettingsLayout() {
    const { isAdmin } = useAuth()
    const location = useLocation()

    // Check if we're on the root settings page (no sub-route)
    const isRootSettings = location.pathname === '/settings'
    // Profil (BAR-843) : ses écrans d'édition reviennent au profil, pas au menu.
    const isProfileScreen = location.pathname.startsWith('/settings/profile/')
    // Le profil s'affiche aussi sur /settings au bureau (SettingsDefaultRedirect).
    const isProfile = isRootSettings || location.pathname === '/settings/profile' || isProfileScreen
    const back = isProfileScreen
        ? { to: '/settings/profile', label: 'Retour au profil' }
        : { to: '/settings', label: 'Retour aux paramètres' }

    const filteredSections = settingsSections
        .map((section) => ({
            ...section,
            items: section.items.filter((item) => !item.adminOnly || isAdmin),
        }))
        .filter((section) => section.items.length > 0)

    return (
        <div className="space-y-4">
            {/* Page header with back button on sub-pages (mobile) : 44 px, vers la page parente (BAR-843) */}
            <div className="flex items-center gap-1">
                {!isRootSettings && (
                    <Link
                        to={back.to}
                        aria-label={back.label}
                        className="-ml-2 flex h-11 w-11 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground md:hidden"
                        data-testid="settings-back"
                    >
                        <ChevronLeft className="h-5 w-5" aria-hidden="true" />
                    </Link>
                )}
                <div>
                    <h1 className="text-2xl font-bold">Paramètres</h1>
                    <p className="text-sm text-muted-foreground">Configurez votre application.</p>
                </div>
            </div>

            <div className="flex flex-col gap-6 md:flex-row">
                {/* Sidebar navigation - hidden on mobile when on a sub-page */}
                <nav
                    aria-label="Paramètres"
                    className={cn(
                        'w-full shrink-0 md:w-56',
                        !isRootSettings && 'hidden md:block'
                    )}
                >
                    <div className="space-y-6">
                        {filteredSections.map((section) => (
                            <div key={section.title}>
                                <div className="mb-2 flex items-center gap-2 px-2">
                                    <section.icon className="h-4 w-4 text-muted-foreground" />
                                    <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                                        {section.title}
                                    </span>
                                </div>
                                <div className="space-y-0.5">
                                    {section.items.map((item) => (
                                        <NavLink
                                            key={item.to}
                                            to={item.to}
                                            className={({ isActive }) =>
                                                cn(
                                                    'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-all duration-200',
                                                    isActive
                                                        ? 'bg-primary/10 text-primary shadow-sm'
                                                        : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                                                )
                                            }
                                        >
                                            <item.icon className="h-4 w-4 shrink-0" />
                                            <span>{item.label}</span>
                                        </NavLink>
                                    ))}
                                </div>
                            </div>
                        ))}
                    </div>
                </nav>

                {/* Content area - hidden on mobile when on root settings */}
                <div
                    className={cn(
                        'min-w-0 flex-1',
                        isRootSettings && 'hidden md:block'
                    )}
                >
                    {/* Profil : colonne de 640 px au bureau (spec BAR-838, écran 19) */}
                    <div className={cn('rounded-xl border bg-card p-4 md:p-6', isProfile && 'md:max-w-[640px]')}>
                        <Suspense fallback={isProfile ? <ProfileSkeleton /> : <PageLoader />}>
                            <Outlet />
                        </Suspense>
                    </div>
                </div>
            </div>
        </div>
    )
}
