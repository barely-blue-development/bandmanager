// BAR-1182 : « mot de passe oublié », demande du lien (le nouveau mot de passe : password-change.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js'

const mocks = vi.hoisted(() => ({ resetPasswordForEmail: vi.fn() }))

vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { resetPasswordForEmail: mocks.resetPasswordForEmail } },
}))

import { classifyResetRequestError, requestPasswordReset } from '../password-reset'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null })
})

afterEach(() => {
  window.sessionStorage.clear()
})

describe('requestPasswordReset', () => {
  it('le lien revient sur /reset-password du domaine en cours', async () => {
    await requestPasswordReset('membre@bandmanager.test')
    expect(mocks.resetPasswordForEmail).toHaveBeenCalledWith('membre@bandmanager.test', {
      redirectTo: `${window.location.origin}/reset-password`,
    })
  })

  it('lève l’erreur d’Auth telle quelle', async () => {
    const error = new AuthApiError('Email rate limit exceeded', 429, 'over_email_send_rate_limit')
    mocks.resetPasswordForEmail.mockResolvedValue({ data: null, error })
    await expect(requestPasswordReset('membre@bandmanager.test')).rejects.toBe(error)
  })

  it('harnais ?__e2e : aucun appel à Supabase', async () => {
    window.sessionStorage.setItem('bm_e2e', '1')
    await requestPasswordReset('e2e@example.com')
    expect(mocks.resetPasswordForEmail).not.toHaveBeenCalled()
  })
})

describe('classifyResetRequestError : pas d’énumération des comptes', () => {
  it.each([
    // Refus qui ne concernent qu'un compte existant : ils ne doivent rien révéler.
    ['nouvelle demande trop rapprochée (compte existant)', new AuthApiError('For security purposes, you can only request this after 42 seconds.', 429, 'over_email_send_rate_limit')],
    ['limite d’envoi du projet', new AuthApiError('Email rate limit exceeded', 429, 'over_email_send_rate_limit')],
    ['échec de l’envoi de l’e-mail (compte existant)', new AuthApiError('Error sending recovery email', 500, 'unexpected_failure')],
    ['adresse refusée par le SMTP', new AuthApiError('Email address not authorized', 400, 'email_address_not_authorized')],
    ['adresse refusée à l’envoi', new AuthApiError('Email address "x@y.test" is invalid', 400, 'email_address_invalid')],
    ['refus sans code', new AuthApiError('Bad request', 400, undefined)],
  ])('%s : même message neutre qu’un envoi réussi', (_label, error) => {
    expect(classifyResetRequestError(error)).toBe('sent')
  })

  it('adresse mal formée (validation_failed) : dite, quel que soit le compte', () => {
    expect(classifyResetRequestError(new AuthApiError('Unable to validate email address: invalid format', 400, 'validation_failed'))).toBe(
      'invalid-email'
    )
  })

  it('aucune réponse : hors ligne avéré, ou passerelle indisponible', () => {
    expect(classifyResetRequestError(new AuthRetryableFetchError('Failed to fetch', 0))).toBe('offline')
    expect(classifyResetRequestError(new TypeError('Failed to fetch'))).toBe('offline')
    expect(classifyResetRequestError(new AuthRetryableFetchError('Service Unavailable', 503))).toBe('unavailable')
    expect(classifyResetRequestError(new AuthRetryableFetchError('Gateway Timeout', 504))).toBe('unavailable')
  })
})
