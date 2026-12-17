import { describe, expect, it } from 'vitest'
import {
  buildReminderPayload,
  venueLabel,
  isRemindableConcertStatus,
  parisCalendarDaysBetween,
  parisDateKey,
  reminderOffsetFor,
  selectMembersToRemind,
} from './preparationReminders'

// Passage quotidien de la tâche planifiée : 07:00 UTC.
const runAt = (isoDay: string) => new Date(`${isoDay}T07:00:00Z`)

describe('dates calendaires à l’heure de Paris', () => {
  it('donne la date de Paris, pas la date UTC', () => {
    // 18 juillet 22:30 UTC = 19 juillet 00:30 à Paris (été, UTC+2)
    expect(parisDateKey(new Date('2026-07-18T22:30:00Z'))).toBe('2026-07-19')
    // 31 décembre 23:30 UTC = 1er janvier 00:30 à Paris (hiver, UTC+1)
    expect(parisDateKey(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01')
    expect(parisDateKey(new Date('2026-12-31T22:59:00Z'))).toBe('2026-12-31')
  })

  it('compte J-1 pour un concert juste après minuit (heure de Paris)', () => {
    // En UTC on obtiendrait 0 jour (même date UTC) : c'était le bug avant BAR-335.
    expect(parisCalendarDaysBetween(runAt('2026-07-18'), new Date('2026-07-18T22:30:00Z'))).toBe(1)
  })

  it('compte J-1 pour un concert le soir du lendemain', () => {
    expect(parisCalendarDaysBetween(runAt('2026-07-17'), new Date('2026-07-18T19:00:00Z'))).toBe(1)
  })

  it('traverse les changements d’heure sans décalage', () => {
    // Passage à l'heure d'été le 28 mars 2027, à l'heure d'hiver le 31 octobre 2027.
    expect(parisCalendarDaysBetween(runAt('2027-03-22'), new Date('2027-03-29T18:00:00Z'))).toBe(7)
    expect(parisCalendarDaysBetween(runAt('2027-10-18'), new Date('2027-11-01T19:00:00Z'))).toBe(14)
    expect(parisCalendarDaysBetween(runAt('2027-10-30'), new Date('2027-10-31T19:00:00Z'))).toBe(1)
  })

  it('reste stable quelle que soit l’heure du passage dans la journée de Paris', () => {
    const concert = new Date('2027-02-14T19:30:00Z')
    expect(parisCalendarDaysBetween(new Date('2027-01-30T23:01:00Z'), concert)).toBe(14) // 31/01 00:01 Paris
    expect(parisCalendarDaysBetween(new Date('2027-01-31T22:59:00Z'), concert)).toBe(14) // 31/01 23:59 Paris
  })
})

describe('échéances J-14 / J-7 / J-1', () => {
  it('ne retient que 14, 7 et 1', () => {
    expect(reminderOffsetFor(14)).toBe(14)
    expect(reminderOffsetFor(7)).toBe(7)
    expect(reminderOffsetFor(1)).toBe(1)
    for (const d of [-1, 0, 2, 6, 8, 13, 15]) expect(reminderOffsetFor(d)).toBeNull()
  })

  it('exclut les concerts annulés ou refusés', () => {
    expect(isRemindableConcertStatus('cancelled')).toBe(false)
    expect(isRemindableConcertStatus('refused')).toBe(false)
    expect(isRemindableConcertStatus('accepted')).toBe(true)
    expect(isRemindableConcertStatus('negotiating')).toBe(true)
    expect(isRemindableConcertStatus(null)).toBe(true)
  })
})

describe('sélection des destinataires et anti-doublon', () => {
  const active = ['a@x.fr', 'b@x.fr', 'c@x.fr', 'd@x.fr']
  const subscribed = new Set(['a@x.fr', 'b@x.fr', 'c@x.fr', 'inactif@x.fr'])

  it('ne relance que les membres actifs et abonnés', () => {
    expect(selectMembersToRemind({ activeMemberEmails: active, subscribedEmails: subscribed, statuses: [], offsetDays: 7 }))
      .toEqual(['a@x.fr', 'b@x.fr', 'c@x.fr'])
  })

  it('ne renvoie pas un rappel déjà envoyé pour cette échéance (second passage du jour)', () => {
    const statuses = [{ member_email: 'a@x.fr', completed_at: null, reminder_sent_7_days_at: '2026-12-15T07:00:01Z' }]
    expect(selectMembersToRemind({ activeMemberEmails: active, subscribedEmails: subscribed, statuses, offsetDays: 7 }))
      .toEqual(['b@x.fr', 'c@x.fr'])
  })

  it('un rappel J-14 déjà envoyé n’empêche pas le J-7', () => {
    const statuses = [{ member_email: 'a@x.fr', completed_at: null, reminder_sent_14_days_at: '2026-12-08T07:00:01Z' }]
    expect(selectMembersToRemind({ activeMemberEmails: active, subscribedEmails: subscribed, statuses, offsetDays: 7 }))
      .toContain('a@x.fr')
  })

  it('ne relance pas un membre dont la checklist est terminée', () => {
    const statuses = [{ member_email: 'b@x.fr', completed_at: '2026-12-10T10:00:00Z' }]
    expect(selectMembersToRemind({ activeMemberEmails: active, subscribedEmails: subscribed, statuses, offsetDays: 1 }))
      .toEqual(['a@x.fr', 'c@x.fr'])
  })
})

describe('contenu de la notification', () => {
  it('pointe vers la checklist du concert, sans donnée personnelle', () => {
    const payload = buildReminderPayload({ concertId: 'c1', concertDate: new Date('2026-07-18T22:30:00Z'), offsetDays: 1 })
    expect(payload.data).toEqual({ concertId: 'c1', url: '/concerts/c1/preparation', concertDate: '2026-07-19', reminderOffsetDays: 1 })
    expect(payload.tag).toBe('concert-preparation-c1-1')
    expect(payload.title).toBe('J-1 · Concert demain')
    expect(payload.body).toBe('Le dimanche 19 juillet 2026. Pense à valider ta checklist de préparation avant le départ.')
    expect(JSON.stringify(payload)).not.toContain('@')
  })

  it('nomme la salle et la ville, avec les accents', () => {
    const payload = buildReminderPayload({
      concertId: 'c2',
      concertDate: new Date('2027-01-15T19:30:00Z'),
      offsetDays: 7,
      venue: { name: 'Le Café de la Danse', city: 'Paris' },
    })
    expect(payload.title).toBe('J-7 · Concert dans 1 semaine : Le Café de la Danse, Paris')
    expect(payload.body).toBe('Le vendredi 15 janvier 2027. Pense à remplir ta checklist de préparation.')
    expect(`${payload.title} ${payload.body}`).not.toMatch(/c2|[0-9a-f]{8}-[0-9a-f]{4}/)
  })

  it('affiche la date de Paris, pas la date UTC, y compris aux changements d\'heure', () => {
    // 23:30 UTC le 27/03/2027 = 00:30 le dimanche 28/03 à Paris (passage à l'heure d'été cette nuit-là).
    expect(buildReminderPayload({ concertId: 'c', concertDate: new Date('2027-03-27T23:30:00Z'), offsetDays: 14 }).body)
      .toMatch(/^Le dimanche 28 mars 2027\./)
    // 22:30 UTC le 30/10/2027 = 00:30 le dimanche 31/10 à Paris (heure d'été encore en vigueur).
    expect(buildReminderPayload({ concertId: 'c', concertDate: new Date('2027-10-30T22:30:00Z'), offsetDays: 7 }).body)
      .toMatch(/^Le dimanche 31 octobre 2027\./)
  })

  it('ignore une salle sans nom et ne répète pas la ville', () => {
    expect(venueLabel(null)).toBeNull()
    expect(venueLabel({ name: '  ', city: 'Lyon' })).toBeNull()
    expect(venueLabel({ name: 'Le Transbordeur Lyon', city: 'Lyon' })).toBe('Le Transbordeur Lyon')
    expect(venueLabel({ name: 'x'.repeat(120) })?.length).toBe(80)
  })
})
