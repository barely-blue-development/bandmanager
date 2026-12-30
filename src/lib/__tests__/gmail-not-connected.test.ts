// BAR-1191 : page E-mails d'un groupe sans boîte Gmail connectée. Les fonctions Gmail répondent
// alors 409 (« Gmail not connected », `toGmailTokenPublicError`) : le front le traduit en
// `GmailNotConnectedError`, au message français, au lieu de l'erreur brute de supabase-js.
import { FunctionsHttpError } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const fn = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('../supabase', () => ({ supabase: { functions: { invoke: fn.invoke } } }))

import { GMAIL_NOT_CONNECTED_MESSAGE, GmailNotConnectedError, listThreads } from '../gmail'

const httpError = (status: number, body: unknown) =>
  new FunctionsHttpError(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))

beforeEach(() => {
  vi.clearAllMocks()
})

describe('fonctions Gmail : boîte non connectée (409)', () => {
  it('409 : GmailNotConnectedError, « Aucune boîte Gmail n’est connectée pour ce groupe. »', async () => {
    fn.invoke.mockResolvedValue({ data: null, error: httpError(409, { error: 'Gmail not connected', requestId: 'r1' }) })

    const result = listThreads(20)

    await expect(result).rejects.toBeInstanceOf(GmailNotConnectedError)
    await expect(result).rejects.toThrow(GMAIL_NOT_CONNECTED_MESSAGE)
    expect(GMAIL_NOT_CONNECTED_MESSAGE).toBe('Aucune boîte Gmail n’est connectée pour ce groupe.')
    expect(fn.invoke).toHaveBeenCalledWith('gmail-auth', { body: expect.objectContaining({ action: 'listThreads' }) })
  })

  it('tout autre échec (500, 401) : l’erreur d’origine, sans la confondre', async () => {
    const serverError = httpError(500, { error: 'Internal error', requestId: 'r2' })
    fn.invoke.mockResolvedValueOnce({ data: null, error: serverError })
    await expect(listThreads(20)).rejects.toBe(serverError)

    const authError = httpError(401, { error: 'Gmail auth failed', requestId: 'r3' })
    fn.invoke.mockResolvedValueOnce({ data: null, error: authError })
    await expect(listThreads(20)).rejects.toBe(authError)
  })

  it('réseau coupé (pas de réponse) : l’erreur d’origine', async () => {
    const offline = new TypeError('Failed to fetch')
    fn.invoke.mockResolvedValueOnce({ data: null, error: offline })

    await expect(listThreads(20)).rejects.toBe(offline)
  })
})
