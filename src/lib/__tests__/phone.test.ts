// BAR-843 : téléphone du profil (spec BAR-838 § 3, écrans 11 et 12). Stockage E.164,
// affichage groupé avec des espaces insécables.
import { describe, expect, it } from 'vitest'
import {
  PHONE_ERROR_MESSAGE,
  PHONE_PLACEHOLDER,
  formatPhoneForDisplay,
  parsePhoneInput,
  phoneToInputValue,
} from '../phone'

const NBSP = '\u00a0'
const nbsp = (s: string) => s.replace(/ /g, NBSP)

describe('parsePhoneInput : saisie → E.164', () => {
  it.each([
    ['06 12 34 56 78', '+33612345678'],
    ['0612345678', '+33612345678'],
    ['06.12.34.56.78', '+33612345678'],
    ['06-12-34-56-78', '+33612345678'],
    [nbsp('06 12 34 56 78'), '+33612345678'],
    ['01 23 45 67 89', '+33123456789'],
    ['+33 6 12 34 56 78', '+33612345678'],
    ['+33612345678', '+33612345678'],
    ['+32 470 12 34 56', '+32470123456'],
    ['+41 79 123 45 67', '+41791234567'],
    ['+1 415 555 0100', '+14155550100'],
  ])('« %s » → %s', (raw, e164) => {
    expect(parsePhoneInput(raw)).toEqual({ ok: true, e164 })
  })

  it('« +33 0 6… » : le 0 recopié après l’indicatif est retiré', () => {
    expect(parsePhoneInput('+33 0 6 12 34 56 78')).toEqual({ ok: true, e164: '+33612345678' })
  })

  it('champ vide (ou seulement des espaces) : le numéro est retiré', () => {
    expect(parsePhoneInput('')).toEqual({ ok: true, e164: null })
    expect(parsePhoneInput('   ')).toEqual({ ok: true, e164: null })
  })

  it.each([
    ['06 12 34', 'trop court'],
    ['06 12 34 56 78 9', 'trop long'],
    ['00 12 34 56 78', 'zéro après le 0 national'],
    ['6 12 34 56 78', 'sans 0 ni indicatif'],
    ['+33 6 12', 'moins de 8 chiffres après le +'],
    ['+1234567890123456', 'plus de 15 chiffres après le +'],
    ['+0 123 456 789', 'indicatif commençant par 0'],
    ['06 12 AB 56 78', 'lettres'],
    ['(06) 12 34 56 78', 'parenthèses'],
  ])('« %s » refusé (%s)', (raw) => {
    expect(parsePhoneInput(raw)).toEqual({ ok: false })
  })

  it('tout numéro accepté respecte la contrainte E.164 de la base (BAR-842)', () => {
    for (const raw of ['06 12 34 56 78', '+32 470 12 34 56', '+33 0 6 12 34 56 78', '+1 415 555 0100']) {
      const result = parsePhoneInput(raw)
      expect(result.ok && result.e164).toMatch(/^\+[1-9][0-9]{6,14}$/)
    }
  })

  it('l’affichage groupé, recopié dans le champ, repart en E.164 sans espace (BAR-842)', () => {
    for (const e164 of ['+33612345678', '+32470123456', '+41791234567']) {
      for (const shown of [formatPhoneForDisplay(e164), phoneToInputValue(e164)]) {
        expect(shown).not.toBe(e164)
        expect(parsePhoneInput(shown)).toEqual({ ok: true, e164 })
      }
    }
  })
})

describe('formatPhoneForDisplay : E.164 → affichage', () => {
  it('+33 : format français groupé par 2, espaces insécables', () => {
    expect(formatPhoneForDisplay('+33612345678')).toBe(nbsp('06 12 34 56 78'))
  })

  it('Belgique et Suisse : format international', () => {
    expect(formatPhoneForDisplay('+32470123456')).toBe(nbsp('+32 470 12 34 56'))
    expect(formatPhoneForDisplay('+41791234567')).toBe(nbsp('+41 79 123 45 67'))
  })

  it('autres indicatifs, ou longueur inattendue : E.164 brut', () => {
    expect(formatPhoneForDisplay('+14155550100')).toBe('+14155550100')
    expect(formatPhoneForDisplay('+3361234567')).toBe('+3361234567')
    expect(formatPhoneForDisplay('+3224567890')).toBe('+3224567890')
  })

  it('sans numéro : chaîne vide', () => {
    expect(formatPhoneForDisplay(null)).toBe('')
    expect(formatPhoneForDisplay(undefined)).toBe('')
  })

  it('aller-retour : l’affichage se relit en le même numéro', () => {
    for (const e164 of ['+33612345678', '+32470123456', '+41791234567', '+14155550100']) {
      expect(parsePhoneInput(formatPhoneForDisplay(e164))).toEqual({ ok: true, e164 })
      expect(parsePhoneInput(phoneToInputValue(e164))).toEqual({ ok: true, e164 })
    }
  })

  it('valeur du champ : espaces ordinaires', () => {
    expect(phoneToInputValue('+33612345678')).toBe('06 12 34 56 78')
  })
})

describe('textes affichés', () => {
  it('exemple et message d’erreur ne se coupent pas en plein numéro (espaces insécables)', () => {
    expect(PHONE_PLACEHOLDER).toBe(nbsp('06 12 34 56 78'))
    expect(PHONE_ERROR_MESSAGE).toBe(
      `Numéro non reconnu. Exemple${NBSP}: ${nbsp('06 12 34 56 78')} ou ${nbsp('+33 6 12 34 56 78')}.`
    )
  })
})
