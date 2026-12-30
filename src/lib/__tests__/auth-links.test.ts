// BAR-1182 : adresses de retour des liens d'e-mail et lecture de l'URL au retour.
import { afterEach, describe, expect, it } from 'vitest'
import {
  EMAIL_CONFIRMATION_PATH,
  PASSWORD_RECOVERY_KEY,
  RESET_PASSWORD_PATH,
  authRedirectUrl,
  clearPasswordRecovery,
  hasAuthLinkError,
  hasPendingPasswordRecovery,
  isRecoveryLink,
  markPasswordRecovery,
} from '../auth-links'

afterEach(() => {
  window.sessionStorage.clear()
})

describe('routes de retour à déclarer dans Supabase Auth (BAR-1181)', () => {
  it('réinitialisation sur /reset-password, confirmation d’inscription sur /login', () => {
    expect(RESET_PASSWORD_PATH).toBe('/reset-password')
    expect(EMAIL_CONFIRMATION_PATH).toBe('/login')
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
