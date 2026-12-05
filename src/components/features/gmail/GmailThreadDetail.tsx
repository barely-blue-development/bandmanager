import { useEffect, useState } from 'react';
import { getThreadMessages, extractEmailBody, resolveInlineImages, GmailMessage, ThreadSummary, syncGmailThreadToDb } from '@/lib/gmail';
import { supabase } from '@/lib/supabase';
import type { Tables } from '@/types/supabase';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Loader2, ArrowLeft, ExternalLink, CheckCircle } from 'lucide-react';
import { format } from 'date-fns';
import { fr } from 'date-fns/locale';

type LinkedConcert = Tables<'concerts'> & { venues: { name: string } | null };

interface GmailThreadDetailProps {
    thread: ThreadSummary;
    onBack: () => void;
}

function EmailMessageCard({ msg }: { msg: GmailMessage }) {
    const [bodyHtml, setBodyHtml] = useState<string>('');

    useEffect(() => {
        let cancelled = false;
        async function resolve() {
            const rawBody = extractEmailBody(msg);
            setBodyHtml(rawBody);

            // Then resolve inline images asynchronously
            try {
                const resolved = await resolveInlineImages(rawBody, msg);
                if (!cancelled) {
                    setBodyHtml(resolved);
                }
            } catch (e) {
                console.warn('Failed to resolve inline images:', e);
            }
        }
        resolve();
        return () => { cancelled = true; };
    }, [msg]);

    return (
        <Card>
            <CardHeader className="p-4 bg-muted/30">
                <div className="flex justify-between items-start">
                    <div className="flex flex-col">
                        <span className="font-semibold text-sm">
                            {msg.payload.headers.find((h) => h.name === 'From')?.value}
                        </span>
                        <span className="text-xs text-muted-foreground">
                            {format(new Date(parseInt(msg.internalDate)), "d MMMM yyyy 'à' HH:mm", { locale: fr })}
                        </span>
                    </div>
                </div>
            </CardHeader>
            <CardContent className="p-4 overflow-hidden">
                <div
                    className="prose max-w-none text-sm break-words rounded-md p-4 bg-white text-black overflow-x-auto"
                    style={{
                        colorScheme: 'light',
                    }}
                    dangerouslySetInnerHTML={{
                        __html: `<style>
                        .email-body, .email-body * { color: #000 !important; }
                        .email-body a { color: #1a73e8 !important; }
                        .email-body img { max-width: 100% !important; height: auto !important; }
                        .email-body table { max-width: 100% !important; width: auto !important; }
                        .email-body td, .email-body th { word-break: break-word; }
                    </style><div class="email-body">${bodyHtml}</div>`
                    }}
                />
            </CardContent>
        </Card>
    );
}

export function GmailThreadDetail({ thread, onBack }: GmailThreadDetailProps) {
    const [messages, setMessages] = useState<GmailMessage[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [syncing, setSyncing] = useState(false);
    const [isProcessed, setIsProcessed] = useState(thread.isProcessed);
    const [matchingContact, setMatchingContact] = useState<Tables<'contacts'> | null>(null);
    const [linkedConcert, setLinkedConcert] = useState<LinkedConcert | null>(null);

    useEffect(() => {
        loadMessages();
        findMatchingContact();
        findLinkedConcert();
        // Rechargement volontairement limité au changement de fil (thread.id).
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [thread.id]);

    async function findMatchingContact() {
        try {
            // Check if there is a contact with this email
            const { data } = await supabase
                .from('contacts')
                .select('*')
                .eq('email', thread.fromEmail)
                .maybeSingle();

            if (data) {
                setMatchingContact(data);
            }
        } catch (err) {
            console.error('Error finding matching contact:', err);
        }
    }

    async function findLinkedConcert() {
        try {
            const { data } = await supabase
                .from('concerts')
                .select('*, venues(name)')
                .eq('gmail_thread_id', thread.id)
                .maybeSingle();

            if (data) {
                setLinkedConcert(data);
            }
        } catch (err) {
            console.error('Error finding linked concert:', err);
        }
    }

    async function loadMessages() {
        try {
            setLoading(true);
            setError(null);
            const msgs = await getThreadMessages(thread.id);
            setMessages(msgs);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to load conversation');
        } finally {
            setLoading(false);
        }
    }

    async function handleToggleProcessed() {
        try {
            setSyncing(true);
            const nextStatus = !isProcessed;
            await syncGmailThreadToDb(thread, nextStatus);
            setIsProcessed(nextStatus);
        } catch (err) {
            console.error(err);
        } finally {
            setSyncing(false);
        }
    }

    if (loading) {
        return (
            <div className="flex justify-center p-8">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
        );
    }

    if (error) {
        return (
            <div className="text-center p-8 text-destructive">
                <p>{error}</p>
                <Button variant="outline" onClick={loadMessages} className="mt-4">
                    Réessayer
                </Button>
            </div>
        );
    }

    return (
        <div className="space-y-4">
            <div className="flex items-center justify-between gap-2 mb-4">
                <Button variant="ghost" size="sm" onClick={onBack} className="md:hidden">
                    <ArrowLeft className="h-4 w-4 mr-2" />
                    Retour
                </Button>
                <div className="flex gap-2 ml-auto">
                    {linkedConcert && (
                        <div className="flex items-center text-xs text-blue-600 bg-blue-50 px-2 py-1 rounded border border-blue-200 mr-2">
                            <CheckCircle className="h-3 w-3 mr-1" />
                            Concert: {linkedConcert.venues?.name || 'Inconnu'} ({format(new Date(linkedConcert.date_start), 'd MMM')})
                        </div>
                    )}
                    {matchingContact && (
                        <div className="flex items-center text-xs text-green-600 bg-green-50 px-2 py-1 rounded border border-green-200 mr-2">
                            <CheckCircle className="h-3 w-3 mr-1" />
                            Contact: {matchingContact.first_name || ''} {matchingContact.last_name || ''}
                        </div>
                    )}
                    <Button
                        variant={isProcessed ? "outline" : "default"}
                        size="sm"
                        onClick={handleToggleProcessed}
                        disabled={syncing}
                    >
                        {syncing ? <Loader2 className="h-4 w-4 animate-spin" /> : (
                            isProcessed ? <CheckCircle className="h-4 w-4 mr-2" /> : <ArrowLeft className="h-4 w-4 mr-2 rotate-180" />
                        )}
                        {isProcessed ? "Traité" : "Marquer comme traité"}
                    </Button>
                    <Button variant="ghost" size="sm" asChild title="Ouvrir dans Gmail">
                        <a href={`https://mail.google.com/mail/u/0/#inbox/${thread.id}`} target="_blank" rel="noopener noreferrer">
                            <ExternalLink className="h-4 w-4" />
                        </a>
                    </Button>
                </div>
            </div>

            <h2 className="text-xl font-bold mb-4">{thread.subject}</h2>

            <div className="space-y-4">
                {messages.map((msg) => (
                    <EmailMessageCard key={msg.id} msg={msg} />
                ))}
            </div>
        </div>
    );
}
