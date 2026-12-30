// BAR-1182 : le lien « mot de passe oublié » est noté avant la création du client Supabase, qui lit
// puis retire les jetons de l'URL. L'événement PASSWORD_RECOVERY seul peut arriver avant l'abonnement.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const created = vi.hoisted(() => ({ recoveryNotedAtCreation: [] as Array<string | null> }))

vi.mock('@supabase/supabase-js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@supabase/supabase-js')>()),
  createClient: vi.fn(() => {
    created.recoveryNotedAtCreation.push(window.sessionStorage.getItem('bm:password-recovery'))
    return { auth: {} }
  }),
}))

const TOKENS = 'access_token=jwt&expires_in=3600&refresh_token=r&token_type=bearer'

async function loadClientAt(url: string) {
  window.history.replaceState(null, '', url)
  // En DEV, le client est gardé sur globalThis (HMR) : on repart d'un client neuf.
  globalThis.__bandmanager_supabase__ = undefined
  vi.resetModules()
  await import('../supabase')
}

beforeEach(() => {
  created.recoveryNotedAtCreation = []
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

  it('autre lien (confirmation d’inscription) ou page ordinaire : rien n’est noté', async () => {
    await loadClientAt(`/login#${TOKENS}&type=signup`)
    await loadClientAt('/concerts')
    expect(created.recoveryNotedAtCreation).toEqual([null, null])
  })
})
