/**
 * Décisions lot 6 (BAR-880) : oracle de test des systèmes Mentions, Classer et Élimination.
 *
 * Implémentation de référence, écrite par la QA **directement à partir du cadrage**
 * (BAR-874, document « cadrage », révision 2, §1 à §4 ; arbitrages de BAR-882), indépendante du code de production. Elle sert à :
 * - vérifier que les exemples chiffrés et les cas d'égalité de `vecteurs.json` sont cohérents ;
 * - comparer, sur des bulletins tirés au hasard, le calcul du serveur (RPC de Karim, BAR-877)
 *   à ce que dit le cadrage.
 *
 * Elle ne doit **jamais** être importée par l'application : le serveur calcule, l'écran affiche.
 *
 * Deux entrées pour chaque système :
 * - les bulletins (mode nominatif) ;
 * - les compteurs additifs (mode anonyme, §5) : l'oracle vérifie qu'ils suffisent au calcul.
 */

/** Mentions, de la moins bonne (0) à la meilleure (5). */
export const MENTIONS = ['À rejeter', 'Insuffisant', 'Passable', 'Assez bien', 'Bien', 'Très bien'] as const
export type Mention = 0 | 1 | 2 | 3 | 4 | 5

export type Verdict =
  | { kind: 'none' } // aucun vote, aucun résultat (B6)
  | { kind: 'winner'; option: string }
  | { kind: 'tie'; options: string[] } // égalité finale : aucune option retenue (B6)
  /**
   * B5, révision 2 (Mentions seulement) : la mieux placée, après départage, n'atteint pas
   * « Passable ». `best` liste la ou les mieux placées (plusieurs si elles sont ex æquo sous
   * le seuil : c'est « aucune option retenue », pas « égalité »), `mention` leur mention.
   */
  | { kind: 'rejected_all'; best: string[]; mention: Mention }

// ---------------------------------------------------------------------------
// Bornes (B4) et bulletins complets (B3)
// ---------------------------------------------------------------------------

export type System = 'majority_judgment' | 'ranking' | 'elimination'

export const OPTION_BOUNDS: Record<System, { min: number; max: number }> = {
  // B4, révision 2 : de 3 à 10 options pour les trois systèmes.
  majority_judgment: { min: 3, max: 10 },
  ranking: { min: 3, max: 10 },
  elimination: { min: 3, max: 10 },
}

export function optionCountAllowed(system: System, count: number): boolean {
  const { min, max } = OPTION_BOUNDS[system]
  return Number.isInteger(count) && count >= min && count <= max
}

/** Bulletin Mentions : une mention pour **chaque** option, rien d'autre. */
export function isCompleteMentionBallot(options: string[], ballot: Record<string, unknown>): boolean {
  const keys = Object.keys(ballot)
  if (keys.length !== options.length) return false
  return options.every((o) => {
    const m = ballot[o]
    return typeof m === 'number' && Number.isInteger(m) && m >= 0 && m <= 5
  })
}

/** Bulletin Classer / Élimination : permutation de **toutes** les options. */
export function isCompleteRankingBallot(options: string[], ballot: unknown): boolean {
  if (!Array.isArray(ballot) || ballot.length !== options.length) return false
  const seen = new Set(ballot)
  return seen.size === options.length && options.every((o) => seen.has(o))
}

// ---------------------------------------------------------------------------
// §2 Mentions (jugement majoritaire)
// ---------------------------------------------------------------------------

/**
 * Mention majoritaire : la meilleure mention que plus de la moitié des votants donnent ou
 * mieux. Avec n mentions triées de la meilleure à la moins bonne, c'est la ⌊n/2⌋+1-ième
 * (médiane basse si n est pair).
 */
export function majorityMention(mentions: Mention[]): Mention {
  if (mentions.length === 0) throw new Error('aucune mention')
  const sorted = [...mentions].sort((a, b) => b - a)
  return sorted[Math.floor(sorted.length / 2)] as Mention
}

/**
 * Suite des mentions majoritaires successives : on retire une mention égale à la mention
 * majoritaire, on recalcule, jusqu'à épuisement. Le départage du §2 revient à comparer ces
 * suites dans l'ordre lexicographique (la suite d'une option ne dépend que de ses mentions).
 */
export function majoritySequence(mentions: Mention[]): Mention[] {
  const rest = [...mentions]
  const seq: Mention[] = []
  while (rest.length > 0) {
    const m = majorityMention(rest)
    seq.push(m)
    rest.splice(rest.indexOf(m), 1)
  }
  return seq
}

function compareSeq(a: Mention[], b: Mention[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return b[i] - a[i]
  return 0
}

/** Compteurs Mentions : par option, nombre de votants pour chaque mention (index 0 à 5). */
export type MentionCounters = Record<string, [number, number, number, number, number, number]>

export function mentionCountersFromBallots(
  options: string[],
  ballots: Record<string, Mention>[]
): MentionCounters {
  const c: MentionCounters = {}
  for (const o of options) c[o] = [0, 0, 0, 0, 0, 0]
  for (const b of ballots) for (const o of options) c[o][b[o]]++
  return c
}

export interface MentionResult {
  verdict: Verdict
  voters: number
  /** Options dans l'ordre du classement (départage compris), pour le détail. */
  order: string[]
  majority: Record<string, Mention>
  /** Pour le gagnant : nombre de votants qui lui donnent sa mention majoritaire ou mieux. */
  winnerSupport?: number
}

/** B5 : mention minimale pour qu'une option soit retenue (« Passable »). */
export const MENTION_THRESHOLD: Mention = 2

export function computeMentions(options: string[], counters: MentionCounters): MentionResult {
  const expand = (o: string): Mention[] =>
    counters[o].flatMap((n, m) => Array.from({ length: n }, () => m as Mention))
  const voters = counters[options[0]].reduce((s, n) => s + n, 0)
  if (voters === 0) return { verdict: { kind: 'none' }, voters, order: [...options], majority: {} }
  const seq: Record<string, Mention[]> = {}
  const majority: Record<string, Mention> = {}
  for (const o of options) {
    seq[o] = majoritySequence(expand(o))
    majority[o] = seq[o][0]
  }
  // Tri stable : à égalité parfaite, l'ordre des options (position) est conservé.
  const order = [...options].sort((a, b) => compareSeq(seq[a], seq[b]))
  const top = order[0]
  const tied = order.filter((o) => compareSeq(seq[o], seq[top]) === 0)
  // B5 (révision 2) : appliqué **après** le départage, à la mieux placée. Des ex æquo sous
  // le seuil donnent « aucune option retenue », pas « égalité ».
  if (majority[top] < MENTION_THRESHOLD)
    return { verdict: { kind: 'rejected_all', best: tied, mention: majority[top] }, voters, order, majority }
  if (tied.length > 1) return { verdict: { kind: 'tie', options: tied }, voters, order, majority }
  const winnerSupport = counters[top].slice(majority[top]).reduce((s, n) => s + n, 0)
  return { verdict: { kind: 'winner', option: top }, voters, order, majority, winnerSupport }
}

// ---------------------------------------------------------------------------
// §3 Classer (points)
// ---------------------------------------------------------------------------

/** Compteurs Classer : par option, nombre de votants qui la placent à chaque rang (0 = 1re). */
export type RankCounters = Record<string, number[]>

export function rankCountersFromBallots(options: string[], ballots: string[][]): RankCounters {
  const c: RankCounters = {}
  for (const o of options) c[o] = options.map(() => 0)
  for (const b of ballots) b.forEach((o, rank) => c[o][rank]++)
  return c
}

export interface RankingResult {
  verdict: Verdict
  voters: number
  points: Record<string, number>
  firstPlaces: Record<string, number>
  /** (N−1) × votants. */
  maxPoints: number
  /**
   * Classement final (cadrage révision 3, Q4) : groupes d'ex æquo. Le gagnant est seul en tête,
   * même s'il a été départagé aux 1res places ; les autres suivent par total de points
   * décroissant, ex æquo dans l'ordre des options. Sans gagnant : groupes par points.
   */
  ranking: string[][]
}

export function computeRanking(options: string[], counters: RankCounters): RankingResult {
  const n = options.length
  const voters = counters[options[0]].reduce((s, x) => s + x, 0)
  const points: Record<string, number> = {}
  const firstPlaces: Record<string, number> = {}
  for (const o of options) {
    points[o] = counters[o].reduce((s, x, rank) => s + x * (n - 1 - rank), 0)
    firstPlaces[o] = counters[o][0]
  }
  const maxPoints = (n - 1) * voters
  const distinct = [...new Set(options.map((o) => points[o]))].sort((a, b) => b - a)
  const ranking = distinct.map((p) => options.filter((o) => points[o] === p))
  if (voters === 0) return { verdict: { kind: 'none' }, voters, points, firstPlaces, maxPoints, ranking }
  const best = ranking[0]
  const maxFirst = Math.max(...best.map((o) => firstPlaces[o]))
  const top = best.filter((o) => firstPlaces[o] === maxFirst)
  if (top.length !== 1)
    return { verdict: { kind: 'tie', options: top }, voters, points, firstPlaces, maxPoints, ranking }
  const winner = top[0]
  const others = ranking.map((g) => g.filter((o) => o !== winner)).filter((g) => g.length > 0)
  return {
    verdict: { kind: 'winner', option: winner },
    voters,
    points,
    firstPlaces,
    maxPoints,
    ranking: [[winner], ...others],
  }
}

// ---------------------------------------------------------------------------
// §4 Élimination (Baldwin, à partir des compteurs de duels)
// ---------------------------------------------------------------------------

/** Compteurs de duels : pairs[a][b] = nombre de votants qui placent a avant b. */
export type PairCounters = Record<string, Record<string, number>>

export function pairCountersFromBallots(options: string[], ballots: string[][]): PairCounters {
  const c: PairCounters = {}
  for (const a of options) {
    c[a] = {}
    for (const b of options) if (a !== b) c[a][b] = 0
  }
  for (const ballot of ballots)
    for (let i = 0; i < ballot.length; i++)
      for (let j = i + 1; j < ballot.length; j++) c[ballot[i]][ballot[j]]++
  return c
}

export interface EliminationRound {
  remaining: string[]
  points: Record<string, number>
  eliminated: string[]
}

export interface EliminationResult {
  verdict: Verdict
  voters: number
  rounds: EliminationRound[]
  /** Si le gagnant sort d'un duel final : son adversaire et le score du duel. */
  finalDuel?: { opponent: string; for: number; against: number }
}

export function computeElimination(options: string[], pairs: PairCounters): EliminationResult {
  const [a0, b0] = options
  const voters = pairs[a0][b0] + pairs[b0][a0]
  if (voters === 0) return { verdict: { kind: 'none' }, voters, rounds: [] }
  let remaining = [...options]
  const rounds: EliminationRound[] = []
  while (remaining.length > 1) {
    const points: Record<string, number> = {}
    for (const o of remaining) points[o] = remaining.reduce((s, x) => (x === o ? s : s + pairs[o][x]), 0)
    const min = Math.min(...remaining.map((o) => points[o]))
    let losers = remaining.filter((o) => points[o] === min)
    if (losers.length === remaining.length) {
      // Tout le monde à égalité (dont le duel final nul) : égalité, aucune option retenue.
      rounds.push({ remaining, points, eliminated: [] })
      return { verdict: { kind: 'tie', options: remaining }, voters, rounds }
    }
    if (losers.length === 2) {
      const [x, y] = losers
      if (pairs[x][y] > pairs[y][x]) losers = [y]
      else if (pairs[y][x] > pairs[x][y]) losers = [x]
      // duel nul : les deux sont éliminées ensemble
    }
    rounds.push({ remaining, points, eliminated: losers })
    const prev = remaining
    remaining = remaining.filter((o) => !losers.includes(o))
    if (remaining.length === 1 && prev.length === 2) {
      const winner = remaining[0]
      const opponent = losers[0]
      return {
        verdict: { kind: 'winner', option: winner },
        voters,
        rounds,
        finalDuel: { opponent, for: pairs[winner][opponent], against: pairs[opponent][winner] },
      }
    }
  }
  // Gagnant restant seul après une élimination groupée (pas de duel final) : texte à confirmer (§Q3).
  return { verdict: { kind: 'winner', option: remaining[0] }, voters, rounds }
}

/** Gagnant de Condorcet (bat chaque autre option en duel), s'il existe. */
export function condorcetWinner(options: string[], pairs: PairCounters): string | null {
  return options.find((a) => options.every((b) => a === b || pairs[a][b] > pairs[b][a])) ?? null
}
