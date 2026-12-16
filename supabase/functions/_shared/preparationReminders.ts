// BAR-335 : logique pure des rappels de préparation J-14 / J-7 / J-1
// (sans dépendance Deno), testée par vitest (preparationReminders.test.ts).
//
// Les échéances se comptent en jours calendaires à l'heure de Paris : un
// concert le 19 juillet à 00:30 (heure de Paris, soit le 18 à 22:30 UTC) est
// « demain » le 18 juillet, quel que soit le décalage UTC du jour.

export const REMINDER_TIME_ZONE = 'Europe/Paris'
export const REMINDER_OFFSETS_DAYS = [14, 7, 1] as const
export type ReminderOffsetDays = (typeof REMINDER_OFFSETS_DAYS)[number]

/** Statuts de concert qui ne déclenchent aucun rappel. */
export const NON_REMINDABLE_CONCERT_STATUSES = ['cancelled', 'refused'] as const

export const REMINDER_COLUMNS = {
  14: 'reminder_sent_14_days_at',
  7: 'reminder_sent_7_days_at',
  1: 'reminder_sent_1_day_at',
} as const satisfies Record<ReminderOffsetDays, string>

export type ReminderColumn = (typeof REMINDER_COLUMNS)[ReminderOffsetDays]

const parisDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: REMINDER_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

/** Date calendaire (AAAA-MM-JJ) de l'instant donné, à l'heure de Paris. */
export function parisDateKey(date: Date): string {
  const parts = parisDateFormatter.formatToParts(date)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

function dateKeyToUtcMs(key: string): number {
  const [y, m, d] = key.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

/** Nombre de jours calendaires (heure de Paris) entre `now` et `target`. */
export function parisCalendarDaysBetween(now: Date, target: Date): number {
  return Math.round((dateKeyToUtcMs(parisDateKey(target)) - dateKeyToUtcMs(parisDateKey(now))) / 86_400_000)
}

export function reminderOffsetFor(daysToConcert: number): ReminderOffsetDays | null {
  return (REMINDER_OFFSETS_DAYS as readonly number[]).includes(daysToConcert)
    ? (daysToConcert as ReminderOffsetDays)
    : null
}

export function isRemindableConcertStatus(status: string | null | undefined): boolean {
  return !(NON_REMINDABLE_CONCERT_STATUSES as readonly string[]).includes(status ?? '')
}

export type MemberReminderStatus = {
  member_email: string
  completed_at: string | null
} & Partial<Record<ReminderColumn, string | null>>

/**
 * Membres à relancer pour cette échéance : actifs, abonnés au push, checklist
 * non terminée et rappel de cette échéance pas encore envoyé.
 */
export function selectMembersToRemind(params: {
  activeMemberEmails: readonly string[]
  subscribedEmails: ReadonlySet<string>
  statuses: readonly MemberReminderStatus[]
  offsetDays: ReminderOffsetDays
}): string[] {
  const column = REMINDER_COLUMNS[params.offsetDays]
  const byEmail = new Map(params.statuses.map((s) => [s.member_email, s]))
  return params.activeMemberEmails.filter((email) => {
    if (!params.subscribedEmails.has(email)) return false
    const status = byEmail.get(email)
    return !status?.completed_at && !status?.[column]
  })
}

export function reminderLabel(offsetDays: ReminderOffsetDays): string {
  return offsetDays === 14 ? 'J-14' : offsetDays === 7 ? 'J-7' : 'J-1'
}

const parisLongDateFormatter = new Intl.DateTimeFormat('fr-FR', {
  timeZone: REMINDER_TIME_ZONE,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
})

/** Date lisible en français, à l'heure de Paris (ex. « samedi 19 juillet 2026 »). */
export function parisLongDateLabel(date: Date): string {
  return parisLongDateFormatter.format(date)
}

/** « Salle, Ville » (tronqué) ou null si le concert n'a pas de salle. */
export function venueLabel(venue: { name?: string | null; city?: string | null } | null | undefined): string | null {
  const name = venue?.name?.trim()
  if (!name) return null
  const city = venue?.city?.trim()
  const label = city && !name.toLowerCase().includes(city.toLowerCase()) ? `${name}, ${city}` : name
  return label.length > 80 ? `${label.slice(0, 79)}…` : label
}

export function buildReminderPayload(params: {
  concertId: string
  concertDate: Date
  offsetDays: ReminderOffsetDays
  venue?: { name?: string | null; city?: string | null } | null
}) {
  const { concertId, concertDate, offsetDays } = params
  const whenLabel = offsetDays === 14 ? 'dans 2 semaines' : offsetDays === 7 ? 'dans 1 semaine' : 'demain'
  const where = venueLabel(params.venue)
  const title = `${reminderLabel(offsetDays)} · Concert ${whenLabel}${where ? ` : ${where}` : ''}`
  const action =
    offsetDays === 1
      ? 'Pense à valider ta checklist de préparation avant le départ.'
      : 'Pense à remplir ta checklist de préparation.'

  return {
    title,
    body: `Le ${parisLongDateLabel(concertDate)}. ${action}`,
    tag: `concert-preparation-${concertId}-${offsetDays}`,
    data: {
      concertId,
      url: `/concerts/${concertId}/preparation`,
      concertDate: parisDateKey(concertDate),
      reminderOffsetDays: offsetDays,
    },
  }
}
