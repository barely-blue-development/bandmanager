import { describe, it, expect } from 'vitest'
import { cn, nameInitials } from '../utils'

describe('cn utility', () => {
  it('merges class names correctly', () => {
    expect(cn('foo', 'bar')).toBe('foo bar')
  })

  it('handles conditional classes', () => {
    const showBar = false
    expect(cn('foo', showBar && 'bar', 'baz')).toBe('foo baz')
  })

  it('deduplicates tailwind classes', () => {
    expect(cn('p-4', 'p-2')).toBe('p-2')
  })

  it('handles undefined and null', () => {
    expect(cn('foo', undefined, null, 'bar')).toBe('foo bar')
  })
})

describe('nameInitials (BAR-406)', () => {
  it('ignore une mention entre parenthèses : « NR », pas « NR( »', () => {
    expect(nameInitials('Nina Robert (recette)')).toBe('NR')
    expect(nameInitials('Nina Robert [membre]')).toBe('NR')
  })

  it('premier et dernier mot, deux lettres au plus', () => {
    expect(nameInitials('Marie de La Tour')).toBe('MT')
    expect(nameInitials('Jean-Pierre Dupont')).toBe('JD')
    expect(nameInitials('  léa   martin  ')).toBe('LM')
  })

  it('un seul mot : une seule lettre ; accents conservés', () => {
    expect(nameInitials('Léa')).toBe('L')
    expect(nameInitials('élodie Ôzil')).toBe('ÉÔ')
    // Forme décomposée (e + accent combinant) : même résultat.
    expect(nameInitials('e\u0301lodie')).toBe('É')
  })

  it('ponctuation, chiffres et emoji ignorés', () => {
    expect(nameInitials('« Tom » !')).toBe('T')
    expect(nameInitials('🎸 Hugo 2')).toBe('H')
  })

  it('aucun mot lisible : valeur de repli', () => {
    expect(nameInitials(null)).toBe('?')
    expect(nameInitials(undefined, 'N')).toBe('N')
    expect(nameInitials('   ', 'N')).toBe('N')
    expect(nameInitials('(recette)', 'N')).toBe('N')
  })
})
