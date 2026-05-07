import { LayoutDashboard } from 'lucide-react'
import { Card, CardContent } from '../../components/ui/card'

export function SettingsDisplayPage() {
    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-xl font-semibold">Affichage</h2>
                <p className="text-sm text-muted-foreground">
                    Personnalisez la densité, la taille de police et la mise en page.
                </p>
            </div>

            <Card className="border-dashed">
                <CardContent className="p-6 text-center">
                    <LayoutDashboard className="mx-auto mb-2 h-8 w-8 text-muted-foreground/50" />
                    <p className="font-medium">Bientôt disponible</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                        Les options d'affichage (densité, taille de police, mise en page par défaut) seront disponibles dans une prochaine version.
                    </p>
                </CardContent>
            </Card>
        </div>
    )
}
