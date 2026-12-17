/**
 * Journal d'activité (BAR-48 / BAR-50) : lecture côté admin.
 *
 * Contrat des RPC fourni par BAR-51 (`get_activity_log`, `count_activity_log`,
 * `log_sign_out`). La vraie barrière est la RLS : un non-admin reçoit `42501`.
 *
 * Fuseau : le groupe vit en Europe/Paris. Les bornes de période sont des
 * **dates calendaires** de Paris converties en instants ISO avec décalage
 * (`2026-12-07T00:00:00+01:00`), jamais des minuits UTC (bug connu BAR-5).
 */
import { supabase } from '@/lib/supabase'
import { isE2EMode } from '@/lib/e2e'
import { PARIS_TIME_ZONE, parisOffsetMinutes } from '@/lib/paris-time'
import type { Database } from '@/types/supabase'

export const ACTIVITY_TIME_ZONE = PARIS_TIME_ZONE
export const ACTIVITY_PAGE_SIZE = 50

type GetActivityLogFn = Database['public']['Functions']['get_activity_log']
export type ActivityLogArgs = GetActivityLogFn['Args']
type RawActivityLogRow = GetActivityLogFn['Returns'][number]

/** Ligne du journal. `label`, `actor_*`, `entity_*` et `changed_fields` peuvent être nuls. */
export type ActivityLogEntry = {
  [K in keyof RawActivityLogRow]: K extends 'id' | 'occurred_at' | 'event_type' | 'module' | 'is_sensitive'
    ? RawActivityLogRow[K]
    : RawActivityLogRow[K] | null
}

export const ACTIVITY_EVENT_TYPES = ['login', 'logout', 'create', 'update', 'delete'] as const
export type ActivityEventType = (typeof ACTIVITY_EVENT_TYPES)[number]

export const ACTIVITY_EVENT_TYPE_LABELS: Record<ActivityEventType, string> = {
  login: 'Connexion',
  logout: 'Déconnexion',
  create: 'Création',
  update: 'Modification',
  delete: 'Suppression',
}

export const ACTIVITY_MODULES = [
  'auth',
  'concerts',
  'finances',
  'venues',
  'contacts',
  'equipment',
  'decisions',
  'publications',
  'repertoire',
  'emails',
  'users',
  'settings',
] as const
export type ActivityModule = (typeof ACTIVITY_MODULES)[number]

export const ACTIVITY_MODULE_LABELS: Record<ActivityModule, string> = {
  auth: 'Connexions',
  concerts: 'Concerts',
  finances: 'Finances',
  venues: 'Salles',
  contacts: 'Contacts',
  equipment: 'Équipement',
  decisions: 'Décisions',
  publications: 'Publications',
  repertoire: 'Répertoire',
  emails: 'E-mails',
  users: 'Utilisateurs',
  settings: 'Paramètres',
}

export const ACTIVITY_PERIODS = ['today', '7d', '30d', 'all', 'custom'] as const
export type ActivityPeriod = (typeof ACTIVITY_PERIODS)[number]

export const ACTIVITY_PERIOD_LABELS: Record<ActivityPeriod, string> = {
  today: "Aujourd'hui",
  '7d': '7 jours',
  '30d': '30 jours',
  all: 'Tout',
  custom: 'Personnalisée',
}

export interface ActivityFilters {
  search: string
  period: ActivityPeriod
  /** Dates calendaires `AAAA-MM-JJ` (période personnalisée, bornes incluses). */
  from: string
  to: string
  eventTypes: ActivityEventType[]
  modules: ActivityModule[]
  users: string[]
  sensitiveOnly: boolean
  entityType: string
  entityId: string
}

export const DEFAULT_ACTIVITY_FILTERS: ActivityFilters = {
  search: '',
  period: '7d',
  from: '',
  to: '',
  eventTypes: [],
  modules: [],
  users: [],
  sensitiveOnly: false,
  entityType: '',
  entityId: '',
}

// ---------------------------------------------------------------------------
// Dates calendaires Europe/Paris
// ---------------------------------------------------------------------------

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/

/** Date calendaire `AAAA-MM-JJ` d'un instant, vue depuis Paris. */
export function parisYmd(instant: Date): string {
  // en-CA formate en AAAA-MM-JJ.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: ACTIVITY_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant)
}

/** Ajoute `days` jours à une date calendaire (sans passer par un fuseau). */
export function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d + days))
  return date.toISOString().slice(0, 10)
}

/** Minuit (heure de Paris) d'une date calendaire, en ISO avec décalage. */
export function parisStartOfDayIso(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const utcMidnight = Date.UTC(y, m - 1, d)
  // Deux passes : le décalage dépend de l'instant (heure d'été / d'hiver).
  let offset = parisOffsetMinutes(new Date(utcMidnight))
  offset = parisOffsetMinutes(new Date(utcMidnight - offset * 60_000))
  const sign = offset < 0 ? '-' : '+'
  const abs = Math.abs(offset)
  const hh = String(Math.floor(abs / 60)).padStart(2, '0')
  const mm = String(abs % 60).padStart(2, '0')
  return `${ymd}T00:00:00${sign}${hh}:${mm}`
}

/**
 * Bornes `[from, to[` envoyées à la RPC pour une période.
 * `now` est injectable pour les tests.
 */
export function periodBounds(
  filters: Pick<ActivityFilters, 'period' | 'from' | 'to'>,
  now: Date = new Date()
): { from?: string; to?: string } {
  const today = parisYmd(now)
  switch (filters.period) {
    case 'today':
      return { from: parisStartOfDayIso(today) }
    case '7d':
      return { from: parisStartOfDayIso(addDaysYmd(today, -6)) }
    case '30d':
      return { from: parisStartOfDayIso(addDaysYmd(today, -29)) }
    case 'custom': {
      const from = YMD_RE.test(filters.from) ? parisStartOfDayIso(filters.from) : undefined
      // `to` est exclu par la RPC : on envoie le lendemain pour inclure le dernier jour.
      const to = YMD_RE.test(filters.to) ? parisStartOfDayIso(addDaysYmd(filters.to, 1)) : undefined
      return { from, to }
    }
    case 'all':
    default:
      return {}
  }
}

// ---------------------------------------------------------------------------
// Filtres ⇄ URL (partageables, conservés au rafraîchissement)
// ---------------------------------------------------------------------------

function splitList(value: string | null): string[] {
  return value
    ? value
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean)
    : []
}

function pickKnown<T extends string>(values: string[], known: readonly T[]): T[] {
  return values.filter((v): v is T => (known as readonly string[]).includes(v))
}

export function filtersFromSearchParams(params: URLSearchParams): ActivityFilters {
  const period = params.get('period')
  return {
    search: params.get('q') ?? '',
    period: (ACTIVITY_PERIODS as readonly string[]).includes(period ?? '')
      ? (period as ActivityPeriod)
      : DEFAULT_ACTIVITY_FILTERS.period,
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
    eventTypes: pickKnown(splitList(params.get('type')), ACTIVITY_EVENT_TYPES),
    modules: pickKnown(splitList(params.get('module')), ACTIVITY_MODULES),
    users: splitList(params.get('user')),
    sensitiveOnly: params.get('sensitive') === '1',
    entityType: params.get('entity_type') ?? '',
    entityId: params.get('entity_id') ?? '',
  }
}

export function filtersToSearchParams(filters: ActivityFilters): URLSearchParams {
  const params = new URLSearchParams()
  if (filters.search.trim()) params.set('q', filters.search.trim())
  if (filters.period !== DEFAULT_ACTIVITY_FILTERS.period) params.set('period', filters.period)
  if (filters.period === 'custom') {
    if (filters.from) params.set('from', filters.from)
    if (filters.to) params.set('to', filters.to)
  }
  if (filters.eventTypes.length) params.set('type', filters.eventTypes.join(','))
  if (filters.modules.length) params.set('module', filters.modules.join(','))
  if (filters.users.length) params.set('user', filters.users.join(','))
  if (filters.sensitiveOnly) params.set('sensitive', '1')
  if (filters.entityType && filters.entityId) {
    params.set('entity_type', filters.entityType)
    params.set('entity_id', filters.entityId)
  }
  return params
}

/** Nombre de filtres actifs hors recherche et période (pour le bouton « Filtres (n) »). */
export function countActiveFilters(filters: ActivityFilters): number {
  return (
    filters.eventTypes.length +
    filters.modules.length +
    filters.users.length +
    (filters.sensitiveOnly ? 1 : 0) +
    (filters.entityType && filters.entityId ? 1 : 0)
  )
}

// ---------------------------------------------------------------------------
// Paramètres RPC
// ---------------------------------------------------------------------------

export interface ActivityCursor {
  occurredAt: string
  id: number
}

/** Traduit les filtres en paramètres RPC (paramètres vides omis). */
export function buildActivityLogArgs(
  filters: ActivityFilters,
  now: Date = new Date()
): Omit<ActivityLogArgs, 'p_before_id' | 'p_before_occurred_at' | 'p_limit'> {
  const args: ActivityLogArgs = {}
  const search = filters.search.trim()
  if (search) args.p_search = search
  if (filters.eventTypes.length) args.p_event_types = [...filters.eventTypes]
  if (filters.modules.length) args.p_modules = [...filters.modules]
  if (filters.users.length) args.p_actor_emails = [...filters.users]
  if (filters.sensitiveOnly) args.p_sensitive_only = true
  if (filters.entityType && filters.entityId) {
    args.p_entity_type = filters.entityType
    args.p_entity_id = filters.entityId
  }
  const { from, to } = periodBounds(filters, now)
  if (from) args.p_from = from
  if (to) args.p_to = to
  return args
}

/** Erreur « accès refusé » renvoyée par la RPC à un non-admin. */
export class ActivityLogAccessDeniedError extends Error {
  constructor() {
    super('Accès au journal refusé')
    this.name = 'ActivityLogAccessDeniedError'
  }
}

function rethrow(error: { code?: string; message?: string }): never {
  if (error.code === '42501') throw new ActivityLogAccessDeniedError()
  throw Object.assign(new Error(error.message ?? 'Erreur du journal'), { code: error.code })
}

export async function fetchActivityLog(
  filters: ActivityFilters,
  options: { cursor?: ActivityCursor | null; limit?: number; now?: Date } = {}
): Promise<ActivityLogEntry[]> {
  if (isE2EMode()) return []
  const args: ActivityLogArgs = {
    ...buildActivityLogArgs(filters, options.now),
    p_limit: options.limit ?? ACTIVITY_PAGE_SIZE,
  }
  if (options.cursor) {
    args.p_before_occurred_at = options.cursor.occurredAt
    args.p_before_id = options.cursor.id
  }
  const { data, error } = await supabase.rpc('get_activity_log', args)
  if (error) rethrow(error)
  return (data ?? []) as ActivityLogEntry[]
}

export async function countActivityLog(filters: ActivityFilters, now?: Date): Promise<number> {
  if (isE2EMode()) return 0
  const { data, error } = await supabase.rpc('count_activity_log', buildActivityLogArgs(filters, now))
  if (error) rethrow(error)
  return Number(data ?? 0)
}

// ---------------------------------------------------------------------------
// Participation à un vote anonyme (lot 5, BAR-478)
// ---------------------------------------------------------------------------

/** Titres de décisions par identifiant, résolus à l'écran pour la phrase d'une participation. */
export type ActivityDecisionTitles = ReadonlyMap<string, string>

/**
 * Ligne écrite par l'insertion d'une participation (`decision_participations`) : son
 * `entity_id` est l'identifiant de la décision, et elle n'a ni `label` ni champ modifié. Le
 * trigger `activity_log_capture` n'est pas modifié pour cette table (condition de Charles,
 * BAR-479 §3.1).
 */
export function isAnonymousParticipationEntry(entry: Pick<ActivityLogEntry, 'entity_type' | 'event_type'>): boolean {
  return entry.entity_type === 'decision_participations' && entry.event_type === 'create'
}

/** Décisions dont il faut le titre pour écrire la phrase des participations de ces lignes. */
export function participationDecisionIds(entries: readonly ActivityLogEntry[]): string[] {
  const ids = new Set<string>()
  for (const entry of entries) {
    if (isAnonymousParticipationEntry(entry) && entry.entity_id) ids.add(entry.entity_id)
  }
  return [...ids]
}

/**
 * Objet dont « Voir l'historique de cet objet » ouvre l'historique. Pour une participation à un
 * vote anonyme, c'est la décision (`entity_id`) : la participation n'a pas de vue propre
 * (BAR-479 §3.1 c), et qui a participé se lit déjà sur la fiche (revue de Victor, BAR-482).
 */
export function activityHistoryTarget(
  entry: Pick<ActivityLogEntry, 'entity_type' | 'entity_id' | 'event_type'>
): { entityType: string; entityId: string } | null {
  if (!entry.entity_type || !entry.entity_id) return null
  if (isAnonymousParticipationEntry(entry)) return { entityType: 'decisions', entityId: entry.entity_id }
  return { entityType: entry.entity_type, entityId: entry.entity_id }
}

/**
 * Titres des décisions (lecture `id, title` de `decisions`, comme pour tout membre actif).
 * Gardée ici plutôt que dans `decisions.ts` pour ne pas charger le module Décisions et son
 * harnais E2E dans la page du journal. Une décision supprimée est simplement absente.
 */
export async function fetchActivityDecisionTitles(ids: readonly string[]): Promise<Map<string, string>> {
  if (isE2EMode() || ids.length === 0) return new Map()
  const { data, error } = await supabase.from('decisions').select('id, title').in('id', [...ids])
  if (error) throw Object.assign(new Error(error.message), { code: error.code })
  return new Map((data ?? []).map((d) => [d.id, d.title]))
}

// Déconnexion : module séparé pour ne pas charger tout le journal dans le bundle d'entrée.
export { logSignOut } from '@/lib/activity-log-sign-out'

// ---------------------------------------------------------------------------
// Présentation
// ---------------------------------------------------------------------------

const ENTITY_NOUNS: Record<string, string> = {
  concerts: 'le concert',
  concert_lineup: 'le line-up d’un concert',
  concert_parking: 'le parking d’un concert',
  concert_captation: 'la captation d’un concert',
  concert_preparation: 'la préparation d’un concert',
  concert_preparation_member_statuses: 'la préparation d’un concert',
  concert_equipment: 'le matériel d’un concert',
  concert_contacts: 'les contacts d’un concert',
  concert_incomes: 'une recette',
  concert_transactions: 'une transaction',
  venues: 'la salle',
  venue_contacts: 'les contacts d’une salle',
  contacts: 'un contact',
  contact_roles: 'le rôle de contact',
  equipment: 'le matériel',
  decisions: 'la décision',
  decision_versions: 'la version de décision',
  decision_votes: 'un vote',
  decision_comments: 'un commentaire',
  publications: 'une publication',
  publication_versions: 'une version de publication',
  publication_votes: 'un vote de publication',
  publication_comments: 'un commentaire de publication',
  publication_media: 'un média de publication',
  songs: 'le morceau',
  setlists: 'la setlist',
  setlist_songs: 'une setlist',
  gmail_threads: 'un fil d’e-mails',
  app_users: 'un membre',
  app_settings: 'un paramètre',
}

const VERBS: Record<string, string> = {
  create: 'a créé',
  update: 'a modifié',
  delete: 'a supprimé',
}

export function actorDisplayName(
  entry: Pick<ActivityLogEntry, 'actor_name' | 'actor_email' | 'actor_uid'>
): string {
  if (entry.actor_name) return entry.actor_name
  if (entry.actor_email) return entry.actor_email
  return 'Compte supprimé'
}

/**
 * Phrase en langage naturel : « Lucas a modifié la salle « Le Ferrailleur » ».
 * `decisionTitles` : titres résolus à l'écran pour les participations à un vote anonyme.
 */
export function describeActivity(entry: ActivityLogEntry, decisionTitles?: ActivityDecisionTitles): string {
  const who = actorDisplayName(entry)
  if (entry.event_type === 'login') return `${who} s’est connecté·e`
  if (entry.event_type === 'logout') return `${who} s’est déconnecté·e`
  // Validée par Charles (BAR-479 §3.1) : l'auteur et le titre de la décision, rien d'autre.
  // « a participé », jamais « a voté » suivi d'une valeur. Sans titre lisible, la phrase s'arrête.
  if (isAnonymousParticipationEntry(entry)) {
    const title = entry.entity_id ? decisionTitles?.get(entry.entity_id) : undefined
    return `${who} a participé au vote anonyme${title ? ` « ${title} »` : ''}`
  }
  const verb = VERBS[entry.event_type] ?? entry.event_type
  const noun = (entry.entity_type && ENTITY_NOUNS[entry.entity_type]) || 'un élément'
  const label = entry.label ? ` « ${entry.label} »` : ''
  return `${who} ${verb} ${noun}${label}`
}

export function moduleLabel(module: string): string {
  return ACTIVITY_MODULE_LABELS[module as ActivityModule] ?? module
}

export function formatActivityTime(iso: string): string {
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: ACTIVITY_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso))
}

export function formatActivityDateTime(iso: string): string {
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: ACTIVITY_TIME_ZONE,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    // « UTC+2 » / « UTC+1 » : distingue les deux 02:30 du passage à l'heure d'hiver.
    timeZoneName: 'short',
  }).format(new Date(iso))
}

/** En-tête de jour : « Aujourd'hui », « Hier » ou « lun. 30 nov. » (jour de Paris). */
export function dayHeading(ymd: string, now: Date = new Date()): string {
  const today = parisYmd(now)
  if (ymd === today) return "Aujourd'hui"
  if (ymd === addDaysYmd(today, -1)) return 'Hier'
  const [y, m, d] = ymd.split('-').map(Number)
  // Midi UTC : le jour calendaire reste le même quel que soit le fuseau d'affichage.
  const noon = new Date(Date.UTC(y, m - 1, d, 12))
  return new Intl.DateTimeFormat('fr-FR', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(y !== Number(today.slice(0, 4)) ? { year: 'numeric' } : {}),
  }).format(noon)
}

export interface ActivityDayGroup {
  day: string
  entries: ActivityLogEntry[]
}

/** Regroupe les lignes (déjà triées antéchronologiquement) par jour de Paris. */
export function groupByParisDay(entries: ActivityLogEntry[]): ActivityDayGroup[] {
  const groups: ActivityDayGroup[] = []
  for (const entry of entries) {
    const day = parisYmd(new Date(entry.occurred_at))
    const last = groups[groups.length - 1]
    if (last && last.day === day) last.entries.push(entry)
    else groups.push({ day, entries: [entry] })
  }
  return groups
}
