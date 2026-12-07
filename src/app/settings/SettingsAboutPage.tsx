import { Info, Heart } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { OfflineStatusRow } from '@/components/pwa/OfflineStatusRow'
import { formatBuildDate } from '@/lib/build-info'

const ENVIRONMENT_LABELS: Record<string, string> = {
    production: 'Production',
    preview: 'Preview',
    development: 'Développement',
    local: 'Local',
}

export function SettingsAboutPage() {
    const build = __APP_BUILD_INFO__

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
                        <div className="rounded-lg bg-muted/50 px-4 py-3">
                            <div className="flex items-center justify-between gap-3">
                                <span className="text-muted-foreground">Version</span>
                                <span className="font-mono font-medium" data-testid="app-version">
                                    {build.version}
                                </span>
                            </div>
                            <p className="mt-1 text-xs text-muted-foreground" data-testid="app-version-details">
                                Publiée le {formatBuildDate(build.builtAt)}
                                {build.branch && <> · branche <span className="font-mono">{build.branch}</span></>}
                            </p>
                        </div>
                        <div className="flex items-center justify-between rounded-lg bg-muted/50 px-4 py-3">
                            <span className="text-muted-foreground">Environnement</span>
                            <span className="font-medium" data-testid="app-environment">
                                {ENVIRONMENT_LABELS[build.environment] ?? build.environment}
                            </span>
                        </div>
                        <div className="flex items-center justify-between rounded-lg bg-muted/50 px-4 py-3">
                            <span className="text-muted-foreground">Commit</span>
                            {build.commitUrl ? (
                                <a
                                    href={build.commitUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="font-mono font-medium text-primary underline-offset-4 hover:underline"
                                    data-testid="build-id"
                                >
                                    {build.commit}
                                </a>
                            ) : (
                                <span className="font-mono font-medium" data-testid="build-id">
                                    {build.commit}
                                </span>
                            )}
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
