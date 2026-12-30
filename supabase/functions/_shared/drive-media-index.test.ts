// @vitest-environment node
// BAR-211 (avis BAR-212, B2) : on exécute le vrai drive-media/index.ts avec
// Deno.serve, Deno.env et le client Supabase simulés, et fetch espionné.
// Sans JWT de session, avec un e-mail non confirmé ou un membre inactif, la
// fonction répond 401/403 sans aucun appel réseau vers Google. Secret absent
// ou illisible → 503 générique.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz012345'
const BAND = 'b1ae0b1e-0000-4000-8000-000000000001'

const state = vi.hoisted(() => ({
  users: {} as Record<string, { id: string; email: string; email_confirmed_at: string | null }>,
  appUsers: [] as { email: string; role: string; is_active: boolean; name: string; band_id: string }[],
  rpc: [] as { fn: string; args: unknown }[],
}))

vi.mock('jsr:@supabase/functions-js/edge-runtime.d.ts', () => ({}))

vi.mock('https://esm.sh/@supabase/supabase-js@2.47.0', () => ({
  createClient: () => ({
    auth: {
      getUser: async (token: string) => {
        const user = state.users[token]
        return user
          ? { data: { user }, error: null }
          : { data: { user: null }, error: new Error('invalid JWT') }
      },
    },
    rpc: async (fn: string, args: unknown) => {
      state.rpc.push({ fn, args })
      return { data: 1, error: null }
    },
    from: () => {
      let email: unknown
      const q = {
        select: () => q,
        eq: (_c: string, v: unknown) => {
          email = v
          return q
        },
        maybeSingle: async () => ({
          data: state.appUsers.find((u) => u.email === email) ?? null,
          error: null,
        }),
      }
      return q
    },
  }),
}))

type Handler = (req: Request) => Promise<Response>
let handler: Handler
const fetchSpy = vi.fn(async () => new Response('{}', { status: 500 }))

async function load(env: Record<string, string>) {
  vi.resetModules()
  ;(globalThis as unknown as { Deno: unknown }).Deno = {
    env: { get: (k: string) => env[k] },
    serve: (h: Handler) => {
      handler = h
    },
  }
  vi.stubGlobal('fetch', fetchSpy)
  await import('../drive-media/index.ts')
}

const BASE_ENV = {
  SUPABASE_URL: 'http://supabase.test',
  SUPABASE_ANON_KEY: 'anon-key-test',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key-test',
}

function get(token: string | null) {
  const headers: Record<string, string> = { Origin: 'https://band-manager.org' }
  if (token) headers.Authorization = `Bearer ${token}`
  return new Request(`http://edge.test/drive-media?file=${ID}`, { headers })
}

beforeEach(() => {
  fetchSpy.mockClear()
  state.rpc = []
  vi.spyOn(console, 'log').mockImplementation(() => {})
  state.users = {
    'tok-membre': { id: 'u1', email: 'membre@groupe.test', email_confirmed_at: '2026-01-01T00:00:00Z' },
    'tok-usurpateur': { id: 'u2', email: 'membre@groupe.test', email_confirmed_at: null },
    'tok-inactif': { id: 'u3', email: 'ancien@groupe.test', email_confirmed_at: '2026-01-01T00:00:00Z' },
    'tok-externe': { id: 'u4', email: 'externe@ailleurs.test', email_confirmed_at: '2026-01-01T00:00:00Z' },
  }
  state.appUsers = [
    { email: 'membre@groupe.test', role: 'member', is_active: true, name: 'Membre', band_id: BAND },
    { email: 'ancien@groupe.test', role: 'member', is_active: false, name: 'Ancien', band_id: BAND },
  ]
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete (globalThis as { Deno?: unknown }).Deno
})

describe('drive-media/index.ts', () => {
  it.each([
    [null, 401],
    ['anon-key-test', 401],
    ['tok-usurpateur', 403],
    ['tok-inactif', 403],
    ['tok-externe', 403],
  ])('appelant %s → %s, aucun appel Google', async (token, status) => {
    await load({
      ...BASE_ENV,
      GOOGLE_DRIVE_SA_KEY: '{"client_email":"x@y.test","private_key":"-----BEGIN PRIVATE KEY-----"}',
    })
    const res = await handler(get(token))
    expect(res.status).toBe(status)
    expect(fetchSpy).not.toHaveBeenCalled()
    // BAR-224 : aucune écriture en base (clé service-role) pour un appelant refusé.
    expect(state.rpc).toEqual([])
  })

  it('membre actif, secret absent → 503 drive_not_configured, aucun appel Google', async () => {
    await load(BASE_ENV)
    const res = await handler(get('tok-membre'))
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'drive_not_configured' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('secret illisible → 503 générique, sans extrait de la clé', async () => {
    const log = vi.mocked(console.log)
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    await load({
      ...BASE_ENV,
      GOOGLE_DRIVE_SA_KEY: '{"private_key":"-----BEGIN PRIVATE KEY-----\nFRAGMENT-SECRET',
    })
    const res = await handler(get('tok-membre'))
    expect(res.status).toBe(503)
    expect(await res.text()).not.toContain('FRAGMENT')
    const logged = JSON.stringify([...log.mock.calls, ...err.mock.calls])
    expect(logged).not.toContain('FRAGMENT')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('BAR-224 / BAR-1172 : base appelée par le client borné au groupe, jamais sans membre vérifié', async () => {
    const src = (await import('../drive-media/index.ts?raw')).default as string
    expect(src).toMatch(/db\.rpc\('drive_media_record_revisions', \{ p_items: items \}\)/)
    expect(src).toMatch(/db\.rpc\('drive_media_root_owners', \{ p_folder_ids: folderIds \}\)/)
    // G13 : ni client service-role ni p_band_id dans la fonction (posé par forBand).
    const code = src.replace(/^\s*\/\/.*$/gm, '')
    expect(code).not.toMatch(/createClient|SUPABASE_SERVICE_ROLE_KEY|p_band_id/)
    expect(src).toMatch(/auth\.ok \? callerFor\(auth\.db\) : auth\.response/)
  })
})
