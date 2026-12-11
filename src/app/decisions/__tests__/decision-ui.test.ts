import { describe, expect, it } from 'vitest'

import { isDeadlinePassed, isDeadlineSoon } from '@/app/decisions/decision-ui'

const MIN = 60 * 1000
const HOUR = 60 * MIN

/** `now` décalé de `ms` par rapport à l'échéance (négatif = avant l'échéance). */
function at(deadline: string, ms: number): Date {
  return new Date(new Date(deadline).getTime() + ms)
}

describe('isDeadlineSoon (BAR-112)', () => {
  const deadline = '2026-12-10T18:00:00+01:00' // 18 h, heure de Paris (hiver)

  it('affiche le bandeau juste avant l’échéance', () => {
    expect(isDeadlineSoon(deadline, at(deadline, -1))).toBe(true)
    expect(isDeadlineSoon(deadline, at(deadline, -30 * MIN))).toBe(true)
  })

  it('masque le bandeau pile à l’échéance', () => {
    expect(isDeadlineSoon(deadline, at(deadline, 0))).toBe(false)
  })

  it('masque le bandeau juste après l’échéance (plus de troncature à 0 h)', () => {
    expect(isDeadlineSoon(deadline, at(deadline, 1))).toBe(false)
    expect(isDeadlineSoon(deadline, at(deadline, 30 * MIN))).toBe(false)
    expect(isDeadlineSoon(deadline, at(deadline, 59 * MIN))).toBe(false)
  })

  it('borne haute : moins de 48 h oui, 48 h pile non', () => {
    expect(isDeadlineSoon(deadline, at(deadline, -48 * HOUR + 1))).toBe(true)
    expect(isDeadlineSoon(deadline, at(deadline, -48 * HOUR))).toBe(false)
    expect(isDeadlineSoon(deadline, at(deadline, -72 * HOUR))).toBe(false)
  })

  it('échéance à minuit de Paris (= 23 h UTC la veille)', () => {
    const midnight = '2026-12-11T00:00:00+01:00'
    expect(isDeadlineSoon(midnight, new Date('2026-12-10T22:59:59.999Z'))).toBe(true)
    expect(isDeadlineSoon(midnight, new Date('2026-12-10T23:00:00Z'))).toBe(false)
    expect(isDeadlineSoon(midnight, new Date('2026-12-10T23:30:00Z'))).toBe(false)
    // Même instant écrit en UTC (format renvoyé par Postgres) : même résultat.
    expect(isDeadlineSoon('2026-12-10T23:00:00+00:00', new Date('2026-12-10T22:30:00Z'))).toBe(true)
    expect(isDeadlineSoon('2026-12-10T23:00:00+00:00', new Date('2026-12-10T23:30:00Z'))).toBe(false)
  })

  it('passage à l’heure d’été (29 mars 2026, 2 h → 3 h)', () => {
    const deadline = '2026-03-29T03:00:00+02:00' // = 01:00 UTC, juste après le saut
    expect(isDeadlineSoon(deadline, new Date('2026-03-29T00:59:59Z'))).toBe(true) // 01:59:59 heure d'hiver
    expect(isDeadlineSoon(deadline, new Date('2026-03-29T01:00:00Z'))).toBe(false)
    expect(isDeadlineSoon(deadline, new Date('2026-03-29T01:30:00Z'))).toBe(false)
    // 48 h réelles avant l'échéance, de part et d'autre du saut d'heure.
    expect(isDeadlineSoon(deadline, new Date('2026-03-27T01:00:00Z'))).toBe(false)
    expect(isDeadlineSoon(deadline, new Date('2026-03-27T01:00:00.001Z'))).toBe(true)
  })

  it('passage à l’heure d’hiver (25 octobre 2026, 3 h → 2 h)', () => {
    const deadline = '2026-10-25T02:30:00+01:00' // second 02:30 (heure d'hiver) = 01:30 UTC
    // Le premier 02:30 (heure d'été) arrive une heure plus tôt : échéance pas encore atteinte.
    expect(isDeadlineSoon(deadline, new Date('2026-10-25T02:30:00+02:00'))).toBe(true)
    expect(isDeadlineSoon(deadline, new Date('2026-10-25T01:30:00Z'))).toBe(false)
    expect(isDeadlineSoon(deadline, new Date('2026-10-25T01:31:00Z'))).toBe(false)
  })

  it('sans échéance ou date invalide : pas de bandeau', () => {
    expect(isDeadlineSoon(null)).toBe(false)
    expect(isDeadlineSoon('pas-une-date')).toBe(false)
  })
})

describe('isDeadlinePassed (BAR-136)', () => {
  const deadline = '2026-12-10T18:00:00+01:00'

  it('faux sans échéance, avant ou pile à l’échéance (la base compare `now() > deadline`)', () => {
    expect(isDeadlinePassed(null)).toBe(false)
    expect(isDeadlinePassed(deadline, at(deadline, -1))).toBe(false)
    expect(isDeadlinePassed(deadline, at(deadline, 0))).toBe(false)
  })

  it('vrai dès que l’échéance est dépassée', () => {
    expect(isDeadlinePassed(deadline, at(deadline, 1))).toBe(true)
  })

  it('date invalide : jamais passée', () => {
    expect(isDeadlinePassed('pas-une-date', new Date())).toBe(false)
  })
})
