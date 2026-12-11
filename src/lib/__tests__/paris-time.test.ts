import { describe, expect, it } from 'vitest'

import { formatDeadline, formatShortDate } from '@/app/decisions/decision-ui'
import { isoToParisInput, parisInputToIso, parisOffsetMinutes } from '@/lib/paris-time'

// BAR-35 : saisie (datetime-local, heure de Paris) ↔ stockage (instant UTC) ↔ affichage.
// Ces attentes ne dépendent pas du fuseau de la machine de test (vérifié avec
// TZ=UTC, TZ=Europe/Paris et TZ=America/New_York).

describe('parisOffsetMinutes', () => {
  it('vaut +60 l’hiver et +120 l’été', () => {
    expect(parisOffsetMinutes(new Date('2026-12-10T17:00:00Z'))).toBe(60)
    expect(parisOffsetMinutes(new Date('2026-07-10T16:00:00Z'))).toBe(120)
  })
})

describe('parisInputToIso (saisie → stockage)', () => {
  it('18:00 en hiver → 17:00 UTC', () => {
    expect(parisInputToIso('2026-12-10T18:00')).toBe('2026-12-10T17:00:00.000Z')
  })

  it('18:00 en été → 16:00 UTC', () => {
    expect(parisInputToIso('2027-07-10T18:00')).toBe('2027-07-10T16:00:00.000Z')
  })

  it('accepte les secondes', () => {
    expect(parisInputToIso('2026-12-10T18:00:30')).toBe('2026-12-10T17:00:30.000Z')
  })

  it('veille et lendemain du passage à l’heure d’été (29 mars 2026)', () => {
    expect(parisInputToIso('2026-03-28T18:00')).toBe('2026-03-28T17:00:00.000Z')
    expect(parisInputToIso('2026-03-29T18:00')).toBe('2026-03-29T16:00:00.000Z')
    expect(parisInputToIso('2026-03-29T01:59')).toBe('2026-03-29T00:59:00.000Z')
    expect(parisInputToIso('2026-03-29T03:00')).toBe('2026-03-29T01:00:00.000Z')
  })

  it('heure inexistante (02:30 le 29 mars) → décalée à 03:30', () => {
    expect(parisInputToIso('2026-03-29T02:30')).toBe('2026-03-29T01:30:00.000Z')
  })

  it('veille et lendemain du passage à l’heure d’hiver (25 octobre 2026)', () => {
    expect(parisInputToIso('2026-10-24T18:00')).toBe('2026-10-24T16:00:00.000Z')
    expect(parisInputToIso('2026-10-25T18:00')).toBe('2026-10-25T17:00:00.000Z')
  })

  it('heure doublée (02:30 le 25 octobre) → seconde occurrence, heure d’hiver', () => {
    expect(parisInputToIso('2026-10-25T02:30')).toBe('2026-10-25T01:30:00.000Z')
  })

  it('champ vide → null ; valeur illisible → erreur', () => {
    expect(parisInputToIso('')).toBeNull()
    expect(parisInputToIso(null)).toBeNull()
    expect(() => parisInputToIso('10/12/2026 18:00')).toThrow(/invalide/)
  })
})

describe('isoToParisInput (stockage → pré-remplissage)', () => {
  it('rend l’heure de Paris, hiver comme été', () => {
    expect(isoToParisInput('2026-12-10T17:00:00+00:00')).toBe('2026-12-10T18:00')
    expect(isoToParisInput('2027-07-10T16:00:00+00:00')).toBe('2027-07-10T18:00')
  })

  it('minuit à Paris reste le bon jour', () => {
    expect(isoToParisInput('2026-12-10T23:30:00Z')).toBe('2026-12-11T00:30')
  })

  it('vide ou illisible → chaîne vide', () => {
    expect(isoToParisInput(null)).toBe('')
    expect(isoToParisInput('n’importe quoi')).toBe('')
  })
})

describe('aller-retour saisie → stockage → affichage', () => {
  const cas = [
    ['2026-12-10T18:00', '10 déc. 2026 à 18h00'],
    ['2027-07-10T18:00', '10 juil. 2027 à 18h00'],
    ['2026-03-28T18:00', '28 mars 2026 à 18h00'],
    ['2026-03-29T18:00', '29 mars 2026 à 18h00'],
    ['2026-10-24T18:00', '24 oct. 2026 à 18h00'],
    ['2026-10-25T18:00', '25 oct. 2026 à 18h00'],
    ['2026-12-31T23:45', '31 déc. 2026 à 23h45'],
  ] as const

  it.each(cas)('%s s’affiche « %s » et se pré-remplit à l’identique', (saisie, affiche) => {
    // Postgres renvoie un timestamptz en « +00:00 » : on reproduit ce format.
    const stocke = parisInputToIso(saisie)!.replace('.000Z', '+00:00')
    expect(formatDeadline(stocke)).toBe(affiche)
    expect(isoToParisInput(stocke)).toBe(saisie)
  })

  it('formats de la carte et du détail de version', () => {
    const stocke = parisInputToIso('2026-12-10T18:00')!
    expect(formatDeadline(stocke, 'dayMonthTime')).toBe('10 déc. à 18h00')
    expect(formatDeadline(stocke, 'longDateTime')).toBe('10 décembre 2026 à 18h00')
    expect(formatShortDate(parisInputToIso('2026-12-10T23:30')!)).toBe('10 déc. 2026')
  })

  it('heure de Paris même si le fuseau du navigateur change d’heure ce jour-là', () => {
    // 14 mars 2027 : passage à l'heure d'été à New York (02:00 → 03:00 locale).
    // 01:30Z = 02h30 à Paris, heure qui n'existe pas à New York ce jour-là :
    // l'ancien affichage (date reconstruite dans le fuseau du navigateur) donnait 03h30.
    expect(formatDeadline('2027-03-14T01:30:00+00:00')).toBe('14 mars 2027 à 02h30')
    expect(formatShortDate('2026-12-31T23:30:00Z')).toBe('1 janv. 2027')
  })
})
