import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { GmailThreadList } from '@/components/features/gmail/GmailThreadList';
import { GmailThreadDetail } from '@/components/features/gmail/GmailThreadDetail';
import { ThreadSummary } from '@/lib/gmail';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card';

export default function EmailsPage() {
    const { isAuthenticated, signInWithGoogle } = useAuth();
    const [selectedThread, setSelectedThread] = useState<ThreadSummary | null>(null);
    const [searchParams] = useSearchParams();
    const query = searchParams.get('q') || undefined;
    const [onlyUnprocessed, setOnlyUnprocessed] = useState(false);

    if (!isAuthenticated) {
        return (
            <div className="flex items-center justify-center min-h-[60vh]">
                <Card className="w-full max-w-md">
                    <CardHeader>
                        <CardTitle>Connexion requise</CardTitle>
                        <CardDescription>
                            Connectez-vous avec Google pour accéder à vos emails.
                        </CardDescription>
                    </CardHeader>
                    <CardContent>
                        <Button onClick={signInWithGoogle} className="w-full">
                            Se connecter avec Google
                        </Button>
                    </CardContent>
                </Card>
            </div>
        );
    }

    return (
        <div className="p-4 md:p-6 max-w-7xl mx-auto h-[calc(100vh-8rem)] flex flex-col">
            <div className="flex flex-col md:flex-row md:items-center justify-between mb-6 gap-4 shrink-0">
                <div>
                    <h1 className="text-2xl font-bold tracking-tight">Emails</h1>
                    <p className="text-muted-foreground">
                        Gérez les communications du groupe {query ? `(Recherche: ${query})` : ''}
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    <Button
                        variant={onlyUnprocessed ? "default" : "outline"}
                        size="sm"
                        onClick={() => setOnlyUnprocessed(!onlyUnprocessed)}
                    >
                        {onlyUnprocessed ? "Voir tout" : "À traiter uniquement"}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => window.location.reload()}>
                        Actualiser
                    </Button>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-6 flex-1 min-h-0">
                <div className={`${selectedThread ? 'hidden md:block' : 'block'} md:col-span-5 lg:col-span-4 h-full overflow-y-auto pr-2`}>
                    <GmailThreadList
                        onSelectThread={setSelectedThread}
                        selectedThreadId={selectedThread?.id}
                        query={query}
                        onlyUnprocessed={onlyUnprocessed}
                    />
                </div>

                <div className={`${selectedThread ? 'block' : 'hidden md:block'} md:col-span-7 lg:col-span-8 h-full overflow-y-auto bg-background border rounded-lg p-4 md:p-6 shadow-sm`}>
                    {selectedThread ? (
                        <GmailThreadDetail
                            thread={selectedThread}
                            onBack={() => setSelectedThread(null)}
                        />
                    ) : (
                        <div className="h-full flex items-center justify-center text-muted-foreground">
                            Sélectionnez une conversation pour voir les détails
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
