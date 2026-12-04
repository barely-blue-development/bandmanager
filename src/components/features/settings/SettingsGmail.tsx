import { useEffect, useRef, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { consumeExpectedGmailOAuthState, saveExpectedGmailOAuthState } from '@/lib/gmail-oauth-state';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Loader2, AlertCircle, CheckCircle } from 'lucide-react';

export function SettingsGmail() {
    const [loading, setLoading] = useState(false);
    const [checking, setChecking] = useState(true);
    const [connected, setConnected] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Use current location for redirect logic
    const redirectUri = typeof window !== 'undefined' ? `${window.location.protocol}//${window.location.host}/settings/gmail-callback` : '';

    useEffect(() => {
        checkStatus();
    }, []);

    async function checkStatus() {
        // Timeout to prevent infinite spinning
        const timeout = new Promise((_, reject) =>
            setTimeout(() => reject(new Error('Timeout')), 10000)
        );

        try {
            const validRequest = supabase.functions.invoke('gmail-auth', {
                body: { action: 'checkStatus' }
            });

            const { data, error } = (await Promise.race([validRequest, timeout])) as Awaited<typeof validRequest>;

            if (error) throw error;
            setConnected(!!data?.connected);
        } catch (err) {
            console.error('Check status error:', err);
            // Don't show error on check, just assume not connected or function not ready
        } finally {
            setChecking(false);
        }
    }

    async function handleConnect() {
        setError(null);
        setLoading(true);
        try {
            const { data, error } = await supabase.functions.invoke('gmail-auth', {
                body: {
                    action: 'auth_url',
                    redirect_uri: redirectUri
                }
            });

            if (error) throw error;
            if (data.error) throw new Error(data.error);

            if (data.url) {
                if (typeof data.state !== 'string' || !data.state) {
                    throw new Error('Réponse OAuth invalide (state manquant)');
                }
                saveExpectedGmailOAuthState(data.state);
                window.location.href = data.url;
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to start connection');
            setLoading(false);
        }
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle>Intégration Gmail (Compte Commun)</CardTitle>
                <CardDescription>
                    Connectez le compte Gmail du groupe pour que tous les membres puissent voir les emails.
                </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
                {error && (
                    <div className="bg-destructive/15 text-destructive p-3 rounded-md flex items-center gap-2">
                        <AlertCircle className="h-4 w-4" />
                        <p className="text-sm">{error}</p>
                    </div>
                )}

                {checking ? (
                    <div className="flex items-center gap-2 text-muted-foreground">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Vérification du statut...
                    </div>
                ) : connected ? (
                    <div className="flex flex-col gap-4">
                        <div className="flex items-center gap-2 text-green-600 bg-green-50 p-3 rounded-md">
                            <CheckCircle className="h-5 w-5" />
                            <span className="font-medium">Compte connecté</span>
                        </div>
                        <Button variant="outline" onClick={handleConnect} disabled={loading}>
                            Reconnecter un autre compte
                        </Button>
                    </div>
                ) : (
                    <Button onClick={handleConnect} disabled={loading}>
                        {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        Connecter le compte Gmail
                    </Button>
                )}
            </CardContent>
        </Card>
    );
}

export function GmailCallback() {
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const [status, setStatus] = useState<'processing' | 'success' | 'error'>('processing');
    const [error, setError] = useState<string | null>(null);

    const code = searchParams.get('code');
    const state = searchParams.get('state');
    const errorParam = searchParams.get('error');
    // Le state est à usage unique : on ne traite le callback qu'une fois
    // (StrictMode rejoue les effets en développement).
    const handled = useRef(false);

    useEffect(() => {
        if (handled.current) return;
        handled.current = true;

        const stateMatches = consumeExpectedGmailOAuthState(state);

        if (errorParam) {
            setStatus('error');
            setError('Google returned an error: ' + errorParam);
            return;
        }

        if (!code) {
            setStatus('error');
            setError('No code provided');
            return;
        }

        if (!stateMatches) {
            // Callback non initié depuis cet onglet (ou expiré) : on n'échange rien.
            setStatus('error');
            setError('Requête de connexion invalide ou expirée. Relancez la connexion Gmail depuis les paramètres.');
            return;
        }

        async function exchangeCode(code: string, state: string) {
            try {
                const redirectUri = `${window.location.protocol}//${window.location.host}/settings/gmail-callback`;
                const { data, error } = await supabase.functions.invoke('gmail-auth', {
                    body: {
                        action: 'exchange',
                        code,
                        state,
                        redirect_uri: redirectUri
                    }
                });

                if (error) throw error;
                if (data.error) throw new Error(data.error);

                setStatus('success');
                setTimeout(() => {
                    navigate('/settings');
                }, 2000);
            } catch (err) {
                setStatus('error');
                setError(err instanceof Error ? err.message : 'Failed to exchange token');
            }
        }

        exchangeCode(code, state as string);
    }, [code, state, errorParam, navigate]);

    return (
        <div className="flex flex-col items-center justify-center min-h-[50vh] p-4">
            <Card className="w-full max-w-md">
                <CardHeader>
                    <CardTitle>Connexion Gmail</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col items-center gap-4 text-center">
                    {status === 'processing' && (
                        <>
                            <Loader2 className="h-8 w-8 animate-spin text-primary" />
                            <p>Finalisation de la connexion...</p>
                        </>
                    )}
                    {status === 'success' && (
                        <>
                            <CheckCircle className="h-8 w-8 text-green-500" />
                            <p>Connexion réussie ! Redirection...</p>
                        </>
                    )}
                    {status === 'error' && (
                        <>
                            <AlertCircle className="h-8 w-8 text-destructive" />
                            <p className="text-destructive">{error}</p>
                            <Button variant="outline" onClick={() => navigate('/settings')}>
                                Retour aux paramètres
                            </Button>
                        </>
                    )}
                </CardContent>
            </Card>
        </div>
    );
}
