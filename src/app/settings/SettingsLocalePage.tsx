import { Globe } from 'lucide-react'
import { Card, CardContent } from '../../components/ui/card'

export function SettingsLocalePage() {
    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-xl font-semibold">Langue & Région</h2>
                <p className="text-sm text-muted-foreground">
                    Configurez la langue, le fuseau horaire et les formats régionaux.
                </p>
            </div>

            <Card className="border-dashed">
                <CardContent className="p-6 text-center">
                    <Globe className="mx-auto mb-2 h-8 w-8 text-muted-foreground/50" />
                    <p className="font-medium">Bientôt disponible</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                        Le choix de la langue, du fuseau horaire et du format de date sera disponible dans une prochaine version.
                    </p>
                </CardContent>
            </Card>
        </div>
    )
}
