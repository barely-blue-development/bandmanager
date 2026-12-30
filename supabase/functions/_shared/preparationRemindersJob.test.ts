// @vitest-environment node
// BAR-1172 (G17) : rappels de préparation traités groupe par groupe. Deux
// groupes sur la même base simulée : un rappel ne part qu'aux membres actifs
// du groupe du concert, et le Slack n'est appelé que pour Barely Blue.
import { describe, expect, it, vi } from 'vitest'

import { forBand, type RawServiceClient } from './bandScope'
import {
  SLACK_BAND_SLUG,
  isSlackBand,
  runPreparationRemindersForBand,
  type PushOutcome,
  type ReminderSubscription,
} from './preparationRemindersJob'
import type { FakeDb } from './test-support/fakeSupabase'
import {
  BAND_A,
  BAND_B,
  CONCERT_A,
  CONCERT_B,
  ENDPOINT_A,
  ENDPOINT_B,
  INACTIF_A,
  MEMBRE_A,
  MEMBRE_B,
  deuxGroupesDb,
  rowsOf,
} from './test-support/deuxGroupes'

// Concerts des deux groupes le 31/12 à 21 h (Paris) : le 17/12 est leur J-14.
const NOW = new Date('2026-12-17T08:00:00Z')

function bands(db: FakeDb) {
  const raw = db.client() as unknown as RawServiceClient
  return {
    a: { slug: 'barely-blue', db: forBand(raw, BAND_A) },
    b: { slug: 'demo', db: forBand(raw, BAND_B) },
  }
}

function deps(outcome: (s: ReminderSubscription) => PushOutcome = () => ({ ok: true })) {
  const pushed: { endpoint: string; email: string; payload: Record<string, unknown> }[] = []
  const slack: string[] = []
  return {
    pushed,
    slack,
    deps: {
      now: NOW,
      sendPush: vi.fn(async (s: ReminderSubscription, payload: Record<string, unknown>) => {
        pushed.push({ endpoint: s.endpoint, email: s.app_user_email, payload })
        return outcome(s)
      }),
      postSlack: vi.fn(async (text: string) => {
        slack.push(text)
      }),
      logError: vi.fn(),
    },
  }
}

describe('Slack réservé à Barely Blue (G17)', () => {
  it('isSlackBand', () => {
    expect(SLACK_BAND_SLUG).toBe('barely-blue')
    expect(isSlackBand('barely-blue')).toBe(true)
    expect(isSlackBand('demo')).toBe(false)
    expect(isSlackBand('Barely-Blue')).toBe(false)
  })
})

describe('runPreparationRemindersForBand : deux groupes', () => {
  it('groupe A : seuls ses membres sont notifiés, rien n’est lu ni écrit chez B', async () => {
    const db = deuxGroupesDb()
    const beforeB = JSON.stringify(
      ['concert_preparation', 'concert_preparation_member_statuses', 'push_subscriptions'].map((t) => rowsOf(db, t, BAND_B))
    )
    const { pushed, slack, deps: d } = deps()
    const summary = await runPreparationRemindersForBand(bands(db).a, d)

    expect(summary).toEqual({ concerts: 1, notifiedMembers: 1, devices: 1 })
    expect(pushed.map((p) => [p.email, p.endpoint])).toEqual([[MEMBRE_A, ENDPOINT_A]])
    expect(pushed[0].payload).toMatchObject({ data: expect.objectContaining({ concertId: CONCERT_A }) })
    expect(slack).toHaveLength(1)

    // Écritures : toutes dans le groupe A.
    expect(rowsOf(db, 'concert_preparation', BAND_A)).toEqual([expect.objectContaining({ concert_id: CONCERT_A })])
    expect(rowsOf(db, 'concert_preparation_member_statuses', BAND_A)).toEqual([
      expect.objectContaining({ concert_id: CONCERT_A, member_email: MEMBRE_A }),
    ])
    expect(
      JSON.stringify(
        ['concert_preparation', 'concert_preparation_member_statuses', 'push_subscriptions'].map((t) => rowsOf(db, t, BAND_B))
      )
    ).toBe(beforeB)
    // Chaque requête du traitement porte le filtre (ou la valeur) du groupe A.
    for (const q of db.log) {
      const band = q.filters.find((f) => f.col === 'band_id')?.value ?? (q.payload as { band_id?: string } | null)?.band_id
      expect(band).toBe(BAND_A)
    }
  })

  it('groupe B : seuls ses membres, et jamais le Slack (webhook de Barely Blue)', async () => {
    const db = deuxGroupesDb()
    const { pushed, slack, deps: d } = deps()
    const summary = await runPreparationRemindersForBand(bands(db).b, d)
    expect(summary).toEqual({ concerts: 1, notifiedMembers: 1, devices: 1 })
    expect(pushed.map((p) => [p.email, p.endpoint])).toEqual([[MEMBRE_B, ENDPOINT_B]])
    expect(pushed[0].payload).toMatchObject({ data: expect.objectContaining({ concertId: CONCERT_B }) })
    expect(slack).toEqual([])
    expect(d.postSlack).not.toHaveBeenCalled()
    expect(rowsOf(db, 'concert_preparation_member_statuses', BAND_A)).toEqual([])
  })

  it('un groupe à la suite de l’autre : chacun ses rappels, une seule fois', async () => {
    const db = deuxGroupesDb()
    const { pushed, deps: d } = deps()
    const { a, b } = bands(db)
    await runPreparationRemindersForBand(a, d)
    await runPreparationRemindersForBand(b, d)
    // Deuxième passage le même jour : rien de plus (réservation atomique).
    await runPreparationRemindersForBand(a, d)
    await runPreparationRemindersForBand(b, d)
    expect(pushed.map((p) => p.email).sort()).toEqual([MEMBRE_A, MEMBRE_B].sort())
  })

  it('membre inactif abonné : jamais notifié', async () => {
    const db = deuxGroupesDb()
    db.rows('push_subscriptions').push({
      id: 'sub-inactif-a',
      app_user_email: INACTIF_A,
      endpoint: 'https://fcm.googleapis.com/fcm/send/ancien-a',
      expiration_time: null,
      p256dh: 'x',
      auth: 'y',
      band_id: BAND_A,
    })
    const { pushed, deps: d } = deps()
    await runPreparationRemindersForBand(bands(db).a, d)
    expect(pushed.map((p) => p.email)).toEqual([MEMBRE_A])
  })

  it('abonnement expiré : supprimé dans le groupe traité seulement ; rappel libéré', async () => {
    const db = deuxGroupesDb()
    const { deps: d } = deps(() => ({ ok: false, gone: true, reason: '410' }))
    await runPreparationRemindersForBand(bands(db).a, d)
    expect(rowsOf(db, 'push_subscriptions', BAND_A)).toEqual([])
    expect(rowsOf(db, 'push_subscriptions', BAND_B)).toHaveLength(1)
    expect(rowsOf(db, 'concert_preparation_member_statuses', BAND_A)).toEqual([
      expect.objectContaining({ member_email: MEMBRE_A, reminder_sent_14_days_at: null }),
    ])
  })

  it('panne base dans un groupe : erreur levée (la fonction passe au groupe suivant), rien envoyé', async () => {
    const db = deuxGroupesDb()
    db.failOn = (table) => (table === 'concerts' ? { code: '57014', message: 'timeout' } : null)
    const { pushed, deps: d } = deps()
    await expect(runPreparationRemindersForBand(bands(db).a, d)).rejects.toMatchObject({ code: '57014' })
    expect(pushed).toEqual([])
  })
})
