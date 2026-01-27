import { useEffect, useState } from 'react'
import { supabase } from '../../../lib/supabase'
import { useAuth } from '../../../contexts/AuthContext'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card'
import { Switch } from '../../../components/ui/switch'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select'
import { Avatar, AvatarFallback } from '../../../components/ui/avatar'
import { Loader2, Shield, ShieldCheck, User } from 'lucide-react'
import type { AppUser } from '../../../types/supabase'

type UserRole = 'admin' | 'member' | 'viewer'

export function UsersPage() {
  const { appUser: currentUser } = useAuth()
  const [users, setUsers] = useState<AppUser[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [updatingUser, setUpdatingUser] = useState<string | null>(null)

  useEffect(() => {
    fetchUsers()
  }, [])

  const fetchUsers = async () => {
    setIsLoading(true)
    const { data, error } = await supabase
      .from('app_users')
      .select('*')
      .order('created_at', { ascending: true })

    if (error) {
      console.error('Error fetching users:', error)
    } else {
      setUsers((data as AppUser[]) || [])
    }
    setIsLoading(false)
  }

  const updateUserActive = async (email: string, isActive: boolean) => {
    setUpdatingUser(email)
    const { error } = await supabase
      .from('app_users')
      .update({ is_active: isActive, updated_at: new Date().toISOString() })
      .eq('email', email)

    if (error) {
      console.error('Error updating user:', error)
    } else {
      setUsers(users.map(u => u.email === email ? { ...u, is_active: isActive } : u))
    }
    setUpdatingUser(null)
  }

  const updateUserRole = async (email: string, role: UserRole) => {
    setUpdatingUser(email)
    const { error } = await supabase
      .from('app_users')
      .update({ role, updated_at: new Date().toISOString() })
      .eq('email', email)

    if (error) {
      console.error('Error updating user role:', error)
    } else {
      setUsers(users.map(u => u.email === email ? { ...u, role } : u))
    }
    setUpdatingUser(null)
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

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Gestion des utilisateurs</h1>
        <p className="text-muted-foreground">Gérez les accès et les rôles des membres du groupe.</p>
      </div>

      <div className="space-y-4">
        {users.map((user) => (
          <Card key={user.email} data-testid={`user-card-${user.email}`}>
            <CardContent className="flex items-center gap-4 p-4">
              <Avatar className="h-12 w-12">
                <AvatarFallback>
                  {user.name
                    ? user.name.split(' ').map(n => n[0]).join('').toUpperCase()
                    : user.email[0].toUpperCase()}
                </AvatarFallback>
              </Avatar>

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <p className="font-medium truncate">{user.name || user.email}</p>
                  {getRoleIcon(user.role)}
                </div>
                <p className="text-sm text-muted-foreground truncate">{user.email}</p>
              </div>

              <div className="flex items-center gap-4">
                <div className="hidden sm:block">
                  <Select
                    value={user.role}
                    onValueChange={(value: UserRole) => updateUserRole(user.email, value)}
                    disabled={user.email === currentUser?.email || updatingUser === user.email}
                  >
                    <SelectTrigger className="w-[120px]" data-testid={`role-select-${user.email}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="admin">Admin</SelectItem>
                      <SelectItem value="member">Membre</SelectItem>
                      <SelectItem value="viewer">Lecteur</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-sm text-muted-foreground hidden sm:inline">
                    {user.is_active ? 'Actif' : 'Inactif'}
                  </span>
                  <Switch
                    checked={user.is_active}
                    onCheckedChange={(checked) => updateUserActive(user.email, checked)}
                    disabled={user.email === currentUser?.email || updatingUser === user.email}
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
              Les utilisateurs apparaîtront ici après leur première connexion.
            </CardDescription>
          </CardHeader>
        </Card>
      )}
    </div>
  )
}
