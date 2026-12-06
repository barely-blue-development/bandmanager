import { Info, Heart, WifiOff } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { useOfflineStatus } from '@/hooks/useOfflineStatus'
import { OFFLINE_STATE_LABELS } from '@/lib/offline-status'

/** Indique si l'app peut être rechargée en mode avion (BAR-33). */
function OfflineStatusRow() {
    const status = useOfflineStatus()
    const labels = status ? OFFLINE_STATE_LABELS[status.state] : null

    return (
        <div className="rounded-lg bg-muted/50 px-4 py-3" data-testid="offline-status">
            <div className="flex items-center justify-between gap-3">
                <span className="flex items-center gap-2 text-muted-foreground">
                    <WifiOff className="h-4 w-4" />
                    Hors ligne
                </span>
                <span
                    className={
                        status?.state === 'ready'
                            ? 'font-medium text-green-600 dark:text-green-400'
                            : 'font-medium'
                    }
                >
                    {labels?.label ?? 'Vérification…'}
                </span>
            </div>
            {labels && (
                <p className="mt-1 text-xs text-muted-foreground">
                    {labels.hint}
                    {status && status.precachedCount > 0 && ` (${status.precachedCount} fichiers en cache)`}
                </p>
            )}
        </div>
    )
}

export function SettingsAboutPage() {
    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-xl font-semibold">À propos</h2>
                <p className="text-sm text-muted-foreground">
                    Informations sur l'application.
                </p>
            </div>

            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                        <Info className="h-5 w-5 text-primary" />
                        Band Manager
                    </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="grid gap-3 text-sm">
                        <div className="flex items-center justify-between rounded-lg bg-muted/50 px-4 py-3">
                            <span className="text-muted-foreground">Version</span>
                            <span className="font-mono font-medium">0.1.0-beta</span>
                        </div>
                        <div className="flex items-center justify-between rounded-lg bg-muted/50 px-4 py-3">
                            <span className="text-muted-foreground">Environnement</span>
                            <span className="font-mono font-medium">
                                {import.meta.env.MODE}
                            </span>
                        </div>
                        <div className="flex items-center justify-between rounded-lg bg-muted/50 px-4 py-3">
                            <span className="text-muted-foreground">Build</span>
                            <span className="font-mono font-medium" data-testid="build-id">
                                {__BUILD_ID__}
                            </span>
                        </div>
                        <OfflineStatusRow />
                    </div>

                    <div className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
                        <Heart className="mx-auto mb-2 h-5 w-5 text-red-400" />
                        Fait avec passion pour les musiciens et les groupes.
                    </div>
                </CardContent>
            </Card>
        </div>
    )
}
