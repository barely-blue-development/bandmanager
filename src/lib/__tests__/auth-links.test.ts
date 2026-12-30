// BAR-1182 : adresses de retour des liens d'e-mail et lecture de l'URL au retour.
import { afterEach, describe, expect, it } from 'vitest'
import {
  APP_HOME_PATH,
  EMAIL_CONFIRMATION_PATH,
  EMAIL_CONFIRMED_KEY,
  PASSWORD_RECOVERY_KEY,
  RESET_PASSWORD_PATH,
  authRedirectUrl,
  clearEmailConfirmed,
  clearPasswordRecovery,
  hasAuthLinkError,
  hasPendingPasswordRecovery,
  isEmailLinkSession,
  isRecoveryLink,
  markEmailConfirmed,
  markPasswordRecovery,
  readAccessTokenClaims,
  readEmailConfirmed,
  readEmailLinkSession,
} from '../auth-links'

/** Jeton d'accès non signé, encodé en base64url comme ceux de Supabase Auth. */
function accessToken(claims: Record<string, unknown>) {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value), 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(claims)}.signature`
}

afterEach(() => {
  window.sessionStorage.clear()
})

describe('routes de retour à déclarer dans Supabase Auth (BAR-1181)', () => {
  it('réinitialisation sur /reset-password, confirmation d’inscription sur /login', () => {
    expect(RESET_PASSWORD_PATH).toBe('/reset-password')
    expect(EMAIL_CONFIRMATION_PATH).toBe('/login')
    expect(APP_HOME_PATH).toBe('/concerts')
  })

  it('adresse absolue construite sur le domaine en cours (window.location.origin)', () => {
    expect(authRedirectUrl(RESET_PASSWORD_PATH)).toBe(`${window.location.origin}/reset-password`)
    expect(authRedirectUrl(EMAIL_CONFIRMATION_PATH)).toBe(`${window.location.origin}/login`)
  })
})

describe('isRecoveryLink : lien « mot de passe oublié » accepté par Supabase', () => {
  const tokens = 'access_token=jwt&expires_in=3600&refresh_token=r&token_type=bearer'

  it('jeton et type=recovery dans le fragment', () => {
    expect(isRecoveryLink(`https://www.band-manager.org/reset-password#${tokens}&type=recovery`)).toBe(true)
    // Supabase a renvoyé vers la Site URL (adresse de retour non autorisée) : même lien.
    expect(isRecoveryLink(`https://band-manager.org/#${tokens}&type=recovery`)).toBe(true)
  })

  it('autres liens : inscription, connexion Google, lien refusé, rien dans l’URL', () => {
    expect(isRecoveryLink(`https://band-manager.org/login#${tokens}&type=signup`)).toBe(false)
    expect(isRecoveryLink(`https://band-manager.org/#${tokens}`)).toBe(false)
    expect(isRecoveryLink('https://band-manager.org/reset-password#error=access_denied&error_code=otp_expired')).toBe(false)
    expect(isRecoveryLink('https://band-manager.org/reset-password#type=recovery')).toBe(false)
    expect(isRecoveryLink('https://band-manager.org/reset-password?type=recovery&access_token=jwt')).toBe(false)
    expect(isRecoveryLink('https://band-manager.org/concerts')).toBe(false)
  })
})

describe('readEmailLinkSession : lien d’e-mail accepté, lu avant le client', () => {
  const tokens = 'access_token=jwt&expires_in=3600&refresh_token=r&token_type=bearer'

  it('jeton et type dans le fragment', () => {
    expect(readEmailLinkSession(`https://band-manager.org/login#${tokens}&type=signup`)).toEqual({ type: 'signup', accessToken: 'jwt' })
    expect(readEmailLinkSession(`https://band-manager.org/#${tokens}&type=recovery`)).toEqual({ type: 'recovery', accessToken: 'jwt' })
  })

  it('retour de connexion Google (sans type), lien refusé, rien dans l’URL : aucun lien', () => {
    expect(readEmailLinkSession(`https://band-manager.org/#${tokens}&provider_token=g`)).toBeNull()
    expect(readEmailLinkSession('https://band-manager.org/login#error=access_denied&error_code=otp_expired')).toBeNull()
    expect(readEmailLinkSession('https://band-manager.org/login?type=signup&access_token=jwt')).toBeNull()
    expect(readEmailLinkSession('https://band-manager.org/login')).toBeNull()
  })
})

describe('session ouverte par un lien d’e-mail (claim amr du jeton)', () => {
  it('lecture locale du jeton : méthodes et adresse, y compris hors ASCII', () => {
    const token = accessToken({
      email: 'zoé@exemple.fr',
      amr: [{ method: 'otp', timestamp: 1767052800 }],
      user_metadata: { full_name: 'Zoé Lefèvre' },
    })
    expect(readAccessTokenClaims(token)).toEqual({ amr: ['otp'], email: 'zoé@exemple.fr' })
    // Forme de la norme (RFC 8176) : chaînes.
    expect(readAccessTokenClaims(accessToken({ amr: ['password'] }))).toEqual({ amr: ['password'], email: null })
  })

  it.each(['otp', 'magiclink', 'recovery'])('méthode %s : session de lien d’e-mail', (method) => {
    expect(isEmailLinkSession(accessToken({ amr: [{ method, timestamp: 1 }] }))).toBe(true)
  })

  it('connexion par mot de passe ou Google : session ordinaire', () => {
    expect(isEmailLinkSession(accessToken({ amr: [{ method: 'password', timestamp: 1 }] }))).toBe(false)
    expect(isEmailLinkSession(accessToken({ amr: [{ method: 'oauth', timestamp: 1 }] }))).toBe(false)
  })

  it('jeton absent, illisible ou sans claim amr : on ne sait pas (null)', () => {
    expect(isEmailLinkSession(undefined)).toBeNull()
    expect(isEmailLinkSession('')).toBeNull()
    expect(isEmailLinkSession('pas-un-jwt')).toBeNull()
    expect(isEmailLinkSession('a.%%%.c')).toBeNull()
    expect(isEmailLinkSession(accessToken({ email: 'membre@bandmanager.test' }))).toBeNull()
    expect(readAccessTokenClaims('a.bnVsbA.c')).toBeNull() // « null »
  })
})

describe('hasAuthLinkError : lien refusé par Supabase', () => {
  it('lien expiré ou déjà utilisé : erreur dans le fragment (flux implicite)', () => {
    expect(
      hasAuthLinkError({
        hash: '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',
        search: '',
      })
    ).toBe(true)
  })

  it('erreur dans la requête (flux PKCE)', () => {
    expect(hasAuthLinkError({ hash: '', search: '?error=access_denied&error_code=otp_expired' })).toBe(true)
    expect(hasAuthLinkError({ hash: '', search: '?error_description=Email+link+is+invalid' })).toBe(true)
  })

  it('aucune erreur : URL vide, jetons, ou paramètres sans rapport', () => {
    expect(hasAuthLinkError({ hash: '', search: '' })).toBe(false)
    expect(hasAuthLinkError({ hash: '#access_token=jwt&type=signup', search: '' })).toBe(false)
    expect(hasAuthLinkError({ hash: '', search: '?__e2e' })).toBe(false)
  })
})

describe('confirmation d’inscription notée pour la page de connexion', () => {
  it('posée avec l’adresse, lue, puis retirée', () => {
    expect(readEmailConfirmed()).toBeNull()
    markEmailConfirmed('nouveau@bandmanager.test')
    expect(window.sessionStorage.getItem(EMAIL_CONFIRMED_KEY)).toBe('nouveau@bandmanager.test')
    expect(readEmailConfirmed()).toBe('nouveau@bandmanager.test')
    clearEmailConfirmed()
    expect(readEmailConfirmed()).toBeNull()
  })

  it('adresse inconnue : notée quand même, sans adresse', () => {
    markEmailConfirmed(null)
    expect(readEmailConfirmed()).toBe('')
  })
})

describe('parcours « mot de passe oublié » noté dans l’onglet', () => {
  it('posé, lu, puis retiré', () => {
    expect(hasPendingPasswordRecovery()).toBe(false)
    markPasswordRecovery()
    expect(window.sessionStorage.getItem(PASSWORD_RECOVERY_KEY)).toBe('1')
    expect(hasPendingPasswordRecovery()).toBe(true)
    clearPasswordRecovery()
    expect(hasPendingPasswordRecovery()).toBe(false)
  })
})
