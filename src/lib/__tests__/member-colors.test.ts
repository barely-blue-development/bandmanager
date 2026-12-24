// BAR-843 : nom des couleurs de membre (spec BAR-838 § 6), partagé par Profil et Utilisateurs.
import { describe, expect, it } from 'vitest'
import { CUSTOM_COLOR_NAME, MEMBER_COLOR_PRESETS, memberColorName, normalizeMemberColor } from '../member-colors'

describe('memberColorName', () => {
  it.each([
    ['#6366f1', 'Indigo'],
    ['#8b5cf6', 'Violet'],
    ['#ec4899', 'Rose'],
    ['#f43f5e', 'Framboise'],
    ['#ef4444', 'Rouge'],
    ['#f97316', 'Orange'],
    ['#eab308', 'Jaune'],
    ['#22c55e', 'Vert'],
    ['#14b8a6', 'Turquoise'],
    ['#06b6d4', 'Cyan'],
    ['#3b82f6', 'Bleu'],
    ['#64748b', 'Ardoise'],
  ])('%s → %s', (hex, name) => {
    expect(memberColorName(hex)).toBe(name)
  })

  it('ignore la casse et les espaces autour du hex', () => {
    expect(memberColorName(' #3B82F6 ')).toBe('Bleu')
  })

  it('une couleur hors préréglages s’affiche « Personnalisée »', () => {
    expect(memberColorName('#123456')).toBe(CUSTOM_COLOR_NAME)
    expect(CUSTOM_COLOR_NAME).toBe('Personnalisée')
  })

  it('sans couleur : null (la page affiche « Non attribuée »)', () => {
    expect(memberColorName(null)).toBeNull()
    expect(memberColorName(undefined)).toBeNull()
    expect(memberColorName('  ')).toBeNull()
  })

  it('12 préréglages, hex et noms uniques', () => {
    expect(MEMBER_COLOR_PRESETS).toHaveLength(12)
    expect(new Set(MEMBER_COLOR_PRESETS.map((p) => p.hex)).size).toBe(12)
    expect(new Set(MEMBER_COLOR_PRESETS.map((p) => p.name)).size).toBe(12)
  })
})

describe('normalizeMemberColor', () => {
  it('ramène le hex en minuscules, sans espaces, pour le comparer aux préréglages', () => {
    expect(normalizeMemberColor(' #6366F1 ')).toBe('#6366f1')
    expect(normalizeMemberColor('#3b82f6')).toBe('#3b82f6')
  })

  it('sans couleur : null', () => {
    expect(normalizeMemberColor(null)).toBeNull()
    expect(normalizeMemberColor(undefined)).toBeNull()
    expect(normalizeMemberColor('   ')).toBeNull()
  })

  it('tous les préréglages sont déjà sous leur forme normalisée', () => {
    for (const preset of MEMBER_COLOR_PRESETS) expect(normalizeMemberColor(preset.hex)).toBe(preset.hex)
  })
})
