// BAR-1172 (G17) : rappels de préparation J-14 / J-7 / J-1, pour UN groupe.
//
// La logique de concert-preparation-reminders (BAR-335) est reprise ici telle
// quelle, mais chaque requête passe par le client borné au groupe traité
// (bandScope.ts) : concerts, membres actifs, statuts et abonnements push du
// groupe seulement. La fonction edge appelle runPreparationRemindersForBand
// pour chaque groupe, un par un (scheduler.ts).
// Slack (correction G) : réservé à Barely Blue en v1. Le webhook n'est appelé
// que pour le groupe SLACK_BAND_SLUG, jamais pour un autre.
//
// Module sans dépendance Deno (envoi push et Slack injectés) : testé par vitest
// (preparationRemindersJob.test.ts) avec deux groupes.
import type { BandScopedClient } from './bandScope.ts'
import {
  buildReminderPayload,
  isRemindableConcertStatus,
  parisCalendarDaysBetween,
  parisDateKey,
  REMINDER_COLUMNS,
  reminderLabel,
  reminderOffsetFor,
  selectMembersToRemind,
  type MemberReminderStatus,
  type ReminderOffsetDays,
} from './preparationReminders.ts'

/** Seul groupe dont les rappels vont dans le Slack (webhook unique, G17). */
export const SLACK_BAND_SLUG = 'barely-blue'

export function isSlackBand(slug: string): boolean {
  return slug === SLACK_BAND_SLUG
}

export type ReminderSubscription = {
  id: string
  app_user_email: string
  endpoint: string
  expiration_time: string | null
  p256dh: string
  auth: string
}

/** Résultat d'un envoi Web Push : `gone` = abonnement expiré ou révoqué (404 / 410). */
export type PushOutcome = { ok: true } | { ok: false; gone: boolean; reason: string }

export type ReminderJobDeps = {
  now: Date
  sendPush: (subscription: ReminderSubscription, payload: Record<string, unknown>) => Promise<PushOutcome>
  postSlack: (text: string) => Promise<void>
  logError?: (message: string, context: Record<string, unknown>) => void
}

export type BandReminderSummary = { concerts: number; notifiedMembers: number; devices: number }

export const SUBSCRIPTION_COLUMNS = 'id,app_user_email,endpoint,expiration_time,p256dh,auth'

/**
 * Réserve le rappel (concert, membre, échéance) AVANT l'envoi : la mise à jour
 * conditionnelle « colonne encore vide » est atomique côté Postgres, donc deux
 * exécutions simultanées ou successives ne peuvent pas envoyer deux fois.
 */
async function claimReminder(
  db: BandScopedClient,
  concertId: string,
  memberEmail: string,
  offsetDays: ReminderOffsetDays
): Promise<boolean> {
  const column = REMINDER_COLUMNS[offsetDays]
  const { error: insertError } = await db
    .from('concert_preparation_member_statuses')
    .upsert(
      { concert_id: concertId, member_email: memberEmail },
      { onConflict: 'concert_id,member_email,band_id', ignoreDuplicates: true }
    )
  if (insertError) throw insertError

  const { data, error } = await db
    .from('concert_preparation_member_statuses')
    .update({ [column]: new Date().toISOString() })
    .eq('concert_id', concertId)
    .eq('member_email', memberEmail)
    .is(column, null)
    .is('completed_at', null)
    .select('id')
  if (error) throw error
  return ((data as unknown[] | null) ?? []).length === 1
}

/** Aucun appareil n'a reçu le rappel : on libère la réservation pour le prochain passage. */
async function releaseReminder(
  db: BandScopedClient,
  concertId: string,
  memberEmail: string,
  offsetDays: ReminderOffsetDays,
  logError: NonNullable<ReminderJobDeps['logError']>
) {
  const { error } = await db
    .from('concert_preparation_member_statuses')
    .update({ [REMINDER_COLUMNS[offsetDays]]: null })
    .eq('concert_id', concertId)
    .eq('member_email', memberEmail)
  // Sans libération, ce rappel ne sera pas retenté. Pas d'e-mail dans les journaux.
  if (error) logError('releaseReminder failed', { concertId, offsetDays, code: error.code, message: error.message })
}

async function sendToSubscription(
  db: BandScopedClient,
  deps: ReminderJobDeps,
  subscription: ReminderSubscription,
  payload: Record<string, unknown>
): Promise<boolean> {
  const outcome = await deps.sendPush(subscription, payload)
  if (outcome.ok) {
    await db
      .from('push_subscriptions')
      .update({ last_success_at: new Date().toISOString(), last_failure_at: null, last_failure_reason: null })
      .eq('id', subscription.id)
    return true
  }
  if (outcome.gone) {
    // Abonnement expiré ou révoqué par le navigateur.
    await db.from('push_subscriptions').delete().eq('id', subscription.id)
  } else {
    await db
      .from('push_subscriptions')
      .update({ last_failure_at: new Date().toISOString(), last_failure_reason: outcome.reason.slice(0, 500) })
      .eq('id', subscription.id)
  }
  return false
}

/** Rappels du jour pour un groupe. Lève une erreur base (le groupe suivant est traité quand même). */
export async function runPreparationRemindersForBand(
  band: { slug: string; db: BandScopedClient },
  deps: ReminderJobDeps
): Promise<BandReminderSummary> {
  const { db } = band
  const now = deps.now
  const logError = deps.logError ?? ((message, context) => console.error(message, context))
  // Fenêtre large (UTC) : le filtrage fin se fait en jours calendaires de Paris.
  const windowStart = new Date(now.getTime() - 2 * 86_400_000)
  const windowEnd = new Date(now.getTime() + 16 * 86_400_000)

  const { data: concerts, error } = await db
    .from('concerts')
    .select('id,date_start,status,venues(name,city)')
    .gte('date_start', windowStart.toISOString())
    .lte('date_start', windowEnd.toISOString())
  if (error) throw error

  const summary: BandReminderSummary = { concerts: 0, notifiedMembers: 0, devices: 0 }

  for (const concert of (concerts ?? []) as {
    id: string
    date_start: string
    status: string | null
    venues: { name?: string | null; city?: string | null } | { name?: string | null; city?: string | null }[] | null
  }[]) {
    if (!isRemindableConcertStatus(concert.status)) continue

    const concertDate = new Date(concert.date_start)
    const daysToConcert = parisCalendarDaysBetween(now, concertDate)
    if (daysToConcert < 0 || daysToConcert > 14) continue
    summary.concerts += 1

    const { data: preparation } = await db
      .from('concert_preparation')
      .select('status')
      .eq('concert_id', concert.id)
      .maybeSingle()

    if (!preparation) {
      await db
        .from('concert_preparation')
        .upsert(
          { concert_id: concert.id, status: 'not_started' },
          { onConflict: 'concert_id,band_id', ignoreDuplicates: true }
        )
    }

    const offsetDays = reminderOffsetFor(daysToConcert)
    if (offsetDays) {
      const [membersRes, statusesRes, subscriptionsRes] = await Promise.all([
        db.from('app_users').select('email').eq('is_active', true),
        db
          .from('concert_preparation_member_statuses')
          .select('member_email,completed_at,reminder_sent_14_days_at,reminder_sent_7_days_at,reminder_sent_1_day_at')
          .eq('concert_id', concert.id),
        db.from('push_subscriptions').select(SUBSCRIPTION_COLUMNS),
      ])
      const loadError = membersRes.error ?? statusesRes.error ?? subscriptionsRes.error
      if (loadError) throw loadError

      const subscriptionsByEmail = new Map<string, ReminderSubscription[]>()
      for (const subscription of (subscriptionsRes.data ?? []) as ReminderSubscription[]) {
        const list = subscriptionsByEmail.get(subscription.app_user_email) ?? []
        list.push(subscription)
        subscriptionsByEmail.set(subscription.app_user_email, list)
      }

      const targets = selectMembersToRemind({
        activeMemberEmails: ((membersRes.data ?? []) as { email: string }[]).map((m) => m.email),
        subscribedEmails: new Set(subscriptionsByEmail.keys()),
        statuses: (statusesRes.data ?? []) as MemberReminderStatus[],
        offsetDays,
      })

      const payload = buildReminderPayload({
        concertId: concert.id,
        concertDate,
        offsetDays,
        // Relation plusieurs-à-un : objet (ou tableau selon l'inférence du client).
        venue: Array.isArray(concert.venues) ? concert.venues[0] : concert.venues,
      })
      let deliveredMembers = 0
      for (const email of targets) {
        if (!(await claimReminder(db, concert.id, email, offsetDays))) continue

        let delivered = 0
        for (const subscription of subscriptionsByEmail.get(email) ?? []) {
          if (await sendToSubscription(db, deps, subscription, payload)) delivered += 1
        }

        if (delivered > 0) {
          deliveredMembers += 1
          summary.devices += delivered
        } else {
          await releaseReminder(db, concert.id, email, offsetDays, logError)
        }
      }

      summary.notifiedMembers += deliveredMembers
      // G17 : webhook Slack unique, réservé à Barely Blue en v1.
      if (deliveredMembers > 0 && isSlackBand(band.slug)) {
        await deps.postSlack(
          `🎸 Rappel checklist ${reminderLabel(offsetDays)}: ${deliveredMembers} membre(s) notifié(s) pour le concert du ${parisDateKey(concertDate)}.`
        )
      }
    }

    if (daysToConcert <= 1 && (preparation as { status?: string } | null)?.status !== 'completed') {
      await db
        .from('concert_preparation')
        .upsert({ concert_id: concert.id, status: 'overdue' }, { onConflict: 'concert_id,band_id' })
    }
  }

  return summary
}
