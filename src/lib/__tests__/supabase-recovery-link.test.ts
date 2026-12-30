// BAR-1182 : les liens d'e-mail sont lus avant la création du client Supabase, qui lit puis retire
// les jetons de l'URL. « Mot de passe oublié » : noté (l'événement PASSWORD_RECOVERY seul peut
// arriver avant l'abonnement). Confirmation d'inscription : la session du lien n'est pas gardée.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const created = vi.hoisted(() => ({
  recoveryNotedAtCreation: [] as Array<string | null>,
  urlAtCreation: [] as string[],
  adminSignOut: vi.fn(),
}))

vi.mock('@supabase/supabase-js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@supabase/supabase-js')>()),
  createClient: vi.fn(() => {
    created.recoveryNotedAtCreation.push(window.sessionStorage.getItem('bm:password-recovery'))
    created.urlAtCreation.push(window.location.href)
    return { auth: { admin: { signOut: created.adminSignOut } } }
  }),
}))

const TOKENS = 'access_token=jwt&expires_in=3600&refresh_token=r&token_type=bearer'

/** Jeton d'accès d'un lien de confirmation (non signé : seul son contenu compte ici). */
function signupAccessToken(email: string) {
  const encode = (value: unknown) =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${encode({ alg: 'HS256' })}.${encode({ email, amr: [{ method: 'otp', timestamp: 1 }] })}.sig`
}

async function loadClientAt(url: string) {
  window.history.replaceState(null, '', url)
  // En DEV, le client est gardé sur globalThis (HMR) : on repart d'un client neuf.
  globalThis.__bandmanager_supabase__ = undefined
  vi.resetModules()
  await import('../supabase')
}

beforeEach(() => {
  created.recoveryNotedAtCreation = []
  created.urlAtCreation = []
  created.adminSignOut.mockReset()
  created.adminSignOut.mockResolvedValue({ data: null, error: null })
  window.sessionStorage.clear()
  globalThis.__bandmanager_supabase__ = undefined
})

afterEach(() => {
  window.history.replaceState(null, '', '/')
  window.sessionStorage.clear()
  globalThis.__bandmanager_supabase__ = undefined
})

describe('client Supabase et lien « mot de passe oublié »', () => {
  it('lien de récupération (même renvoyé vers la Site URL) : noté avant la création du client', async () => {
    await loadClientAt(`/#${TOKENS}&type=recovery`)
    expect(created.recoveryNotedAtCreation).toEqual(['1'])
  })

  it('autre lien (confirmation d’inscription) ou page ordinaire : pas de parcours « mot de passe oublié »', async () => {
    await loadClientAt(`/login#${TOKENS}&type=signup`)
    await loadClientAt('/concerts')
    expect(created.recoveryNotedAtCreation).toEqual([null, null])
  })
})

describe('client Supabase et lien de confirmation d’inscription', () => {
  it('jetons retirés de l’URL avant le client, adresse notée, session fermée côté serveur', async () => {
    const token = signupAccessToken('nouveau@bandmanager.test')
    await loadClientAt(`/login?from=mail#access_token=${token}&expires_in=3600&refresh_token=r&token_type=bearer&type=signup`)

    // Le client ne voit jamais les jetons : il ne garde pas la session.
    expect(created.urlAtCreation).toEqual([`${window.location.origin}/login?from=mail`])
    expect(window.location.hash).toBe('')
    expect(window.sessionStorage.getItem('bm:email-confirmed')).toBe('nouveau@bandmanager.test')
    expect(created.adminSignOut).toHaveBeenCalledWith(token, 'local')
  })

  it('fermeture côté serveur en échec : sans effet sur le démarrage', async () => {
    created.adminSignOut.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(loadClientAt(`/login#${TOKENS}&type=signup`)).resolves.toBeUndefined()
    expect(window.sessionStorage.getItem('bm:email-confirmed')).toBe('')
  })

  it('lien « mot de passe oublié » ou retour Google : jetons laissés au client, rien n’est fermé', async () => {
    await loadClientAt(`/#${TOKENS}&type=recovery`)
    await loadClientAt(`/#${TOKENS}&provider_token=g`)
    expect(created.urlAtCreation.every((url) => url.includes('access_token=jwt'))).toBe(true)
    expect(created.adminSignOut).not.toHaveBeenCalled()
    expect(window.sessionStorage.getItem('bm:email-confirmed')).toBeNull()
  })
})
