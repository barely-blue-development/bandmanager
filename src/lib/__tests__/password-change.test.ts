// BAR-843 : changement de mot de passe (A2, avis de Charles sur BAR-844, rejeu BAR-862).
// BAR-1182 : nouveau mot de passe depuis le lien « mot de passe oublié ».
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AuthApiError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
  AuthWeakPasswordError,
} from '@supabase/supabase-js'

const mocks = vi.hoisted(() => ({ updateUser: vi.fn(), signInWithPassword: vi.fn() }))

vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { updateUser: mocks.updateUser, signInWithPassword: mocks.signInWithPassword } },
}))

import {
  PASSWORD_CHANGED_MESSAGE,
  PASSWORD_MESSAGES,
  changePassword,
  classifyNewPasswordError,
  classifyPasswordChangeError,
  setNewPassword,
  validateNewPassword,
  validatePasswordChange,
} from '../password-change'

// Message identique pour les deux refus du mot de passe actuel (source de Supabase Auth) :
// seul le code permet de les distinguer.
const SAME_SERVER_MESSAGE = 'Current password required when setting new password.'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.updateUser.mockResolvedValue({ data: { user: {} }, error: null })
})

afterEach(() => {
  window.sessionStorage.clear()
})

describe('validatePasswordChange : contrôles avant la confirmation', () => {
  const valid = { current: 'ancienmdp1', next: 'Scene-2027!', confirm: 'Scene-2027!' }

  it('saisie correcte : aucune erreur', () => {
    expect(validatePasswordChange(valid)).toEqual({})
  })

  it('moins de 8 caractères, sous « Nouveau »', () => {
    expect(validatePasswordChange({ ...valid, next: '1234567', confirm: '1234567' })).toEqual({
      next: 'Au moins 8 caractères.',
    })
    expect(validatePasswordChange({ ...valid, next: '12345678', confirm: '12345678' })).toEqual({})
  })

  it('confirmation différente, sous « Confirmer »', () => {
    expect(validatePasswordChange({ ...valid, confirm: 'Scene-2028!' })).toEqual({
      confirm: 'Les deux mots de passe ne correspondent pas.',
    })
  })

  it('nouveau identique à l’actuel, sous « Nouveau »', () => {
    expect(validatePasswordChange({ current: 'Scene-2027!', next: 'Scene-2027!', confirm: 'Scene-2027!' })).toEqual({
      next: 'Le nouveau mot de passe doit être différent de l’actuel.',
    })
  })

  it('mot de passe actuel vide, sous « Actuel »', () => {
    expect(validatePasswordChange({ ...valid, current: '' })).toEqual({ current: PASSWORD_MESSAGES.currentRequired })
  })

  it('les mots de passe ne sont pas rognés', () => {
    expect(validatePasswordChange({ current: 'x', next: ' 1234567', confirm: '1234567 ' })).toEqual({
      confirm: PASSWORD_MESSAGES.mismatch,
    })
  })

  it('trop court et identique à l’actuel : « Au moins 8 caractères » d’abord', () => {
    expect(validatePasswordChange({ current: 'court', next: 'court', confirm: 'court' })).toEqual({
      next: PASSWORD_MESSAGES.tooShort,
    })
  })
})

// Règles communes au profil et à la réinitialisation par e-mail (BAR-1182).
describe('validateNewPassword', () => {
  it('saisie correcte : aucune erreur', () => {
    expect(validateNewPassword('Scene-2027!', 'Scene-2027!')).toEqual({})
  })

  it('moins de 8 caractères et confirmation différente', () => {
    expect(validateNewPassword('1234567', '1234567')).toEqual({ next: PASSWORD_MESSAGES.tooShort })
    expect(validateNewPassword('Scene-2027!', 'Scene-2028!')).toEqual({ confirm: PASSWORD_MESSAGES.mismatch })
    expect(validateNewPassword('', '')).toEqual({ next: PASSWORD_MESSAGES.tooShort })
  })
})

describe('classifyPasswordChangeError : chaque code d’erreur → son message', () => {
  it.each([
    ['current_password_invalid', { kind: 'field', field: 'current', message: 'Mot de passe actuel incorrect.' }],
    ['current_password_mismatch', { kind: 'field', field: 'current', message: 'Mot de passe actuel incorrect.' }],
    ['current_password_required', { kind: 'field', field: 'current', message: PASSWORD_MESSAGES.currentRequired }],
    ['same_password', { kind: 'field', field: 'next', message: PASSWORD_MESSAGES.same }],
    ['over_request_rate_limit', { kind: 'form', message: 'Trop de tentatives. Réessayez dans quelques minutes.' }],
    ['reauthentication_needed', { kind: 'form', message: PASSWORD_MESSAGES.reauthenticationNeeded }],
  ])('%s', (code, expected) => {
    const status = code === 'over_request_rate_limit' ? 429 : 400
    expect(classifyPasswordChangeError(new AuthApiError(SAME_SERVER_MESSAGE, status, code))).toEqual(expected)
  })

  it('le message dépend du code, jamais du texte du serveur', () => {
    const required = classifyPasswordChangeError(new AuthApiError(SAME_SERVER_MESSAGE, 400, 'current_password_required'))
    const invalid = classifyPasswordChangeError(new AuthApiError(SAME_SERVER_MESSAGE, 400, 'current_password_invalid'))
    expect(required).not.toEqual(invalid)
  })

  it('weak_password, sous « Nouveau »', () => {
    expect(classifyPasswordChangeError(new AuthWeakPasswordError('Password is known to be weak', 422, ['pwned']))).toEqual({
      kind: 'field',
      field: 'next',
      message: PASSWORD_MESSAGES.weak,
    })
  })

  it('HTTP 429 sans code : limite de tentatives (écran 14 bis)', () => {
    expect(classifyPasswordChangeError(new AuthApiError('Too many requests', 429, undefined))).toEqual({
      kind: 'form',
      message: PASSWORD_MESSAGES.rateLimited,
    })
  })

  it.each([
    ['hors connexion', new AuthRetryableFetchError('Failed to fetch', 0), true],
    ['passerelle indisponible (503)', new AuthRetryableFetchError('Service Unavailable', 503), false],
    ['erreur serveur', new AuthApiError('Internal error', 500, 'unexpected_failure'), false],
    ['session absente', new AuthSessionMissingError(), false],
    ['erreur inconnue', new Error('boom'), false],
  ])('%s : notification « Réessayer », « Pas de connexion » seulement hors ligne avéré', (_label, error, offline) => {
    expect(classifyPasswordChangeError(error)).toEqual({ kind: 'retry', offline })
  })

  it('après le changement, la notification annonce la fin des autres sessions (Zoé, BAR-948)', () => {
    expect(PASSWORD_CHANGED_MESSAGE).toBe('Mot de passe changé. Vos autres appareils sont déconnectés.')
  })
})

describe('changePassword', () => {
  it('vérifie le mot de passe actuel côté serveur, sans signInWithPassword', async () => {
    await changePassword('ancienmdp1', 'Scene-2027!')
    expect(mocks.updateUser).toHaveBeenCalledWith({ password: 'Scene-2027!', current_password: 'ancienmdp1' })
    expect(mocks.signInWithPassword).not.toHaveBeenCalled()
  })

  it('lève l’erreur d’Auth telle quelle', async () => {
    const error = new AuthApiError(SAME_SERVER_MESSAGE, 400, 'current_password_invalid')
    mocks.updateUser.mockResolvedValue({ data: { user: null }, error })
    await expect(changePassword('faux', 'Scene-2027!')).rejects.toBe(error)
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
