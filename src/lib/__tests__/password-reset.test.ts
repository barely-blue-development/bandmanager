// BAR-1182 : « mot de passe oublié » (demande du lien, nouveau mot de passe).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AuthApiError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
  AuthWeakPasswordError,
} from '@supabase/supabase-js'

const mocks = vi.hoisted(() => ({ resetPasswordForEmail: vi.fn(), updateUser: vi.fn() }))

vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { resetPasswordForEmail: mocks.resetPasswordForEmail, updateUser: mocks.updateUser } },
}))

import { PASSWORD_MESSAGES } from '../password-change'
import {
  classifyNewPasswordError,
  classifyResetRequestError,
  requestPasswordReset,
  setNewPassword,
} from '../password-reset'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null })
  mocks.updateUser.mockResolvedValue({ data: { user: {} }, error: null })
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
    ['refus sans code', new AuthApiError('Bad request', 400, undefined)],
  ])('%s : même message neutre qu’un envoi réussi', (_label, error) => {
    expect(classifyResetRequestError(error)).toBe('sent')
  })

  it('adresse mal formée : dite, quel que soit le compte', () => {
    expect(classifyResetRequestError(new AuthApiError('Unable to validate email address: invalid format', 400, 'validation_failed'))).toBe(
      'invalid-email'
    )
    expect(classifyResetRequestError(new AuthApiError('Email address is invalid', 400, 'email_address_invalid'))).toBe('invalid-email')
  })

  it('aucune réponse : hors ligne avéré, ou passerelle indisponible', () => {
    expect(classifyResetRequestError(new AuthRetryableFetchError('Failed to fetch', 0))).toBe('offline')
    expect(classifyResetRequestError(new TypeError('Failed to fetch'))).toBe('offline')
    expect(classifyResetRequestError(new AuthRetryableFetchError('Service Unavailable', 503))).toBe('unavailable')
    expect(classifyResetRequestError(new AuthRetryableFetchError('Gateway Timeout', 504))).toBe('unavailable')
  })
})

describe('setNewPassword', () => {
  it('sans mot de passe actuel : la session ouverte par le lien en dispense', async () => {
    await setNewPassword('Scene-2027!')
    expect(mocks.updateUser).toHaveBeenCalledWith({ password: 'Scene-2027!' })
  })

  it('lève l’erreur d’Auth telle quelle', async () => {
    const error = new AuthApiError('Current password required when setting new password.', 400, 'current_password_required')
    mocks.updateUser.mockResolvedValue({ data: { user: null }, error })
    await expect(setNewPassword('Scene-2027!')).rejects.toBe(error)
  })

  it('harnais ?__e2e : aucun appel à Supabase', async () => {
    window.sessionStorage.setItem('bm_e2e', '1')
    await setNewPassword('Scene-2027!')
    expect(mocks.updateUser).not.toHaveBeenCalled()
  })
})

describe('classifyNewPasswordError', () => {
  it.each([
    ['session ordinaire (mot de passe actuel exigé, BAR-845)', new AuthApiError('Current password required when setting new password.', 400, 'current_password_required')],
    ['session expirée', new AuthApiError('Session not found', 403, 'session_not_found')],
    ['jeton invalide', new AuthApiError('invalid JWT', 401, 'bad_jwt')],
    ['refus 401 sans code', new AuthApiError('Unauthorized', 401, undefined)],
    ['session absente', new AuthSessionMissingError()],
    ['réauthentification exigée', new AuthApiError('Password update requires reauthentication', 400, 'reauthentication_needed')],
  ])('%s : le lien n’est plus valide', (_label, error) => {
    expect(classifyNewPasswordError(error)).toEqual({ kind: 'link' })
  })

  it('mot de passe trop facile à deviner : sous « Nouveau »', () => {
    expect(classifyNewPasswordError(new AuthWeakPasswordError('Password is known to be weak', 422, ['pwned']))).toEqual({
      kind: 'field',
      field: 'next',
      message: PASSWORD_MESSAGES.weak,
    })
  })

  it('identique à l’actuel : sous « Nouveau »', () => {
    expect(
      classifyNewPasswordError(new AuthApiError('New password should be different from the old password.', 422, 'same_password'))
    ).toEqual({ kind: 'field', field: 'next', message: PASSWORD_MESSAGES.same })
  })

  it('trop de tentatives : en tête du formulaire', () => {
    expect(classifyNewPasswordError(new AuthApiError('Too many requests', 429, 'over_request_rate_limit'))).toEqual({
      kind: 'form',
      message: PASSWORD_MESSAGES.rateLimited,
    })
  })

  it('hors connexion ou erreur serveur : « Réessayer », saisie gardée', () => {
    expect(classifyNewPasswordError(new AuthRetryableFetchError('Failed to fetch', 0))).toEqual({ kind: 'retry', offline: true })
    expect(classifyNewPasswordError(new AuthApiError('Internal error', 500, 'unexpected_failure'))).toEqual({
      kind: 'retry',
      offline: false,
    })
  })
})
