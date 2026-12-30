import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from './supabase';

export interface GmailThread {
    id: string;
    snippet: string;
    historyId: string;
    messages: GmailMessage[];
}

export interface GmailHeader {
    name: string;
    value: string;
}

/** Partie MIME d'un message Gmail (récursive pour les multipart imbriqués). */
export interface GmailPart {
    mimeType?: string;
    headers?: GmailHeader[];
    body?: { size?: number; data?: string; attachmentId?: string };
    parts?: GmailPart[];
}

export interface GmailMessage {
    id: string;
    threadId: string;
    labelIds: string[];
    snippet: string;
    payload: {
        headers: GmailHeader[];
        body: { size: number; data?: string };
        parts?: GmailPart[];
    };
    internalDate: string;
}

export interface ThreadSummary {
    id: string;
    snippet: string;
    lastMessageDate: Date;
    messageCount: number;
    subject: string;
    from: string;
    fromEmail: string;
    isProcessed?: boolean;
}

/** Page E-mails : aucune boîte Gmail n'est encore connectée pour le groupe (BAR-1191). */
export const GMAIL_NOT_CONNECTED_MESSAGE = 'Aucune boîte Gmail n’est connectée pour ce groupe.';

/** Page E-mails, tout autre échec du chargement : le détail reste dans la console (BAR-1191). */
export const GMAIL_THREADS_LOAD_FAILED_MESSAGE = 'Impossible de charger les e-mails.';

/**
 * Réponse 409 des fonctions Gmail (`gmail-auth`, `gmail-sync`, `gmail-thread`) : le groupe n'a pas
 * de boîte Gmail connectée. C'est leur seul usage du 409 (`toGmailTokenPublicError`, BAR-21).
 */
export class GmailNotConnectedError extends Error {
    constructor() {
        super(GMAIL_NOT_CONNECTED_MESSAGE);
        this.name = 'GmailNotConnectedError';
    }
}

/** Statut HTTP d'une fonction edge en échec (`FunctionsHttpError`, la réponse dans `context`). */
function functionHttpStatus(error: unknown): number | undefined {
    if (!(error instanceof FunctionsHttpError)) return undefined;
    const status: unknown = (error.context as { status?: unknown } | null | undefined)?.status;
    return typeof status === 'number' ? status : undefined;
}

// Replaced with Edge Function call
async function invokeGmailFunction(payload: Record<string, unknown>) {
    const { data, error } = await supabase.functions.invoke('gmail-auth', {
        body: payload
    });

    if (error) {
        if (functionHttpStatus(error) === 409) throw new GmailNotConnectedError();
        throw error;
    }
    if (data.error) throw new Error(data.error);

    return data;
}
export async function listThreads(maxResults: number = 20, pageToken?: string, query?: string): Promise<{ threads: ThreadSummary[]; nextPageToken?: string }> {
    const data = await invokeGmailFunction({
        action: 'listThreads',
        maxResults,
        pageToken,
        q: query
    });

    if (!data.threads || data.threads.length === 0) {
        return { threads: [], nextPageToken: undefined };
    }

    const threadsDetailsPromises = data.threads.map(async (t: { id: string }) => {
        try {
            return await getThread(t.id);
        } catch (e) {
            console.warn(`Failed to fetch thread ${t.id}`, e);
            return null;
        }
    });

    const threadsDetails = (await Promise.all(threadsDetailsPromises))
        .filter((t): t is ThreadSummary => t !== null);

    return {
        threads: threadsDetails,
        nextPageToken: data.nextPageToken,
    };
}

export async function getThread(threadId: string): Promise<ThreadSummary> {
    const data = await invokeGmailFunction({
        action: 'getThread',
        threadId
    });

    const lastMessage = data.messages[data.messages.length - 1];
    const headers: GmailHeader[] = lastMessage.payload.headers;
    const subject = headers.find((h) => h.name === 'Subject')?.value || '(No Subject)';
    const from = headers.find((h) => h.name === 'From')?.value || '(Unknown)';

    // Extract email from "Name <email@example.com>"
    const emailMatch = from.match(/<([^>]+)>/);
    const fromEmail = emailMatch ? emailMatch[1] : from;

    return {
        id: data.id,
        snippet: data.snippet,
        lastMessageDate: new Date(parseInt(lastMessage.internalDate)),
        messageCount: data.messages.length,
        subject,
        from,
        fromEmail
    };
}

export async function getThreadMessages(threadId: string): Promise<GmailMessage[]> {
    const data = await invokeGmailFunction({
        action: 'getThread',
        threadId
    });
    return data.messages;
}

async function getAttachment(messageId: string, attachmentId: string): Promise<string> {
    const data = await invokeGmailFunction({
        action: 'getAttachment',
        messageId,
        attachmentId
    });
    return data.data; // base64url-encoded attachment data
}

/**
 * Finds all inline image parts in a message (matching CID references).
 */
function findInlineImageParts(parts: GmailPart[]): { cid: string; attachmentId: string; mimeType: string; messageId: string }[] {
    const results: { cid: string; attachmentId: string; mimeType: string; messageId: string }[] = [];
    for (const part of parts) {
        if (part.mimeType?.startsWith('image/') && part.body?.attachmentId) {
            const cidHeader = part.headers?.find((h) => h.name.toLowerCase() === 'content-id');
            if (cidHeader) {
                // Content-ID is like <image001@01D12345> — strip angle brackets
                const cid = cidHeader.value.replace(/^<|>$/g, '');
                results.push({
                    cid,
                    attachmentId: part.body.attachmentId,
                    mimeType: part.mimeType,
                    messageId: ''  // filled in by caller
                });
            }
        }
        if (part.parts) {
            results.push(...findInlineImageParts(part.parts));
        }
    }
    return results;
}

/**
 * Resolves cid: image references in HTML by fetching attachment data from Gmail.
 */
export async function resolveInlineImages(html: string, message: GmailMessage): Promise<string> {
    if (!html.includes('cid:')) return html;

    const inlineParts = message.payload.parts
        ? findInlineImageParts(message.payload.parts)
        : [];

    if (inlineParts.length === 0) return html;

    // Fetch all attachments in parallel
    const resolved = await Promise.all(
        inlineParts.map(async (part) => {
            try {
                const data = await getAttachment(message.id, part.attachmentId);
                // Convert base64url to standard base64
                const base64 = data.replace(/-/g, '+').replace(/_/g, '/');
                return { cid: part.cid, dataUri: `data:${part.mimeType};base64,${base64}` };
            } catch (e) {
                console.warn(`Failed to fetch attachment for cid:${part.cid}`, e);
                return null;
            }
        })
    );

    // Replace cid: references with data URIs
    let result = html;
    for (const item of resolved) {
        if (item) {
            result = result.replace(new RegExp(`cid:${item.cid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'g'), item.dataUri);
        }
    }

    return result;
}

function decodeBase64Url(data: string): string {
    const binary = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8').decode(bytes);
}

/** Renvoie les données (base64url) de la première partie du type MIME demandé. */
function findPartDataByMimeType(parts: GmailPart[], mimeType: string): string | null {
    for (const part of parts) {
        if (part.mimeType === mimeType && part.body?.data) {
            return part.body.data;
        }
        // Recurse into nested parts (e.g. multipart/alternative inside multipart/mixed)
        if (part.parts) {
            const found = findPartDataByMimeType(part.parts, mimeType);
            if (found) return found;
        }
    }
    return null;
}

/**
 * Strips quoted reply content from HTML emails.
 * Gmail wraps quoted text in <div class="gmail_quote"> or similar elements.
 */
function stripHtmlQuotedReply(html: string): string {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');

    // Remove Gmail quoted reply blocks
    const selectors = [
        '.gmail_quote',       // Standard Gmail quote wrapper
        '.gmail_extra',       // Older Gmail quote wrapper
        '.gmail_attr',        // "On ... wrote:" attribution line
        'blockquote[type="cite"]', // Some email clients use this
    ];

    for (const selector of selectors) {
        doc.querySelectorAll(selector).forEach((el) => el.remove());
    }

    return doc.body.innerHTML;
}

/**
 * Strips quoted reply content from plain text emails.
 * Detects patterns like "Le ... a écrit :" or "On ... wrote:" and removes everything after.
 */
function stripTextQuotedReply(text: string): string {
    // Common patterns for quoted reply headers (French and English)
    const patterns = [
        /\n\s*Le .+a écrit\s*:\s*$/m,             // French: "Le jeu. 29 janv. 2026 à 19:05, ... a écrit :"
        /\n\s*On .+wrote\s*:\s*$/m,                // English: "On Thu, Jan 29, 2026 at 7:05 PM, ... wrote:"
        /\n\s*-{2,}\s*(?:Message|Forwarded|Original)/mi, // "-- Message original" / "-- Forwarded message"
        /\n\s*_{2,}\s*$/m,                          // Outlook separator "____"
        /\n\s*De\s*:.*\n\s*Envoyé\s*:/m,           // French Outlook: "De: ...\nEnvoyé: ..."
        /\n\s*From\s*:.*\n\s*Sent\s*:/m,           // English Outlook: "From: ...\nSent: ..."
    ];

    for (const pattern of patterns) {
        const match = text.match(pattern);
        if (match && match.index !== undefined) {
            return text.substring(0, match.index).trimEnd();
        }
    }

    // Also strip lines starting with ">" (common plain-text quoting)
    const lines = text.split('\n');
    const nonQuotedLines: string[] = [];
    let hitQuoteBlock = false;

    for (const line of lines) {
        if (line.startsWith('>')) {
            hitQuoteBlock = true;
            continue;
        }
        if (hitQuoteBlock && line.trim() === '') {
            continue; // Skip blank lines after quote block
        }
        if (hitQuoteBlock) {
            break; // Stop if we hit non-quoted content after a quote block
        }
        nonQuotedLines.push(line);
    }

    return hitQuoteBlock ? nonQuotedLines.join('\n').trimEnd() : text;
}

export function extractEmailBody(message: GmailMessage): string {
    // Case 1: Body directly on payload (simple emails)
    if (message.payload.body?.data) {
        const body = decodeBase64Url(message.payload.body.data);
        return stripHtmlQuotedReply(body);
    }

    // Case 2: Multipart email — recursively search for HTML then plain text
    if (message.payload.parts) {
        const htmlData = findPartDataByMimeType(message.payload.parts, 'text/html');
        if (htmlData) {
            const html = decodeBase64Url(htmlData);
            return stripHtmlQuotedReply(html);
        }
        const textData = findPartDataByMimeType(message.payload.parts, 'text/plain');
        if (textData) {
            const text = decodeBase64Url(textData);
            const cleaned = stripTextQuotedReply(text);
            return `<pre style="white-space: pre-wrap; font-family: inherit;">${cleaned}</pre>`;
        }
    }

    return '<em>Contenu de l\'email non disponible</em>';
}

export async function getThreadsStatus(threadIds: string[]): Promise<Record<string, { isProcessed: boolean; linkedConcertId?: string }>> {
    // 1. Get processed status from gmail_threads
    const { data: dbThreads } = await supabase
        .from('gmail_threads')
        .select('thread_id, is_processed')
        .in('thread_id', threadIds);

    // 2. Get linked concerts
    const { data: dbConcerts } = await supabase
        .from('concerts')
        .select('id, gmail_thread_id')
        .in('gmail_thread_id', threadIds);

    const statusMap: Record<string, { isProcessed: boolean; linkedConcertId?: string }> = {};

    // Initialize with default values
    threadIds.forEach(id => {
        statusMap[id] = { isProcessed: false };
    });

    // Merge DB thread status
    (dbThreads || []).forEach((t) => {
        if (statusMap[t.thread_id]) statusMap[t.thread_id].isProcessed = t.is_processed ?? false;
    });

    // Merge linked concert info
    (dbConcerts || []).forEach((c) => {
        if (c.gmail_thread_id && statusMap[c.gmail_thread_id]) statusMap[c.gmail_thread_id].linkedConcertId = c.id;
        // If linked to a concert, we can consider it "processed" logic-wise if we want, 
        // but let's keep it separate for now or fulfill the requirement:
        // "Marquer threads 'à traiter' si pas encore liés à un contact/concert"
    });

    return statusMap;
}

export async function syncGmailThreadToDb(thread: ThreadSummary, isProcessed: boolean = false) {
    const { error } = await supabase
        .from('gmail_threads')
        .upsert({
            thread_id: thread.id,
            contact_email: thread.fromEmail,
            subject: thread.subject,
            snippet: thread.snippet,
            last_message_date: thread.lastMessageDate.toISOString(),
            message_count: thread.messageCount,
            is_processed: isProcessed,
            updated_at: new Date().toISOString()
        }, {
            // Multi-groupe (BAR-1168 / BAR-1173) : un fil est unique dans son groupe, pas dans
            // toute la base (chaque groupe a sa boîte Gmail). `band_id` prend la valeur par
            // défaut de la base, le groupe du compte connecté.
            onConflict: 'band_id,thread_id'
        });

    if (error) {
        console.error('Error syncing Gmail thread:', error);
        throw error;
    }
}
