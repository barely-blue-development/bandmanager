/**
 * Heure de Paris (BAR-35).
 *
 * Un champ `<input type="datetime-local">` renvoie une heure murale sans fuseau
 * (« 2026-12-10T18:00 »). Envoyée telle quelle, Postgres la lit dans le fuseau de
 * sa session (UTC chez Supabase) : 18:00Z, soit 19h00 à Paris l'hiver. On convertit
 * donc explicitement heure murale de Paris ↔ instant UTC, quel que soit le fuseau
 * du navigateur, et on affiche les instants à l'heure de Paris.
 */

export const PARIS_TIME_ZONE = 'Europe/Paris'

const MINUTE_MS = 60 * 1000

/** Décalage de Paris (en minutes, ex. 60 ou 120) à un instant donné. */
export function parisOffsetMinutes(instant: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: PARIS_TIME_ZONE,
    timeZoneName: 'longOffset',
  }).formatToParts(instant)
  const tz = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT'
  const match = /GMT([+-])(\d{2}):?(\d{2})?/.exec(tz)
  if (!match) return 0
  const sign = match[1] === '-' ? -1 : 1
  return sign * (Number(match[2]) * 60 + Number(match[3] ?? 0))
}

interface WallClock {
  year: number
  month: number
  day: number
  hour: number
  minute: number
}

/** Heure murale de Paris d'un instant. */
function parisWallClock(instant: Date): WallClock {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: PARIS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant)
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value)
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute') }
}

const LOCAL_INPUT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/

/**
 * Valeur d'un champ `datetime-local` (heure de Paris) → instant UTC ISO 8601.
 * Chaîne vide → `null`. Valeur illisible → erreur (jamais un instant faux en silence).
 *
 * Changements d'heure : une heure qui n'existe pas (02:30 le dernier dimanche de mars)
 * est décalée d'une heure vers l'avant (03:30), comme le font les navigateurs ; une
 * heure qui existe deux fois (02:30 le dernier dimanche d'octobre) prend la seconde
 * occurrence (heure d'hiver).
 */
export function parisInputToIso(value: string | null | undefined): string | null {
  if (!value) return null
  const m = LOCAL_INPUT_RE.exec(value)
  if (!m) throw new Error(`Date/heure invalide : ${value}`)
  const [, y, mo, d, h, mi, s] = m
  const asUtc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0))
  // Deux passes : le décalage dépend de l'instant cherché.
  const first = asUtc - parisOffsetMinutes(new Date(asUtc)) * MINUTE_MS
  const instant = asUtc - parisOffsetMinutes(new Date(first)) * MINUTE_MS
  return new Date(instant).toISOString()
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Instant (ISO, tel que renvoyé par la base) → valeur `datetime-local` à l'heure de Paris. */
export function isoToParisInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const w = parisWallClock(date)
  return `${w.year}-${pad(w.month)}-${pad(w.day)}T${pad(w.hour)}:${pad(w.minute)}`
}

/**
 * Formats d'affichage d'un instant à l'heure de Paris :
 * - `date` : « 10 déc. 2026 »
 * - `dateTime` : « 10 déc. 2026 à 18h00 »
 * - `dayMonthTime` : « 10 déc. à 18h00 » (carte)
 * - `longDateTime` : « 10 décembre 2026 à 18h00 » (détail de version)
 */
export type ParisDateStyle = 'date' | 'dateTime' | 'dayMonthTime' | 'longDateTime'

const PARIS_FORMATTERS = {
  short: new Intl.DateTimeFormat('fr-FR', {
    timeZone: PARIS_TIME_ZONE,
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }),
  long: new Intl.DateTimeFormat('fr-FR', {
    timeZone: PARIS_TIME_ZONE,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }),
}

/**
 * Affiche un instant à l'heure de Paris. Le formatage se fait directement dans le
 * fuseau de Paris (`Intl`) : on ne reconstruit jamais de date dans le fuseau du
 * navigateur, qui décalait l'heure quand ce fuseau changeait lui-même d'heure ce
 * jour-là (ex. 14 mars à New York, remarque de revue BAR-35).
 * Instant invalide → `RangeError`.
 */
export function formatParis(instant: Date, style: ParisDateStyle): string {
  const formatter = style === 'longDateTime' ? PARIS_FORMATTERS.long : PARIS_FORMATTERS.short
  const parts = formatter.formatToParts(instant)
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
  const day = `${get('day')} ${get('month')}`
  const time = `${get('hour')}h${get('minute')}`
  switch (style) {
    case 'date':
      return `${day} ${get('year')}`
    case 'dayMonthTime':
      return `${day} à ${time}`
    default:
      return `${day} ${get('year')} à ${time}`
  }
}
