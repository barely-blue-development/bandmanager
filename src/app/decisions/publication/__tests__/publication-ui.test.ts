import { describe, expect, it } from 'vitest'

import { contentChangedMessage, noRevisionWarning, publicationOutcome, STATE_STYLES } from '../publication-ui'

describe('fichier Drive modifié (BAR-465)', () => {
  it('a son propre libellé, distinct de « À modifier »', () => {
    expect(STATE_STYLES.content_changed.label).toBe('Fichier modifié')
    expect(STATE_STYLES.content_changed.label).not.toBe(STATE_STYLES.to_revise.label)
  })

  it('produit un verdict, comme un veto ; les autres états ouverts n’en ont pas', () => {
    expect(publicationOutcome('content_changed')).toBe('content_changed')
    expect(publicationOutcome('blocked')).toBe('blocked')
    for (const state of ['in_review', 'changes_requested', 'deadline_passed', 'draft', 'withdrawn'] as const)
      expect(publicationOutcome(state)).toBeNull()
  })

  it('message : l’auteur renvoie la version, les autres savent que l’auteur doit le faire', () => {
    expect(contentChangedMessage(1, true)).toBe(
      'Le fichier Drive a changé depuis la validation : renvoie une nouvelle version au vote.'
    )
    expect(contentChangedMessage(1, false)).toBe(
      'Le fichier Drive a changé depuis la validation : l’auteur doit renvoyer une nouvelle version au vote.'
    )
    expect(contentChangedMessage(3, true)).toBe(
      '3 fichiers Drive ont changé depuis la validation : renvoie une nouvelle version au vote.'
    )
  })
})

describe('noRevisionWarning : révision Drive indisponible à l’envoi (BAR-465)', () => {
  it('un fichier', () => {
    expect(noRevisionWarning(['affiche.jpg'])).toBe(
      'Drive ne permet pas de suivre les modifications de « affiche.jpg » : s’il change pendant la validation, le groupe ne sera pas prévenu.'
    )
  })

  it('plusieurs fichiers, dont un sans nom', () => {
    expect(noRevisionWarning(['a.jpg', '', 'c.mp4'])).toBe(
      'Drive ne permet pas de suivre les modifications de « a.jpg », « sans nom » et « c.mp4 » : s’ils changent pendant la validation, le groupe ne sera pas prévenu.'
    )
  })
})
