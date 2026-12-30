import { useEffect, useId, useState } from 'react'
import { useAuth } from '../../../contexts/AuthContext'
import { Button } from '../../../components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card'
import { Switch } from '../../../components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select'
import { Avatar, AvatarFallback } from '../../../components/ui/avatar'
import { Popover, PopoverContent, PopoverTrigger } from '../../../components/ui/popover'
import { Loader2, Shield, ShieldCheck, User, Palette, UserPlus } from 'lucide-react'
import { toast } from '@/hooks/use-toast'
import { listAppUsers, memberDisplayName, type AppUser } from '@/lib/app-users'
import { setMemberActive, setMemberColor, setMemberRole, type MemberRole } from '@/lib/members'
import { MEMBER_COLOR_PRESETS, normalizeMemberColor } from '@/lib/member-colors'
import { cn, nameInitials } from '@/lib/utils'
import { AddMemberFormDialog } from './AddMemberFormDialog'

type UserRole = MemberRole

/** Cible tactile de 44 px autour d'une pastille plus petite (BAR-891). */
const COLOR_TARGET =
  'group flex h-11 w-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

function ColorPicker({
  color,
  onChange,
  disabled,
}: {
  color: string | null
  onChange: (color: string) => void
  disabled: boolean
}) {
  const [isOpen, setIsOpen] = useState(false)
  const customId = useId()
  // Même normalisation que la page Profil : `#6366F1` coche bien la pastille Indigo.
  const currentColor = normalizeMemberColor(color) ?? '#6366f1'

  // Popover de shadcn : fermeture par Échap ou en touchant à côté, focus rendu au
  // déclencheur, panneau gardé dans l'écran à 375 px.
  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          className={cn(COLOR_TARGET, 'disabled:cursor-not-allowed disabled:opacity-40')}
          title={disabled ? 'Seul un administrateur peut modifier la couleur' : 'Choisir une couleur'}
          aria-label="Sélecteur de couleur"
        >
          <span
            className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-background shadow-sm ring-1 ring-border transition-transform group-hover:scale-110 group-disabled:scale-100"
            style={{ backgroundColor: currentColor }}
          >
            {!color && !disabled && <Palette className="h-3.5 w-3.5 text-white/80" aria-hidden="true" />}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={8} className="w-auto rounded-xl p-3">
        <p className="mb-1 text-xs font-medium text-muted-foreground">Couleur du membre</p>
        <div className="grid grid-cols-6">
          {/* Préréglages partagés avec la page Profil, qui affiche leur nom (BAR-843). */}
          {MEMBER_COLOR_PRESETS.map((preset) => {
            const selected = preset.hex === currentColor
            return (
              <button
                key={preset.hex}
                type="button"
                onClick={() => {
                  onChange(preset.hex)
                  setIsOpen(false)
                }}
                className={COLOR_TARGET}
                title={preset.name}
                aria-label={`Couleur ${preset.name}`}
                aria-pressed={selected}
              >
                <span
                  className="h-8 w-8 rounded-full border-2 transition-transform group-hover:scale-110"
                  style={{
                    backgroundColor: preset.hex,
                    borderColor: selected ? 'white' : 'transparent',
                    boxShadow: selected ? `0 0 0 2px ${preset.hex}` : 'none',
                  }}
                />
              </button>
            )
          })}
        </div>
        <div className="mt-1 flex items-center gap-2">
          <label htmlFor={customId} className="text-xs text-muted-foreground">
            Personnalisée
          </label>
          <input
            id={customId}
            type="color"
            value={currentColor}
            onChange={(e) => onChange(e.target.value)}
            className="h-11 w-11 cursor-pointer rounded border-0 bg-transparent p-0"
            title="Couleur personnalisée"
          />
        </div>
      </PopoverContent>
    </Popover>
  )
}

export function UsersPage() {
  const { appUser: currentUser, isAdmin } = useAuth()
  const [users, setUsers] = useState<AppUser[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [updatingUser, setUpdatingUser] = useState<string | null>(null)
  const [isAddOpen, setIsAddOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    const fetchUsers = async () => {
      if (!cancelled) setIsLoading(true)
      try {
        const list = await listAppUsers()
        if (!cancelled) setUsers(list)
      } catch (error) {
        if (!cancelled) console.error('Error fetching users:', error)
      }
      if (!cancelled) setIsLoading(false)
    }

    void fetchUsers()
    return () => {
      cancelled = true
    }
  }, [])

  const fetchUsersWithoutCancel = async () => {
    setIsLoading(true)
    try {
      setUsers(await listAppUsers())
    } catch (error) {
      console.error('Error fetching users:', error)
    }
    setIsLoading(false)
  }

  const updateUserActive = async (email: string, isActive: boolean) => {
    setUpdatingUser(email)
    try {
      await setMemberActive(email, isActive)
      await fetchUsersWithoutCancel()
    } catch (error) {
      console.error('Error updating user:', error)
    }
    setUpdatingUser(null)
  }

  const updateUserRole = async (email: string, role: UserRole) => {
    setUpdatingUser(email)
    try {
      await setMemberRole(email, role)
      setUsers((prev) => prev.map((u) => (u.email === email ? { ...u, role } : u)))
    } catch (error) {
      console.error('Error updating user role:', error)
    }
    setUpdatingUser(null)
  }

  const updateUserColor = async (email: string, color: string) => {
    // Optimistic update
    setUsers((prev) => prev.map(u => u.email === email ? { ...u, color } : u))

    try {
      await setMemberColor(email, color)
      toast({
        title: 'Couleur mise à jour',
        description: 'La couleur du membre a été enregistrée.',
      })
    } catch (error) {
      console.error('Error updating user color:', error)
      toast({
        title: 'Erreur',
        description: 'Impossible de mettre à jour la couleur.',
        variant: 'destructive',
      })
      // Rollback
      await fetchUsersWithoutCancel()
    }
  }

  // « Ajouter un membre » (BAR-1191) : la fiche créée rejoint la liste, triée par date d'ajout.
  const onMemberAdded = (member: AppUser) => {
    setUsers((prev) => [...prev.filter((u) => u.email !== member.email), member])
    setIsAddOpen(false)
    toast({
      title: 'Membre ajouté',
      description: `${memberDisplayName(member)} peut se connecter avec ${member.email}, par Google ou par e-mail.`,
    })
  }

  const getRoleIcon = (role: UserRole) => {
    switch (role) {
      case 'admin':
        return <ShieldCheck className="h-4 w-4 text-primary" />
      case 'member':
        return <Shield className="h-4 w-4 text-muted-foreground" />
      default:
        return <User className="h-4 w-4 text-muted-foreground" />
    }
  }

  const getInitials = (user: AppUser) => nameInitials(user.name, user.email[0]?.toUpperCase() || '?')

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold">Utilisateurs</h2>
          <p className="text-sm text-muted-foreground">Gérez les accès, les rôles et les couleurs des membres du groupe.</p>
        </div>
        {/* Réservé aux admins : la base refuse de toute façon l'ajout à un membre (RLS). */}
        {isAdmin && (
          <Button className="w-full shrink-0 sm:w-auto" onClick={() => setIsAddOpen(true)} data-testid="users-add-member">
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            Ajouter un membre
          </Button>
        )}
      </div>

      <div className="space-y-4">
        {users.map((user) => (
          <Card key={user.email} data-testid={`user-card-${user.email}`}>
            <CardContent className="flex items-center gap-4 p-4">
              <div className="relative shrink-0">
                <Avatar
                  className="h-12 w-12 border-2"
                  style={{ borderColor: user.color || 'transparent' }}
                >
                  <AvatarFallback
                    style={{
                      backgroundColor: user.color ? `${user.color}22` : undefined,
                      color: user.color || undefined,
                    }}
                    className="font-semibold"
                  >
                    {getInitials(user)}
                  </AvatarFallback>
                </Avatar>
              </div>

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <p className="font-medium truncate">{user.name || user.email}</p>
                  {getRoleIcon((user.role ?? 'member') as UserRole)}
                </div>
                <p className="text-sm text-muted-foreground truncate">{user.email}</p>
              </div>

              <div className="flex items-center gap-3">
                {/* Sélecteur de couleur — visible par tous, modifiable uniquement par les admins */}
                <ColorPicker
                  color={user.color}
                  onChange={(color) => void updateUserColor(user.email, color)}
                  disabled={!isAdmin}
                />

                <div className="hidden sm:block">
                  <Select
                    value={user.role ?? undefined}
                    onValueChange={(value: UserRole) => updateUserRole(user.email, value)}
                    disabled={user.email === currentUser?.email || updatingUser === user.email || !isAdmin}
                  >
                    <SelectTrigger className="w-[120px]" data-testid={`role-select-${user.email}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="admin">Admin</SelectItem>
                      <SelectItem value="member">Membre</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground hidden sm:inline">
                    {user.is_active ? 'Actif' : 'Inactif'}
                  </span>
                  <Switch
                    checked={user.is_active ?? false}
                    onCheckedChange={(checked) => updateUserActive(user.email, checked)}
                    disabled={user.email === currentUser?.email || updatingUser === user.email || !isAdmin}
                    data-testid={`active-switch-${user.email}`}
                  />
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {users.length === 0 && (
        <Card>
          <CardHeader className="text-center">
            <CardTitle>Aucun utilisateur</CardTitle>
            <CardDescription>
              Les membres ajoutés au groupe apparaîtront ici.
            </CardDescription>
          </CardHeader>
        </Card>
      )}

      {isAdmin && <AddMemberFormDialog open={isAddOpen} onOpenChange={setIsAddOpen} onAdded={onMemberAdded} />}
    </div>
  )
}
