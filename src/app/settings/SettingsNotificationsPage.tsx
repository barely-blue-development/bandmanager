import { useEffect, useState } from 'react'
import { Bell, BellRing, CheckCircle2, Loader2, TriangleAlert } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from '@/hooks/use-toast'
import {
    disablePushNotifications,
    enablePushNotifications,
    getPushNotificationStatus,
    type PushNotificationStatus,
} from '@/lib/push-notifications'

export function SettingsNotificationsPage() {
    const [status, setStatus] = useState<PushNotificationStatus | null>(null)
    const [isLoading, setIsLoading] = useState(true)
    const [isSaving, setIsSaving] = useState(false)
    const [errorMessage, setErrorMessage] = useState<string | null>(null)

    useEffect(() => {
        const loadStatus = async () => {
            try {
                setIsLoading(true)
                setErrorMessage(null)
                setStatus(await getPushNotificationStatus())
            } catch (error) {
                setErrorMessage((error as Error).message)
            } finally {
                setIsLoading(false)
            }
        }

        void loadStatus()
    }, [])

    const togglePushNotifications = async (nextEnabled: boolean) => {
        try {
            setIsSaving(true)
            setErrorMessage(null)
            const nextStatus = nextEnabled ? await enablePushNotifications() : await disablePushNotifications()
            setStatus(nextStatus)
            toast({
                title: nextEnabled ? 'Notifications push activées' : 'Notifications push désactivées',
            })
        } catch (error) {
            const message = (error as Error).message
            setErrorMessage(message)
            toast({ title: 'Impossible de mettre à jour les notifications', description: message, variant: 'destructive' })
        } finally {
            setIsSaving(false)
        }
    }

    const isSupported = status?.supported ?? false
    const isSubscribed = status?.subscribed ?? false

    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-xl font-semibold">Notifications</h2>
                <p className="text-sm text-muted-foreground">
                    Activez les notifications push pour être prévenu lors de la création d'un concert et pour les rappels de checklist de préparation.
                </p>
            </div>

            <Card>
                <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-lg">
                        {isSubscribed ? <BellRing className="h-5 w-5 text-primary" /> : <Bell className="h-5 w-5" />}
                        Rappels checklist de préparation
                    </CardTitle>
                    <CardDescription>
                        L'application envoie des notifications push lors de la création d'un concert ainsi que des rappels de checklist à J-14, J-7 et J-1.
                    </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="rounded-lg border bg-muted/40 p-4 text-sm">
                        <p className="font-medium">Calendrier des rappels</p>
                        <p className="mt-1 text-muted-foreground">2 semaines avant, 1 semaine avant, puis la veille du concert.</p>
                    </div>

                    {isLoading ? (
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Vérification des notifications push…
                        </div>
                    ) : null}

                    {!isLoading && !isSupported ? (
                        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                            <div className="flex items-center gap-2 font-medium">
                                <TriangleAlert className="h-4 w-4" />
                                Notifications push indisponibles
                            </div>
                            <p className="mt-2 text-amber-800">{status?.reason ?? 'Le navigateur ou le contexte actuel ne permet pas les push.'}</p>
                        </div>
                    ) : null}

                    {!isLoading && isSupported ? (
                        <div className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between">
                            <div>
                                <p className="font-medium">{isSubscribed ? 'Notifications activées' : 'Notifications désactivées'}</p>
                                <p className="text-sm text-muted-foreground">
                                    {isSubscribed
                                        ? 'Vous recevrez les rappels de checklist sur cet appareil.'
                                        : 'Activez les notifications sur cet appareil pour recevoir les rappels.'}
                                </p>
                            </div>

                            {isSubscribed ? (
                                <Button variant="outline" disabled={isSaving} onClick={() => void togglePushNotifications(false)}>
                                    {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                                    Désactiver
                                </Button>
                            ) : (
                                <Button disabled={isSaving} onClick={() => void togglePushNotifications(true)}>
                                    {isSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />}
                                    Activer les notifications push
                                </Button>
                            )}
                        </div>
                    ) : null}

                    {errorMessage ? (
                        <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-4 text-sm text-destructive">
                            {errorMessage}
                        </div>
                    ) : null}
                </CardContent>
            </Card>
        </div>
    )
}
