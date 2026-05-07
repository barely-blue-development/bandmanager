import { SettingsGmail } from '@/components/features/settings/SettingsGmail'
import { Card, CardContent } from '../../components/ui/card'
import { Plug } from 'lucide-react'

export function SettingsIntegrationsPage() {
    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-xl font-semibold">Intégrations</h2>
                <p className="text-sm text-muted-foreground">
                    Connectez des services externes à votre application.
                </p>
            </div>

            <SettingsGmail />

            <Card className="border-dashed">
                <CardContent className="p-6 text-center">
                    <Plug className="mx-auto mb-2 h-8 w-8 text-muted-foreground/50" />
                    <p className="font-medium">Plus d'intégrations bientôt</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                        D'autres intégrations (Spotify, réseaux sociaux, calendrier…) seront disponibles dans une prochaine version.
                    </p>
                </CardContent>
            </Card>
        </div>
    )
}
