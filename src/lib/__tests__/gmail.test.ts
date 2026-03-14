import { describe, it, expect } from 'vitest';
import { extractEmailBody, GmailMessage } from '../gmail';

describe('extractEmailBody', () => {
    it('should extract body from payload.body.data', () => {
        const message: GmailMessage = {
            id: '1',
            threadId: '1',
            labelIds: [],
            snippet: '',
            internalDate: '1234567890',
            payload: {
                headers: [],
                body: {
                    size: 10,
                    data: 'SGVsbG8gV29ybGQ=', // "Hello World" in base64url
                },
            },
        };

        const body = extractEmailBody(message);
        expect(body).toBe('Hello World');
    });

    it('should extract body from parts (text/plain)', () => {
        const message: GmailMessage = {
            id: '1',
            threadId: '1',
            labelIds: [],
            snippet: '',
            internalDate: '1234567890',
            payload: {
                headers: [],
                body: { size: 0 },
                parts: [
                    {
                        mimeType: 'text/plain',
                        body: { data: 'SGVsbG8gV29ybGQ=' },
                    },
                ],
            },
        };

        const body = extractEmailBody(message);
        expect(body).toBe('<pre style="white-space: pre-wrap; font-family: inherit;">Hello World</pre>');
    });

    it('should extract body from parts (text/html)', () => {
        const message: GmailMessage = {
            id: '1',
            threadId: '1',
            labelIds: [],
            snippet: '',
            internalDate: '1234567890',
            payload: {
                headers: [],
                body: { size: 0 },
                parts: [
                    {
                        mimeType: 'text/html',
                        body: { data: 'PGgxPkhlbGxvIFdvcmxkPC9oMT4=' }, // "<h1>Hello World</h1>"
                    },
                ],
            },
        };

        const body = extractEmailBody(message);
        expect(body).toBe('<h1>Hello World</h1>');
    });
});
