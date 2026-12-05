import { useEffect, useState } from 'react';
import { listThreads, ThreadSummary } from '@/lib/gmail';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { fr } from 'date-fns/locale';

interface GmailThreadListProps {
    onSelectThread: (thread: ThreadSummary) => void;
    selectedThreadId?: string;
    query?: string;
    onlyUnprocessed?: boolean;
}

export function GmailThreadList({ onSelectThread, selectedThreadId, query, onlyUnprocessed }: GmailThreadListProps) {
    const [threads, setThreads] = useState<ThreadSummary[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        loadThreads();
        // Rechargement volontairement limité aux changements de filtre.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [query, onlyUnprocessed]);

    async function loadThreads() {
        try {
            setLoading(true);
            setError(null);
            const { threads: gmailThreads } = await listThreads(onlyUnprocessed ? 50 : 20, undefined, query);

            if (gmailThreads.length > 0) {
                const threadIds = gmailThreads.map(t => t.id);
                const statuses = await import('@/lib/gmail').then(m => m.getThreadsStatus(threadIds));

                const mergedThreads = gmailThreads.map(t => {
                    const status = statuses[t.id] || { isProcessed: false };
                    return {
                        ...t,
                        isProcessed: status.isProcessed || !!status.linkedConcertId
                    };
                });

                if (onlyUnprocessed) {
                    setThreads(mergedThreads.filter(t => !t.isProcessed));
                } else {
                    setThreads(mergedThreads);
                }
            } else {
                setThreads([]);
            }
        } catch (err) {
            console.error('Error loading threads:', err);
            setError(err instanceof Error ? err.message : 'Failed to load emails');
        } finally {
            setLoading(false);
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
                <Button variant="outline" onClick={loadThreads} className="mt-4">
                    Réessayer
                </Button>
            </div>
        );
    }

    if (threads.length === 0) {
        return <div className="text-center p-8 text-muted-foreground">Aucun email trouvé.</div>;
    }

    return (
        <div className="space-y-4">
            {threads.map((thread) => (
                <Card
                    key={thread.id}
                    className={`cursor-pointer transition-colors hover:bg-accent/50 ${selectedThreadId === thread.id ? 'bg-accent border-primary' : ''
                        }`}
                    onClick={() => onSelectThread(thread)}
                >
                    <CardHeader className="p-4 pb-2">
                        <div className="flex justify-between items-start gap-2">
                            <CardTitle className="text-base font-medium line-clamp-1">{thread.from}</CardTitle>
                            <span className="text-xs text-muted-foreground whitespace-nowrap">
                                {formatDistanceToNow(thread.lastMessageDate, { addSuffix: true, locale: fr })}
                            </span>
                        </div>
                    </CardHeader>
                    <CardContent className="p-4 pt-0">
                        <div className="flex items-center gap-2 mb-1">
                            {!thread.isProcessed && (
                                <Badge variant="destructive" className="text-[10px] h-4 px-1 uppercase tracking-wider">
                                    À traiter
                                </Badge>
                            )}
                            <h4 className="font-semibold text-sm line-clamp-1">{thread.subject}</h4>
                        </div>
                        <p className="text-xs text-muted-foreground line-clamp-2">{thread.snippet}</p>
                        {thread.messageCount > 1 && (
                            <Badge variant="secondary" className="mt-2 text-xs">
                                {thread.messageCount} messages
                            </Badge>
                        )}
                    </CardContent>
                </Card>
            ))}
        </div>
    );
}

