import { describe, expect, it } from 'vitest'
import { MESSAGE_ACCES_REFUSE, messageErreurConnexion } from '../auth-errors'

describe('messageErreurConnexion (BAR-73)', () => {
  it('non-membre : message clair, jamais l’erreur technique', () => {
    for (const brut of ['Database error granting user', 'Database error saving new user']) {
      const msg = messageErreurConnexion(new Error(brut))
      expect(msg).toBe(MESSAGE_ACCES_REFUSE)
      expect(msg).toContain("Ce compte n'a pas accès à BandManager")
      expect(msg).not.toMatch(/database/i)
    }
  })

  it('traduit les erreurs GoTrue courantes', () => {
    expect(messageErreurConnexion(new Error('Invalid login credentials'))).toBe('E-mail ou mot de passe incorrect.')
    expect(messageErreurConnexion(new Error('Email not confirmed'))).toMatch(/non confirmée/)
    expect(messageErreurConnexion(new Error('User already registered'))).toMatch(/existe déjà/)
    expect(messageErreurConnexion(new Error('Password should be at least 6 characters.'))).toMatch(/6 caractères/)
  })

  it('cas inconnu : message générique (ou celui fourni), jamais le texte brut', () => {
    expect(messageErreurConnexion(new Error('unexpected_failure: xyz'))).toBe(
      'La connexion a échoué. Réessayez dans un instant.'
    )
    expect(messageErreurConnexion(null, 'Erreur de connexion Google.')).toBe('Erreur de connexion Google.')
  })
})
