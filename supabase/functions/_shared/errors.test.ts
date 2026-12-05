import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PublicError, badRequest, createRequestId, gmailApiError, toClientError } from './errors'

const RID = 'req-123'

describe('toClientError (BAR-21)', () => {
  it('masque une erreur interne : « Internal error » + requestId, statut 500', () => {
    const res = toClientError(new Error('Missing OAuth secrets for refresh'), RID)
    expect(res.status).toBe(500)
    expect(res.body).toEqual({ error: 'Internal error', requestId: RID })
    expect(res.logMessage).toBe('Missing OAuth secrets for refresh')
  })

  it('masque une erreur Postgres (objet non Error avec message)', () => {
    const pgError = { message: 'relation "integration_tokens" does not exist', code: '42P01' }
    const res = toClientError(pgError, RID)
    expect(res.status).toBe(500)
    expect(res.body.error).toBe('Internal error')
    expect(JSON.stringify(res.body)).not.toContain('integration_tokens')
    expect(res.logMessage).toContain('integration_tokens')
  })

  it('masque une valeur levée quelconque', () => {
    const res = toClientError('boom', RID)
    expect(res.body).toEqual({ error: 'Internal error', requestId: RID })
    expect(res.logMessage).toBe('boom')
  })

  it('expose le message fixe d’une requête invalide (400)', () => {
    const res = toClientError(badRequest('Invalid threadId'), RID)
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'Invalid threadId', requestId: RID })
  })

  it('n’expose jamais le détail d’une PublicError, seulement son message fixe', () => {
    const err = new PublicError(400, 'Gmail authorization failed', 'exchange: invalid_grant Bad Request')
    const res = toClientError(err, RID)
    expect(res.status).toBe(400)
    expect(res.body).toEqual({ error: 'Gmail authorization failed', requestId: RID })
    expect(JSON.stringify(res.body)).not.toContain('invalid_grant')
    expect(res.logMessage).toContain('invalid_grant')
  })
})

describe('gmailApiError', () => {
  const detail = 'listThreads (500): {"error":{"message":"Backend Error secret-ish"}}'

  it.each([
    [401, 401, 'Gmail auth failed'],
    [403, 401, 'Gmail auth failed'],
    [404, 404, 'Gmail resource not found'],
    [429, 429, 'Gmail rate limit'],
    [500, 502, 'Gmail API error'],
    [503, 502, 'Gmail API error'],
  ])('Google %i → %i « %s », sans le corps Google', (googleStatus, status, message) => {
    const res = toClientError(gmailApiError(googleStatus, detail), RID)
    expect(res.status).toBe(status)
    expect(res.body).toEqual({ error: message, requestId: RID })
    expect(JSON.stringify(res.body)).not.toContain('Backend Error')
    expect(res.logMessage).toContain('Backend Error')
  })
})

describe('createRequestId', () => {
  it('produit des identifiants distincts', () => {
    const a = createRequestId()
    const b = createRequestId()
    expect(a).toBeTruthy()
    expect(a).not.toBe(b)
  })
})

describe('gmail-auth : garde-fou statique', () => {
  const source = readFileSync(resolve(process.cwd(), 'supabase/functions/gmail-auth/index.ts'), 'utf8')

  it('passe par toClientError dans le catch final', () => {
    expect(source).toContain('toClientError(error, requestId)')
  })

  it('ne renvoie jamais error.message / message brut au client', () => {
    expect(source).not.toMatch(/jsonResponse\([^)]*\{\s*error:\s*(message|error\.message|e\.message)\b/)
    expect(source).not.toMatch(/jsonResponse\(req, await response\.json\(\)\)/)
    expect(source).not.toContain('Google Error:')
  })
})
