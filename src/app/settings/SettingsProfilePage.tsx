import { useAuth } from '../../contexts/AuthContext'
import { Avatar, AvatarFallback, AvatarImage } from '../../components/ui/avatar'
import { Card, CardContent } from '../../components/ui/card'
import { User, Mail, Shield } from 'lucide-react'

export function SettingsProfilePage() {
    const { user, appUser } = useAuth()

    const initials = appUser?.name
        ? appUser.name
            .split(' ')
            .map((n: string) => n[0])
            .join('')
            .toUpperCase()
        : user?.email?.[0].toUpperCase() || '?'

    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-xl font-semibold">Profil</h2>
                <p className="text-sm text-muted-foreground">
                    Gérez vos informations personnelles.
                </p>
            </div>

            <div className="flex flex-col items-center gap-4 rounded-lg border border-dashed p-6 sm:flex-row sm:items-start">
                <Avatar className="h-20 w-20">
                    <AvatarImage src={user?.user_metadata?.avatar_url} alt={appUser?.name || ''} />
                    <AvatarFallback className="text-2xl">{initials}</AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1 space-y-3 text-center sm:text-left">
                    <div>
                        <p className="text-lg font-semibold">{appUser?.name || 'Utilisateur'}</p>
                        <p className="text-sm text-muted-foreground">{user?.email}</p>
                    </div>
                    <div className="flex flex-wrap justify-center gap-3 sm:justify-start">
                        <InfoChip icon={Shield} label="Rôle" value={appUser?.role || '–'} />
                        <InfoChip icon={Mail} label="Email" value={user?.email || '–'} />
                    </div>
                </div>
            </div>

            <Card className="border-dashed">
                <CardContent className="p-6 text-center">
                    <User className="mx-auto mb-2 h-8 w-8 text-muted-foreground/50" />
                    <p className="text-sm text-muted-foreground">
                        La modification du profil sera disponible dans une prochaine version.
                    </p>
                </CardContent>
            </Card>
        </div>
    )
}

function InfoChip({ icon: Icon, label, value }: { icon: typeof User; label: string; value: string }) {
    return (
        <div className="flex items-center gap-2 rounded-full bg-muted px-3 py-1.5 text-xs">
            <Icon className="h-3.5 w-3.5 text-muted-foreground" />
            <span className="text-muted-foreground">{label} :</span>
            <span className="font-medium capitalize">{value}</span>
        </div>
    )
}
