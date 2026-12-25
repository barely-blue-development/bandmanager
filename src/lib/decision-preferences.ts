/**
 * Décisions, lot 6 (BAR-879) : lecture du résultat figé de Mentions, Classer et Élimination.
 *
 * Ce fichier est le seul à connaître la forme de `decision_results.tally` pour ces trois
 * systèmes (note de conception de Karim, BAR-877 §5, liste blanche L6-5 de Charles). L'écran
 * **lit** ces champs et ne recalcule rien (C6-c) : ni points, ni mention majoritaire, ni rang,
 * ni tour. Une clé absente ou `null` reste absente (jamais « 0 pt » inventé).
 */
import { isMentionValue, type MentionValue, type PreferenceSystem } from '@/lib/decision-systems'

/** Option telle que recopiée à la clôture (libellé figé, BAR-168 §6). */
export interface FrozenOption {
  option_id: string
  position: number
  label: string | null
  date_at: string | null
}

// --- Mentions ---

export interface MentionsTallyOption extends FrozenOption {
  /** Rang de compétition calculé par la base (1, 2, 2, 4) ; `null` sans vote. */
  rank: number | null
  majority: MentionValue | null
  /** Nombre de votants par mention, indice = mention (0 À rejeter … 5 Très bien). */
  profile: number[]
}

export interface MentionsTally {
  system: 'majority_judgment'
  voters: number
  /** Gagnante (`selected`) ou ex æquo (`tie`) ; vide pour `rejected` (B5) et `no_result`. */
  top: string[]
  /** Tête après départage, même sous le seuil. */
  best: string[]
  /** Meilleure mention majoritaire, toutes options confondues. */
  bestMention: MentionValue | null
  /** Votants qui donnent à la gagnante sa mention ou mieux (`selected` seulement). */
  winnerSupport: number | null
  /** Dans l'ordre du classement de la base. */
  options: MentionsTallyOption[]
}

// --- Classer ---

export interface RankingTallyOption extends FrozenOption {
  rank: number | null
  points: number
  /** Nombre de 1res places. En anonyme, `null` sauf pour les options départagées (L6-10). */
  firstPlaces: number | null
}

export interface RankingTally {
  system: 'ranking'
  voters: number
  /** (N − 1) × votants. */
  maxPoints: number
  top: string[]
  /** Le départage aux 1res places a servi (égalité de points en tête). */
  firstPlacesTiebreak: boolean
  /** Dans l'ordre du classement final de la base. */
  options: RankingTallyOption[]
}

// --- Élimination ---

/**
 * Motif d'un tour (BAR-877 §4) : `fewest_points` (une seule option dernière), `lost_duel` /
 * `tied_duel` (deux options à égalité pour la dernière place, duel perdu ou nul),
 * `tied_several` (trois ou plus), `final_duel` (duel à deux), `tie` (toutes à égalité, aucune
 * élimination, égalité finale).
 */
export type EliminationReason = 'fewest_points' | 'lost_duel' | 'tied_duel' | 'tied_several' | 'final_duel' | 'tie'

export const ELIMINATION_REASONS: readonly EliminationReason[] = [
  'fewest_points',
  'lost_duel',
  'tied_duel',
  'tied_several',
  'final_duel',
  'tie',
]

export interface EliminationRound {
  round: number
  /** Points des options encore en course, dans l'ordre des positions. */
  points: { optionId: string; points: number }[]
  eliminated: string[]
  reason: EliminationReason
  /** Duel des deux dernières (`lost_duel`, `tied_duel`) : votants qui préfèrent chacune. */
  duel: { optionId: string; votes: number }[] | null
}

export interface EliminationTally {
  system: 'elimination'
  voters: number
  top: string[]
  finalRound: number | null
  /** Duel final de la gagnante ; `null` sans duel final (élimination groupée) ou en égalité. */
  finalDuel: { optionId: string; opponentId: string; for: number; against: number } | null
  rounds: EliminationRound[]
  /** Options de la version, dans l'ordre des positions. */
  options: FrozenOption[]
}

export type PreferenceTally = MentionsTally | RankingTally | EliminationTally

// --- Lecture ---

function isRecord(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x)
}

const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0)
const numOrNull = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)
const ids = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : [])

function frozen(o: Record<string, unknown>): FrozenOption {
  return {
    option_id: typeof o.option_id === 'string' ? o.option_id : '',
    position: num(o.position),
    label: typeof o.label === 'string' ? o.label : null,
    date_at: typeof o.date_at === 'string' ? o.date_at : null,
  }
}

function records(x: unknown): Record<string, unknown>[] {
  return (Array.isArray(x) ? x : []).filter(isRecord)
}

function profileOf(x: unknown): number[] {
  const list = Array.isArray(x) ? x : []
  return [0, 1, 2, 3, 4, 5].map((i) => num(list[i]))
}

export function parseMentionsTally(tally: unknown): MentionsTally {
  const t = isRecord(tally) ? tally : {}
  return {
    system: 'majority_judgment',
    voters: num(t.voters),
    top: ids(t.top_option_ids),
    best: ids(t.best_option_ids),
    bestMention: isMentionValue(t.best_mention) ? t.best_mention : null,
    winnerSupport: numOrNull(t.winner_support),
    options: records(t.options)
      .map((o) => ({
        ...frozen(o),
        rank: numOrNull(o.rank),
        majority: isMentionValue(o.majority_mention) ? o.majority_mention : null,
        profile: profileOf(o.profile),
      }))
      .filter((o) => o.option_id),
  }
}

export function parseRankingTally(tally: unknown): RankingTally {
  const t = isRecord(tally) ? tally : {}
  return {
    system: 'ranking',
    voters: num(t.voters),
    maxPoints: num(t.max_points),
    top: ids(t.top_option_ids),
    firstPlacesTiebreak: t.first_places_tiebreak === true,
    options: records(t.options)
      .map((o) => ({ ...frozen(o), rank: numOrNull(o.rank), points: num(o.points), firstPlaces: numOrNull(o.first_places) }))
      .filter((o) => o.option_id),
  }
}

export function parseEliminationTally(tally: unknown): EliminationTally {
  const t = isRecord(tally) ? tally : {}
  const duel = isRecord(t.final_duel) ? t.final_duel : null
  return {
    system: 'elimination',
    voters: num(t.voters),
    top: ids(t.top_option_ids),
    finalRound: numOrNull(t.final_round),
    finalDuel:
      duel && typeof duel.option_id === 'string' && typeof duel.opponent_option_id === 'string'
        ? { optionId: duel.option_id, opponentId: duel.opponent_option_id, for: num(duel.for), against: num(duel.against) }
        : null,
    rounds: records(t.rounds)
      .map(
        (r): EliminationRound => ({
          round: num(r.round),
          points: records(r.points)
            .filter((p) => typeof p.option_id === 'string')
            .map((p) => ({ optionId: p.option_id as string, points: num(p.points) })),
          eliminated: ids(r.eliminated_option_ids),
          reason: ELIMINATION_REASONS.includes(r.reason as EliminationReason) ? (r.reason as EliminationReason) : 'fewest_points',
          duel: Array.isArray(r.duel)
            ? records(r.duel)
                .filter((d) => typeof d.option_id === 'string')
                .map((d) => ({ optionId: d.option_id as string, votes: num(d.votes) }))
            : null,
        })
      )
      .sort((a, b) => a.round - b.round),
    options: records(t.options).map(frozen).filter((o) => o.option_id),
  }
}

/** `decision_results.tally` d'un système du lot 6, tel que figé par la base. */
export function parsePreferenceTally(system: PreferenceSystem, tally: unknown): PreferenceTally {
  if (system === 'majority_judgment') return parseMentionsTally(tally)
  if (system === 'ranking') return parseRankingTally(tally)
  return parseEliminationTally(tally)
}
