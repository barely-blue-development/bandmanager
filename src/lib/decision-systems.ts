/**
 * Décisions, lot 3 (BAR-169) : systèmes Disponibilités, Choisir une option et Noter.
 *
 * Ce fichier est le **seul** à connaître la forme des données du lot 3 côté base
 * (options, `decision_votes.choice`, `decision_results.tally`) : le contrat de Karim
 * (BAR-168) s'y raccorde. Les composants ne manipulent que les types ci-dessous.
 *
 * Règles (BAR-163, document « regles-verdict ») : le **serveur** calcule et fige le
 * verdict ; l'écran l'affiche sans jamais le recalculer. Les « résultats provisoires »
 * d'une décision ouverte ne sont que des comptes, sans gagnant.
 *
 * Dates proposées (Disponibilités) : la base les stocke en instant (`date_at`, contrat
 * BAR-168). L'écran les saisit et les affiche **toujours à l'heure de Paris**, jamais dans
 * le fuseau du téléphone (BAR-35, BAR-5 « fuseau horaire »). L'heure est facultative :
 * une date sans heure est envoyée à 00:00 heure de Paris et affichée sans heure.
 */
import { supabase } from '@/lib/supabase'
import { isE2EMode } from '@/lib/e2e'
import { e2eCastBallot, readE2EDecisions } from '@/lib/e2e-decisions'
import { isoToParisInput, parisInputToIso } from '@/lib/paris-time'
import type { Json } from '@/types/supabase'

// --- Systèmes ---

export type VoteSystem =
  | 'approve_reject'
  | 'availability'
  | 'choice'
  | 'rating'
  // Lot 6 (BAR-877 / BAR-879) : Mentions, Classer, Élimination.
  | 'majority_judgment'
  | 'ranking'
  | 'elimination'
/** Systèmes à options du lot 3 (bulletin enregistré au tap ou par « Valider », résultat provisoire). */
export type OptionSystem = 'availability' | 'choice' | 'rating'

export const OPTION_SYSTEMS: readonly OptionSystem[] = ['availability', 'choice', 'rating']

export function isOptionSystem(system: string | null | undefined): system is OptionSystem {
  return OPTION_SYSTEMS.includes(system as OptionSystem)
}

/**
 * Systèmes du lot 6 (cadrage BAR-874) : Mentions, Classer, Élimination. Bulletin **complet**,
 * composé puis envoyé par « Valider mon vote » (B3), de 3 à 10 options (B4), et **aucun résultat
 * avant la clôture**, même en nominatif (B7, imposé par la base).
 */
export type PreferenceSystem = 'majority_judgment' | 'ranking' | 'elimination'

export const PREFERENCE_SYSTEMS: readonly PreferenceSystem[] = ['majority_judgment', 'ranking', 'elimination']

export function isPreferenceSystem(system: string | null | undefined): system is PreferenceSystem {
  return PREFERENCE_SYSTEMS.includes(system as PreferenceSystem)
}

/** Classer et Élimination : même bulletin, un classement complet (B2). */
export type RankingSystem = Exclude<PreferenceSystem, 'majority_judgment'>

export function isRankingSystem(system: string | null | undefined): system is RankingSystem {
  return system === 'ranking' || system === 'elimination'
}

/** Systèmes à options (lots 3 et 6) : un bulletin `choice` porte sur les options de la version. */
export type BallotSystem = OptionSystem | PreferenceSystem

export function isBallotSystem(system: string | null | undefined): system is BallotSystem {
  return isOptionSystem(system) || isPreferenceSystem(system)
}

/**
 * Systèmes qui acceptent le vote anonyme (contrainte `decisions_anonymous_systems` de la base) :
 * ceux du lot 5, et ceux du lot 6 depuis BAR-877 (L6-6). La publication (`element_review`)
 * reste nominative.
 */
export const ANONYMOUS_SYSTEMS: readonly VoteSystem[] = [
  'approve_reject',
  'availability',
  'choice',
  'rating',
  'majority_judgment',
  'ranking',
  'elimination',
]

export function isAnonymousSystem(system: string | null | undefined): system is VoteSystem {
  return ANONYMOUS_SYSTEMS.includes(system as VoteSystem)
}

/** Nombre d'options (ou de dates) autorisé à la création (maquettes BAR-167 §1.1). */
export const MIN_OPTIONS = 2
export const MAX_OPTIONS = 10
/** Lot 6 (B4) : de 3 à 10 options pour Mentions, Classer et Élimination, imposé par la base. */
export const PREFERENCE_MIN_OPTIONS = 3

/** Nombre minimal d'options du système (2, ou 3 pour les systèmes du lot 6). */
export function minOptions(system: string | null | undefined): number {
  return isPreferenceSystem(system) ? PREFERENCE_MIN_OPTIONS : MIN_OPTIONS
}

// --- Options ---

export interface DecisionOption {
  id: string
  decision_id: string
  version_id: string
  /** Ordre d'affichage (1 à 30). */
  position: number
  /** Libellé (Choisir une option, Noter). */
  label: string | null
  /** Date proposée (Disponibilités), instant ISO. */
  date_at: string | null
}

/** Option à créer : champ `options` d'une version (create_decision / add_decision_version). */
export type DecisionOptionDraft = { label: string } | { date_at: string }

/** Date `YYYY-MM-DD` + heure `HH:mm` facultative, à l'heure de Paris → instant ISO. */
export function parisDateToIso(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  return parisInputToIso(`${date}T${/^\d{2}:\d{2}$/.test(time) ? time : '00:00'}`)
}

/** Instant ISO → date et heure à l'heure de Paris (heure vide à 00:00 : « sans heure »). */
export function parisDateParts(iso: string | null): { date: string; time: string } {
  const wall = isoToParisInput(iso)
  if (!wall) return { date: '', time: '' }
  const [date, time] = wall.split('T')
  return { date, time: time === '00:00' ? '' : time }
}

const JOURS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.']
const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.']

/**
 * « sam. 12 déc. · 20:00 » à partir d'une date calendaire et d'une heure murale.
 * Calcul en UTC pur sur la date saisie : aucun fuseau n'intervient.
 */
export function formatCalendarDate(date: string, time: string | null = null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!m) return date
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const weekday = new Date(Date.UTC(y, mo - 1, d)).getUTCDay()
  const base = `${JOURS[weekday]} ${d} ${MOIS[mo - 1]}`
  const t = time && /^\d{2}:\d{2}/.test(time) ? time.slice(0, 5) : null
  return t ? `${base} · ${t}` : base
}

/**
 * Libellé lisible d'une option : la date à l'heure de Paris pour Disponibilités
 * (« sam. 12 déc. · 20:00 »), le texte sinon. `withTime = false` : « sam. 12 déc. ».
 */
export function optionLabel(option: Pick<DecisionOption, 'label' | 'date_at' | 'position'>, withTime = true): string {
  if (option.date_at) {
    const { date, time } = parisDateParts(option.date_at)
    if (date) return formatCalendarDate(date, withTime ? time || null : null)
  }
  return option.label?.trim() || `Option ${option.position}`
}

/** Base sans la migration d'un lot (3, 5…) : la table ou la colonne n'existe pas encore. */
export function isMissingSchema(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false
  return (
    error.code === '42P01' || // relation inexistante (Postgres)
    error.code === '42703' || // colonne inexistante
    error.code === 'PGRST205' || // table absente du cache de schéma (PostgREST)
    error.code === 'PGRST204' ||
    /does not exist|schema cache/i.test(error.message ?? '')
  )
}

/**
 * Options de la décision (toutes versions), triées par position. Renvoie `[]` sur une base
 * qui n'a pas encore la migration du lot 3 : l'écran retombe alors sur Pour / Contre.
 */
export async function listDecisionOptions(decisionId: string): Promise<DecisionOption[]> {
  if (isE2EMode()) return readE2EDecisions().options.filter((o) => o.decision_id === decisionId)
  const { data, error } = await supabase
    .from('decision_options' as never)
    .select('*')
    .eq('decision_id', decisionId)
    .order('position', { ascending: true })
  if (error) {
    if (isMissingSchema(error)) return []
    throw error
  }
  return (data ?? []) as unknown as DecisionOption[]
}

/**
 * La base accepte-t-elle les systèmes du lot 3 ? Sondage sans lecture de ligne. Seule
 * l'absence avérée de la table donne `false` : hors ligne, on ne cache rien (la
 * publication échouera de toute façon avec un message réseau, brouillon conservé).
 */
export async function optionSystemsAvailable(): Promise<boolean> {
  if (isE2EMode()) return true
  try {
    const { error } = await supabase.from('decision_options' as never).select('id').limit(0)
    return !isMissingSchema(error)
  } catch {
    return true
  }
}

/**
 * La base connaît-elle les systèmes du lot 6 ? Sondage sans lecture de bulletin : la RPC
 * `decision_voters` (BAR-877) n'existe qu'avec la migration du lot 6. Seule son absence avérée
 * donne `false` (« Plus de systèmes » est alors masqué) ; hors ligne, on ne cache rien.
 */
export async function preferenceSystemsAvailable(): Promise<boolean> {
  if (isE2EMode()) return true
  try {
    const { error } = await supabase.rpc('decision_voters', { p_decision_id: '00000000-0000-0000-0000-000000000000' })
    if (!error) return true
    return !(error.code === 'PGRST202' || error.code === '42883' || /could not find the function|does not exist/i.test(error.message ?? ''))
  } catch {
    return true
  }
}

// --- Bulletins ---

export type Availability = 'yes' | 'maybe' | 'no'
export const AVAILABILITY_ORDER: readonly Availability[] = ['yes', 'maybe', 'no']
export const AVAILABILITY_LABEL: Record<Availability, string> = { yes: 'Oui', maybe: 'Si besoin', no: 'Non' }

/**
 * Mention (lot 6) telle que la base la stocke : un entier de 0 (À rejeter) à 5 (Très bien),
 * note de conception BAR-877 §2. Les libellés et couleurs sont dans `decision-ui.ts`.
 */
export type MentionValue = 0 | 1 | 2 | 3 | 4 | 5

export function isMentionValue(x: unknown): x is MentionValue {
  return Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 5
}

export type Ballot =
  | { system: 'availability'; answers: Record<string, Availability> }
  | { system: 'choice'; selected: string[] }
  | { system: 'rating'; ratings: Record<string, number> }
  // Lot 6 (BAR-877 §2) : bulletin complet, envoyé en une fois (B3).
  | { system: 'majority_judgment'; mentions: Record<string, MentionValue> }
  | { system: 'ranking'; ranking: string[] }
  | { system: 'elimination'; ranking: string[] }

export function emptyBallot(system: BallotSystem): Ballot {
  if (system === 'availability') return { system, answers: {} }
  if (system === 'choice') return { system, selected: [] }
  if (system === 'majority_judgment') return { system, mentions: {} }
  if (system === 'ranking' || system === 'elimination') return { system, ranking: [] }
  return { system, ratings: {} }
}

export function isBallotEmpty(ballot: Ballot): boolean {
  if (ballot.system === 'availability') return Object.keys(ballot.answers).length === 0
  if (ballot.system === 'choice') return ballot.selected.length === 0
  if (ballot.system === 'majority_judgment') return Object.keys(ballot.mentions).length === 0
  if (ballot.system === 'ranking' || ballot.system === 'elimination') return ballot.ranking.length === 0
  return Object.keys(ballot.ratings).length === 0
}

/**
 * Bulletin → `decision_votes.choice` (contrat BAR-168) ou `p_ballot` anonyme. Lot 6 (BAR-877 §2) :
 * `{"mentions": {id: 0..5}}` ou `{"ranking": [id, …]}`, une seule clé.
 */
export function encodeBallot(ballot: Ballot): Json {
  if (ballot.system === 'availability') return { availability: { ...ballot.answers } }
  if (ballot.system === 'choice') return { options: [...ballot.selected] }
  if (ballot.system === 'majority_judgment') return { mentions: { ...ballot.mentions } }
  if (ballot.system === 'ranking' || ballot.system === 'elimination') return { ranking: [...ballot.ranking] }
  return { ratings: { ...ballot.ratings } }
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x)
}

/**
 * `decision_votes.choice` → bulletin, en ne gardant que les options connues (une valeur
 * inattendue est ignorée plutôt que d'afficher un état incohérent).
 */
export function decodeBallot(system: BallotSystem, choice: Json | null | undefined, optionIds: readonly string[]): Ballot {
  const known = new Set(optionIds)
  const ballot = emptyBallot(system)
  if (!isRecord(choice)) return ballot
  if (ballot.system === 'majority_judgment' && isRecord(choice.mentions)) {
    for (const [id, value] of Object.entries(choice.mentions)) {
      if (known.has(id) && isMentionValue(value)) ballot.mentions[id] = value
    }
  } else if ((ballot.system === 'ranking' || ballot.system === 'elimination') && Array.isArray(choice.ranking)) {
    // Ordre du membre conservé ; une option inconnue ou répétée est ignorée.
    for (const id of choice.ranking) {
      if (typeof id === 'string' && known.has(id) && !ballot.ranking.includes(id)) ballot.ranking.push(id)
    }
  } else if (ballot.system === 'availability' && isRecord(choice.availability)) {
    for (const [id, value] of Object.entries(choice.availability)) {
      if (known.has(id) && AVAILABILITY_ORDER.includes(value as Availability)) ballot.answers[id] = value as Availability
    }
  } else if (ballot.system === 'choice' && Array.isArray(choice.options)) {
    ballot.selected = optionIds.filter((id) => (choice.options as unknown[]).includes(id))
  } else if (ballot.system === 'rating' && isRecord(choice.ratings)) {
    for (const [id, value] of Object.entries(choice.ratings)) {
      if (known.has(id) && Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 5) {
        ballot.ratings[id] = value as number
      }
    }
  }
  return ballot
}

export function ballotsEqual(a: Ballot, b: Ballot): boolean {
  return JSON.stringify(encodeBallot(normalize(a))) === JSON.stringify(encodeBallot(normalize(b)))
}

function normalize(ballot: Ballot): Ballot {
  const sortKeys = <T,>(r: Record<string, T>) => Object.fromEntries(Object.entries(r).sort(([x], [y]) => x.localeCompare(y)))
  if (ballot.system === 'availability') return { system: ballot.system, answers: sortKeys(ballot.answers) }
  if (ballot.system === 'choice') return { system: ballot.system, selected: [...ballot.selected].sort() }
  if (ballot.system === 'majority_judgment') return { system: ballot.system, mentions: sortKeys(ballot.mentions) }
  // Classement : l'ordre est le bulletin, il ne se trie jamais.
  if (ballot.system === 'ranking' || ballot.system === 'elimination') return ballot
  return { system: ballot.system, ratings: sortKeys(ballot.ratings) }
}

export interface BallotProgress {
  answered: number
  total: number
  /**
   * Choisir une option : « Valider mon vote » n'est actif qu'avec une option choisie.
   * Disponibilités / Noter : indicatif seulement, un bulletin partiel est accepté (BAR-203).
   */
  complete: boolean
  /** Compteur affiché (« 2 dates sur 3 remplies »), jamais bloquant en Disponibilités / Noter. */
  label: string
}

/**
 * Avancement du bulletin. En Choisir, au moins une option (exactement une en choix unique)
 * avant « Valider ». En Disponibilités / Noter, chaque tap est enregistré et une date ou
 * une option sans réponse ne compte ni pour ni contre (règles de verdict rév. 2, BAR-203).
 */
export function ballotProgress(ballot: Ballot, optionIds: readonly string[], allowMultiple = false): BallotProgress {
  const total = optionIds.length
  if (ballot.system === 'majority_judgment') {
    // Lot 6 (B3) : une mention pour chaque option avant « Valider mon vote ».
    const answered = optionIds.filter((id) => ballot.mentions[id] !== undefined).length
    const label = `${answered} option${answered > 1 ? 's' : ''} sur ${total} évaluée${answered > 1 ? 's' : ''}`
    return { answered, total, complete: total > 0 && answered === total, label }
  }
  if (ballot.system === 'ranking' || ballot.system === 'elimination') {
    // Lot 6 (B2, B3) : toutes les options classées, dans Classer comme dans Élimination.
    const answered = ballot.ranking.filter((id) => optionIds.includes(id)).length
    const label = `${answered} option${answered > 1 ? 's' : ''} sur ${total} classée${answered > 1 ? 's' : ''}`
    return { answered, total, complete: total > 0 && answered === total, label }
  }
  if (ballot.system === 'choice') {
    const n = ballot.selected.filter((id) => optionIds.includes(id)).length
    const complete = allowMultiple ? n >= 1 : n === 1
    const label = allowMultiple ? `${n} option${n > 1 ? 's' : ''} cochée${n > 1 ? 's' : ''}` : n ? '1 option choisie' : 'Aucune option choisie'
    return { answered: n, total, complete, label }
  }
  const values: Record<string, unknown> = ballot.system === 'availability' ? ballot.answers : ballot.ratings
  const answered = optionIds.filter((id) => values[id] !== undefined).length
  const label =
    ballot.system === 'availability'
      ? `${answered} date${answered > 1 ? 's' : ''} sur ${total} remplie${answered > 1 ? 's' : ''}`
      : `${answered} option${answered > 1 ? 's' : ''} sur ${total} notée${answered > 1 ? 's' : ''}`
  return { answered, total, complete: total > 0 && answered === total, label }
}

/** Résumé court d'un bulletin enregistré (« ✓ Ton vote : 2 Oui, 1 Non »). */
export function ballotSummary(ballot: Ballot, options: readonly DecisionOption[]): string {
  if (ballot.system === 'availability') {
    const counts = { yes: 0, maybe: 0, no: 0 }
    for (const v of Object.values(ballot.answers)) counts[v]++
    return AVAILABILITY_ORDER.filter((k) => counts[k] > 0)
      .map((k) => `${counts[k]} ${AVAILABILITY_LABEL[k]}`)
      .join(', ')
  }
  if (ballot.system === 'choice') {
    const names = options.filter((o) => ballot.selected.includes(o.id)).map((o) => optionLabel(o))
    return names.join(', ')
  }
  if (ballot.system === 'majority_judgment') {
    const n = Object.keys(ballot.mentions).length
    return `${n} mention${n > 1 ? 's' : ''} donnée${n > 1 ? 's' : ''}`
  }
  if (ballot.system === 'ranking' || ballot.system === 'elimination') {
    const byId = new Map(options.map((o) => [o.id, o]))
    return ballot.ranking
      .map((id, i) => {
        const option = byId.get(id)
        return option ? `${i + 1}. ${optionLabel(option)}` : null
      })
      .filter(Boolean)
      .join(' · ')
  }
  const n = Object.keys(ballot.ratings).length
  return `${n} note${n > 1 ? 's' : ''} donnée${n > 1 ? 's' : ''}`
}

/**
 * Enregistre le bulletin entier du membre (RPC cast_decision_ballot, contrat BAR-168 §4) :
 * la base remplace la ligne d'un coup, accepte un bulletin partiel et refuse un bulletin
 * incohérent (codes dans decision-errors.ts). Le retrait passe par retract_decision_vote.
 */
export async function castDecisionBallot(decisionId: string, versionId: string, ballot: Ballot): Promise<void> {
  if (isE2EMode()) return e2eCastBallot(decisionId, versionId, encodeBallot(ballot))
  // RPC du lot 3, absente des types générés tant que la PR de Karim n'est pas fusionnée.
  const { error } = await supabase.rpc('cast_decision_ballot' as never, {
    p_decision_id: decisionId,
    p_version_id: versionId,
    p_choice: encodeBallot(ballot),
  } as never)
  if (error) throw error
}

// --- Résultats (lecture du décompte figé par la base) ---

export interface OptionTally {
  option_id: string
  /** Libellé et date copiés à la clôture (contrat BAR-168 §6) : affichables sans les options. */
  label: string | null
  date_at: string | null
  position: number
  yes: number
  maybe: number
  no: number
  /** Oui + Si besoin (calculé par la base). */
  available: number
  /** Voix (choix unique) ou votants d'accord (plusieurs réponses). */
  votes: number
  /** Noter : moyenne des notes reçues, nombre de notes et de 5 étoiles. */
  average: number | null
  count: number
  fives: number
}

export interface OptionsTally {
  /** Décompte par option, dans l'ordre des positions. */
  options: OptionTally[]
  /** Gagnante (verdict `selected`) ou ex æquo (verdict `tie`) ; vide si `no_result`. */
  top: string[]
  voters: number | null
}

const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0)
const ids = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : [])

/** `decision_results.tally` d'un système à options, tel que figé par la base. */
export function parseOptionsTally(tally: unknown): OptionsTally {
  const t = isRecord(tally) ? tally : {}
  const options = (Array.isArray(t.options) ? t.options : []).filter(isRecord).map(
    (o): OptionTally => ({
      option_id: typeof o.option_id === 'string' ? o.option_id : '',
      label: typeof o.label === 'string' ? o.label : null,
      date_at: typeof o.date_at === 'string' ? o.date_at : null,
      position: num(o.position),
      yes: num(o.yes),
      maybe: num(o.maybe),
      no: num(o.no),
      available: typeof o.available === 'number' ? o.available : num(o.yes) + num(o.maybe),
      votes: num(o.votes),
      average: typeof o.average === 'number' ? o.average : null,
      count: num(o.ratings),
      fives: num(o.fives),
    })
  )
  return {
    options: options.filter((o) => o.option_id),
    top: ids(t.top_option_ids),
    voters: typeof t.voters === 'number' ? t.voters : null,
  }
}

/**
 * Comptes provisoires d'une décision ouverte, à partir des lignes de vote. Ce ne sont que
 * des additions, dans l'ordre des options : **aucun classement ni gagnant** n'est déduit
 * ici (le verdict est calculé et figé par la base à la clôture).
 */
export function provisionalTally(
  system: OptionSystem,
  options: readonly DecisionOption[],
  choices: readonly (Json | null)[]
): OptionTally[] {
  const optionIds = options.map((o) => o.id)
  const rows = new Map<string, OptionTally>(
    options.map((o) => [
      o.id,
      { option_id: o.id, label: o.label, date_at: o.date_at, position: o.position, yes: 0, maybe: 0, no: 0, available: 0, votes: 0, average: null, count: 0, fives: 0 },
    ])
  )
  const sums = new Map<string, number>()
  for (const choice of choices) {
    const ballot = decodeBallot(system, choice, optionIds)
    if (ballot.system === 'availability') {
      for (const [id, v] of Object.entries(ballot.answers)) {
        const r = rows.get(id)!
        r[v]++
        if (v !== 'no') r.available++
      }
    } else if (ballot.system === 'choice') {
      for (const id of ballot.selected) rows.get(id)!.votes++
    } else if (ballot.system === 'rating') {
      for (const [id, v] of Object.entries(ballot.ratings)) {
        const r = rows.get(id)!
        r.count++
        if (v === 5) r.fives++
        sums.set(id, (sums.get(id) ?? 0) + v)
      }
    }
  }
  for (const r of rows.values()) if (r.count > 0) r.average = (sums.get(r.option_id) ?? 0) / r.count
  return options.map((o) => rows.get(o.id)!)
}

/** Moyenne à la française, une décimale même ronde (« 4,0/5 », maquettes §6.3). */
export function formatAverage(average: number | null): string {
  if (average === null) return '–'
  return (Math.round(average * 10) / 10).toFixed(1).replace('.', ',')
}
