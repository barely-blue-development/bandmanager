import { Database } from 'lucide-react'
import { Card, CardContent } from '../../components/ui/card'

export function SettingsDataPage() {
    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-xl font-semibold">Données</h2>
                <p className="text-sm text-muted-foreground">
                    Importez, exportez ou nettoyez les données de votre application.
                </p>
            </div>

            <Card className="border-dashed">
                <CardContent className="p-6 text-center">
                    <Database className="mx-auto mb-2 h-8 w-8 text-muted-foreground/50" />
                    <p className="font-medium">Bientôt disponible</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                        Les fonctionnalités d'import/export de données et de sauvegarde seront disponibles dans une prochaine version.
                    </p>
                </CardContent>
            </Card>
        </div>
    )
}
