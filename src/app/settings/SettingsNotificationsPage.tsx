import { Bell } from 'lucide-react'
import { Card, CardContent } from '../../components/ui/card'

export function SettingsNotificationsPage() {
    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-xl font-semibold">Notifications</h2>
                <p className="text-sm text-muted-foreground">
                    Configurez vos préférences de notification.
                </p>
            </div>

            <Card className="border-dashed">
                <CardContent className="p-6 text-center">
                    <Bell className="mx-auto mb-2 h-8 w-8 text-muted-foreground/50" />
                    <p className="font-medium">Bientôt disponible</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                        Les préférences de notification (email, push, rappels) seront disponibles dans une prochaine version.
                    </p>
                </CardContent>
            </Card>
        </div>
    )
}
