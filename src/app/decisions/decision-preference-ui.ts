/**
 * Lot 6 (BAR-879) : textes et lignes d'affichage de Mentions, Classer et Élimination.
 *
 * Fonctions pures, testées. Elles **lisent** le résultat figé par la base (`decision-preferences.ts`)
 * et le mettent en phrases, sans rien recalculer (C6-c) : verdict, gagnante, rangs, points, tours
 * et duels viennent du serveur. Textes : parcours de Zoé (BAR-875, rév. 5), spec de Susan
 * (BAR-876, rév. 6) et cadrage de Hugo (BAR-874, rév. 4), qui fait référence en cas d'écart.
 */
import type { DecisionVerdict } from '@/lib/decisions'
import {
  optionLabel,
  type DecisionOption,
  type MentionValue,
  type PreferenceSystem,
  type RankingSystem,
} from '@/lib/decision-systems'
import type {
  EliminationRound,
  EliminationTally,
  FrozenOption,
  MentionsTally,
  RankingTally,
} from '@/lib/decision-preferences'
import { joinNames, type HowComputedText } from './decision-results-ui'
import { ANONYMOUS_LABELS, MENTION_LABEL, MENTION_ORDER, MENTION_VALUE, mentionLabel, type VerdictView } from './decision-ui'

// --- Petits outils de texte ---

/**
 * Espace insécable (BAR-952) : un guillemet reste collé à son mot, et un nombre à son libellé et
 * à son unité. À 375 px, la ligne se coupait après un guillemet ouvrant, ou entre « Néon Bleu »
 * et « 1 pt ».
 */
const NBSP = '\u00a0'

/** « Passable » entre guillemets français, insécables à l'intérieur. */
function quoted(text: string): string {
  return `«${NBSP}${text}${NBSP}»`
}

function pluriel(n: number, singulier: string, plurielForme = `${singulier}s`): string {
  return `${n} ${n > 1 ? plurielForme : singulier}`
}

/** Rang au féminin (place, position, option) : « 1re », « 2e ». */
export function ordinalF(n: number): string {
  return n === 1 ? '1re' : `${n}e`
}

/** Rang au masculin (tour) : « 1er », « 2e ». */
export function ordinalM(n: number): string {
  return n === 1 ? '1er' : `${n}e`
}

/** « 11 pts », « 1 pt », « 0 pt ». `space` : insécable dans une ligne qui peut se couper. */
export function pointsValue(points: number, space = ' '): string {
  return `${points}${space}${points > 1 ? 'pts' : 'pt'}`
}

/** Verdict sans aucun vote (B6) : pas de résultat. */
const NO_VOTE: VerdictView = { outcome: 'no_result', headline: 'Aucun vote', summary: "Pas de résultat : personne n'a voté." }

/** Égalité finale (B6) : aucune option retenue, la liste des ex æquo est dans le titre. */
const TIE_SUMMARY = 'Aucune option retenue. À départager par une nouvelle version.'

/**
 * Vote anonyme clos sous le seuil (`withheld`, lot 5) : le décompte ne contient que
 * `{ system, voters }`. Rien à mettre en phrases ici ; le bandeau du lot 5 (`withheldVerdict`)
 * s'affiche à la place. Garde-fou : jamais « Retenu : option » ni « Aucun vote ».
 */
const WITHHELD: VerdictView = { outcome: 'withheld', headline: ANONYMOUS_LABELS.withheldHeadline, summary: '' }

/** Libellé figé à la clôture, ou celui de l'option chargée. */
function nameOf(option: FrozenOption | undefined, loaded: DecisionOption | undefined): string {
  if (loaded) return optionLabel(loaded)
  if (!option) return 'Option'
  return optionLabel({ label: option.label, date_at: option.date_at, position: option.position })
}

function namer(frozen: readonly FrozenOption[], options: readonly DecisionOption[]) {
  const frozenById = new Map(frozen.map((o) => [o.option_id, o]))
  const loadedById = new Map(options.map((o) => [o.id, o]))
  return (id: string) => nameOf(frozenById.get(id), loadedById.get(id))
}

/** Rangs partagés par plusieurs lignes (ex æquo). */
function sharedRanks(rows: readonly { rank: number | null }[]): Set<number> {
  const seen = new Map<number, number>()
  for (const r of rows) if (r.rank !== null) seen.set(r.rank, (seen.get(r.rank) ?? 0) + 1)
  return new Set([...seen].filter(([, n]) => n > 1).map(([rank]) => rank))
}

export type ResultStatus = 'winner' | 'tied' | null

// --- Mentions ---

export interface MentionResultRow {
  optionId: string
  label: string
  /** Rang de la base ; `null` quand aucune option n'est retenue sous le seuil (B5) : pas de rang 1. */
  rank: number | null
  status: ResultStatus
  majority: MentionValue | null
  /** Votants par mention, indice = valeur (0 À rejeter … 5 Très bien). */
  profile: number[]
  /** Texte équivalent du profil : « Très bien 1 · Bien 2 · Passable 1 » (mentions à 0 omises). */
  profileText: string
}

export interface MentionsResultView {
  view: VerdictView
  rows: MentionResultRow[]
  voters: number
}

/** « Très bien 1 · Bien 2 · Assez bien 1 · Passable 1 », de la meilleure à la moins bonne. */
export function profileText(profile: readonly number[]): string {
  return MENTION_ORDER.map((m) => ({ label: MENTION_LABEL[m], n: profile[MENTION_VALUE[m]] ?? 0 }))
    .filter((x) => x.n > 0)
    .map((x) => `${x.label} ${x.n}`)
    .join(' · ')
}

function supportSentence(support: number, voters: number, mention: MentionValue): string {
  const verb = support > 1 ? 'la jugent' : 'la juge'
  const head = `${pluriel(support, 'votant')} sur ${voters} ${verb}`
  // « Très bien ou mieux » n'a pas de sens : rien n'est au-dessus.
  return mention === 5 ? `${head} Très bien.` : `${head} ${mentionLabel(mention)} ou mieux.`
}

/**
 * Verdict et détail de Mentions (parcours §5.1, cadrage §2 et B5). Le seuil « Passable » est
 * contrôlé par la base avant le départage : sous le seuil, aucune option n'est nommée.
 */
export function mentionsResult(input: {
  verdict: DecisionVerdict
  tally: MentionsTally
  options: readonly DecisionOption[]
}): MentionsResultView {
  const { verdict, tally, options } = input
  if (verdict === 'withheld') return { view: WITHHELD, rows: [], voters: tally.voters }
  const name = namer(tally.options, options)
  const voters = tally.voters
  const rejected = verdict === 'rejected'
  const shared = sharedRanks(tally.options)
  const rows: MentionResultRow[] = tally.options.map((o) => ({
    optionId: o.option_id,
    label: name(o.option_id),
    // B5 : « sans rang 1 », aucune carte n'est marquée en tête (parcours §5.1).
    rank: rejected ? null : o.rank,
    status:
      verdict === 'selected' && tally.top.includes(o.option_id)
        ? 'winner'
        : !rejected && o.rank !== null && shared.has(o.rank)
          ? 'tied'
          : null,
    majority: o.majority,
    profile: o.profile,
    profileText: profileText(o.profile),
  }))

  if (verdict === 'no_result' || voters === 0) return { view: NO_VOTE, rows: [], voters }

  if (rejected) {
    const best = tally.bestMention ?? 1
    return {
      view: {
        outcome: 'rejected',
        headline: 'Aucune option retenue',
        summary: `Aucune option n'obtient ${quoted('Passable')} ou mieux (meilleure mention : ${quoted(mentionLabel(best))}).`,
      },
      rows,
      voters,
    }
  }

  const mention = tally.bestMention
  if (verdict === 'tie') {
    const names = joinNames(tally.top.map(name))
    const suffix = mention !== null ? ` (mention ${quoted(mentionLabel(mention))})` : ''
    return { view: { outcome: 'tie', headline: `Égalité entre ${names}${suffix} — à départager`, summary: TIE_SUMMARY }, rows, voters }
  }

  const winnerId = tally.top[0]
  const winner = tally.options.find((o) => o.option_id === winnerId)
  const majority = winner?.majority ?? mention
  const parts: string[] = []
  if (majority !== null && majority !== undefined) {
    parts.push(`Mention majoritaire : ${mentionLabel(majority)}.`)
    if (tally.winnerSupport !== null) parts.push(supportSentence(tally.winnerSupport, voters, majority))
    // Départage (cadrage §2) : d'autres options avaient la même mention majoritaire.
    const others = tally.options.filter((o) => o.option_id !== winnerId && o.majority === majority)
    if (others.length > 0) {
      const m = mentionLabel(majority)
      parts.push(
        `À égalité avec ${joinNames(others.map((o) => name(o.option_id)))} sur ${quoted(m)}, départagé en retirant une mention ${quoted(m)} à chacune.`
      )
    }
  }
  return {
    view: { outcome: 'selected', headline: `Retenu : ${winnerId ? name(winnerId) : 'option'}`, summary: parts.join(' ') },
    rows,
    voters,
  }
}

// --- Classer ---

export interface RankingResultRow {
  optionId: string
  label: string
  rank: number | null
  status: ResultStatus
  points: number
  /** Remplissage de la barre : points / maximum possible. */
  ratio: number
  /** « 11 pts ». */
  value: string
  /** « 1re place pour 2 votants » : nominatif seulement (C6-a), et seulement à partir de 1. */
  firstPlacesLine: string | null
  /** Lecture d'écran : « 2e ex æquo, B, 4 points ». */
  srLabel: string
}

export interface RankingResultView {
  view: VerdictView
  rows: RankingResultRow[]
}

/**
 * Verdict et « Classement du groupe » (parcours §5.2, cadrage §3). En anonyme (C6-a), le nombre
 * de 1res places n'apparaît que dans le résumé, et seulement si le départage a servi.
 */
export function rankingResult(input: {
  verdict: DecisionVerdict
  tally: RankingTally
  options: readonly DecisionOption[]
  anonymous: boolean
}): RankingResultView {
  const { verdict, tally, options, anonymous } = input
  if (verdict === 'withheld') return { view: WITHHELD, rows: [] }
  const name = namer(tally.options, options)
  const shared = sharedRanks(tally.options)
  const rows: RankingResultRow[] = tally.options.map((o) => {
    const tied = o.rank !== null && shared.has(o.rank)
    const label = name(o.option_id)
    const rankText = o.rank !== null ? `${ordinalF(o.rank)}${tied ? ' ex æquo' : ''}, ` : ''
    return {
      optionId: o.option_id,
      label,
      rank: o.rank,
      status: verdict === 'selected' && tally.top.includes(o.option_id) ? 'winner' : tied ? 'tied' : null,
      points: o.points,
      ratio: tally.maxPoints > 0 ? o.points / tally.maxPoints : 0,
      value: pointsValue(o.points),
      firstPlacesLine:
        !anonymous && o.firstPlaces !== null && o.firstPlaces >= 1 ? `1re place pour ${pluriel(o.firstPlaces, 'votant')}` : null,
      srLabel: `${rankText}${label}, ${pluriel(o.points, 'point')}`,
    }
  })

  if (verdict === 'no_result' || tally.voters === 0) return { view: NO_VOTE, rows: [] }

  const top = tally.top.map((id) => tally.options.find((o) => o.option_id === id)).filter((o) => !!o)
  if (verdict === 'tie') {
    const points = top[0]?.points ?? 0
    return {
      view: {
        outcome: 'tie',
        headline: `Égalité entre ${joinNames(top.map((o) => name(o.option_id)))} (${pluriel(points, 'point')}) — à départager`,
        summary: TIE_SUMMARY,
      },
      rows,
    }
  }

  const winner = top[0]
  if (!winner) return { view: NO_VOTE, rows }
  const score = `${pluriel(winner.points, 'point')} sur ${tally.maxPoints} possibles`
  let summary: string
  const tiedOnPoints = tally.options.filter((o) => o.option_id !== winner.option_id && o.points === winner.points)
  if (tally.firstPlacesTiebreak && tiedOnPoints.length > 0 && winner.firstPlaces !== null) {
    // Publié dans les deux modes : seulement pour les options à égalité en tête (L6-10).
    const theirs = tiedOnPoints.filter((o) => o.firstPlaces !== null)
    let against = ''
    if (theirs.length === 1) against = ` : ${winner.firstPlaces} contre ${theirs[0].firstPlaces}`
    else if (theirs.length > 1 && theirs.every((o) => o.firstPlaces === theirs[0].firstPlaces)) {
      // « 2 contre 1 chacune » plutôt que « 2 contre 1 et 1 ».
      against = ` : ${winner.firstPlaces} contre ${theirs[0].firstPlaces} chacune`
    } else if (theirs.length > 1) {
      against = ` : ${winner.firstPlaces} contre ${joinNames(theirs.map((o) => `${o.firstPlaces} pour ${name(o.option_id)}`))}`
    }
    summary = `${score}. À égalité avec ${joinNames(tiedOnPoints.map((o) => name(o.option_id)))}, départagé par les 1res places${against}.`
  } else if (!anonymous && winner.firstPlaces !== null && winner.firstPlaces >= 1) {
    summary = `${score} · 1re place pour ${pluriel(winner.firstPlaces, 'votant')} sur ${tally.voters}.`
  } else {
    summary = `${score}.`
  }
  return { view: { outcome: 'selected', headline: `Retenu : ${name(winner.option_id)}`, summary }, rows }
}

/** « Copier l'ordre » : « 1. A, 2. B (ex æquo), 2. C (ex æquo), 4. D ». */
export function rankingOrderText(rows: readonly Pick<RankingResultRow, 'rank' | 'label' | 'status'>[]): string {
  const shared = sharedRanks(rows)
  return rows
    .map((r, i) => `${r.rank ?? i + 1}. ${r.label}${r.rank !== null && shared.has(r.rank) ? ' (ex æquo)' : ''}`)
    .join(', ')
}

// --- Élimination ---

export interface EliminationRoundRow {
  optionId: string
  label: string
  points: number
  /** Points / maximum du tour : votants × (options en course − 1). */
  ratio: number
  /** « 6 pts », ou le nombre de votants pour un tour à deux (duel). */
  value: string
  /** Éliminée à ce tour (pas la perdante du duel final, qui « perd » simplement le duel). */
  eliminated: boolean
  status: ResultStatus
}

export interface EliminationRoundView {
  round: number
  isLast: boolean
  /** Titre replié : « Tour 2 · C est éliminée », « Tour 3 · A l'emporte », « Tour 3 · égalité ». */
  title: string
  /** Titre déplié : « Tour 2 · 3 options » (le dernier tour garde son titre). */
  expandedTitle: string
  /** Points du tour sur une ligne : « A 6 · B 5 · C 4 pts », coupée seulement après un « · ». */
  pointsLine: string
  /** Nom accessible de l'en-tête, chiffre du tour en premier. */
  accessibleName: string
  rows: EliminationRoundRow[]
  /** Égalité pour la dernière place (motif de la base). */
  tieBreak: string | null
  /** Duel final : « 3 votants sur 5 la préfèrent à B » (parcours §5.3, spec §6.3). */
  duelLine: string | null
}

export interface EliminationResultView {
  view: VerdictView
  /** Du dernier tour au premier (spec §6.3). */
  rounds: EliminationRoundView[]
}

/** « 3 votants sur 5 la préfèrent à B » : des votants, jamais des « voix » (C6-b). */
function preferSentence(support: number, voters: number, opponent: string): string {
  return `${pluriel(support, 'votant')} sur ${voters} ${support > 1 ? 'la préfèrent' : 'la préfère'} à ${opponent}`
}

function eliminatedPhrase(names: string[]): string {
  return names.length > 1 ? `${joinNames(names)} sont éliminées` : `${names[0] ?? ''} est éliminée`
}

function roundView(
  r: EliminationRound,
  isLast: boolean,
  tally: EliminationTally,
  verdict: DecisionVerdict,
  name: (id: string) => string
): EliminationRoundView {
  const voters = tally.voters
  const remaining = r.points.length
  const duelRound = remaining === 2
  const max = voters * Math.max(remaining - 1, 1)
  const ordered = [...r.points].sort((a, b) => b.points - a.points)
  const winnerId = verdict === 'selected' ? tally.top[0] : null
  const rows: EliminationRoundRow[] = ordered.map((p) => {
    // Duel final : la perdante n'est pas marquée « Éliminée », le tour se lit en votants (spec §6.3).
    const eliminated = r.reason !== 'final_duel' && r.eliminated.includes(p.optionId)
    return {
      optionId: p.optionId,
      label: name(p.optionId),
      points: p.points,
      ratio: max > 0 ? p.points / max : 0,
      value: duelRound ? String(p.points) : pointsValue(p.points),
      eliminated,
      status: isLast && p.optionId === winnerId ? 'winner' : r.reason === 'tie' ? 'tied' : null,
    }
  })

  // Insécables : le nombre reste avec son libellé et avec « pt(s) », et « · » ne commence jamais
  // une ligne. Seul le dernier nombre porte l'unité ; aucune en duel (des votants).
  const pointsLine = ordered
    .map((p, i) => `${name(p.optionId)}${NBSP}${!duelRound && i === ordered.length - 1 ? pointsValue(p.points, NBSP) : p.points}`)
    .join(`${NBSP}· `)
  const spoken = ordered
    .map((p, i) => `${name(p.optionId)} ${i === 0 ? (duelRound ? pluriel(p.points, 'votant') : pluriel(p.points, 'point')) : p.points}`)
    .join(', ')

  let title: string
  let duelLine: string | null = null
  const eliminatedNames = r.eliminated.map(name)
  if (r.reason === 'tie') {
    title = `Tour ${r.round} · égalité`
  } else if (r.reason === 'final_duel' && tally.finalDuel) {
    title = `Tour ${r.round} · ${name(tally.finalDuel.optionId)} l'emporte`
    duelLine = preferSentence(tally.finalDuel.for, voters, name(tally.finalDuel.opponentId))
  } else {
    title = `Tour ${r.round} · ${eliminatedPhrase(eliminatedNames)}`
  }

  let tieBreak: string | null = null
  if (r.reason === 'lost_duel' && r.duel) {
    const loser = r.eliminated[0]
    const other = r.duel.find((d) => d.optionId !== loser)
    if (loser && other) tieBreak = `Égalité pour la dernière place : ${name(loser)} perd son duel contre ${name(other.optionId)}.`
  } else if (r.reason === 'tied_duel' || r.reason === 'tied_several') {
    tieBreak = `Égalité pour la dernière place : ${joinNames(eliminatedNames)} sont éliminées ensemble.`
  }

  const expandedTitle = isLast ? title : `Tour ${r.round} · ${pluriel(remaining, 'option')}`
  const summaryForName = title.replace(`Tour ${r.round} · `, '')
  return {
    round: r.round,
    isLast,
    title,
    expandedTitle,
    pointsLine,
    accessibleName: `Tour ${r.round}, ${summaryForName}. ${spoken}.`,
    rows,
    tieBreak,
    duelLine,
  }
}

/**
 * Verdict et frise d'Élimination (parcours §5.3, cadrage §4 et B1). Des points à chaque tour,
 * jamais de « voix » ni de report (C6-b). La phrase du verdict sans duel final est construite à
 * partir des données de la base (tour, options éliminées, motif).
 */
export function eliminationResult(input: {
  verdict: DecisionVerdict
  tally: EliminationTally
  options: readonly DecisionOption[]
}): EliminationResultView {
  const { verdict, tally, options } = input
  if (verdict === 'withheld') return { view: WITHHELD, rounds: [] }
  const name = namer(tally.options, options)
  if (verdict === 'no_result' || tally.voters === 0 || tally.rounds.length === 0) return { view: NO_VOTE, rounds: [] }

  const lastRound = tally.rounds[tally.rounds.length - 1]
  const rounds = tally.rounds.map((r) => roundView(r, r === lastRound, tally, verdict, name)).reverse()

  if (verdict === 'tie') {
    return {
      view: {
        outcome: 'tie',
        headline: `Égalité entre ${joinNames(tally.top.map(name))} au dernier tour — à départager`,
        summary: TIE_SUMMARY,
      },
      rounds,
    }
  }

  const winnerId = tally.top[0]
  const round = tally.finalRound ?? lastRound.round
  const headline = `Retenu : ${winnerId ? name(winnerId) : 'option'} au ${ordinalM(round)} tour`
  let summary: string
  if (tally.finalDuel) {
    summary = `${preferSentence(tally.finalDuel.for, tally.voters, name(tally.finalDuel.opponentId))}.`
  } else {
    // Élimination groupée qui laisse une seule option (cadrage §4, rév. 3).
    summary = `${joinNames(lastRound.eliminated.map(name))}, à égalité pour la dernière place, sont éliminées ensemble.`
  }
  return { view: { outcome: 'selected', headline, summary }, rounds }
}

// --- « Comment le résultat est calculé ? » (parcours §5.6, rév. 5) ---

export const PREFERENCE_HOW_COMPUTED: Record<PreferenceSystem, HowComputedText> = {
  majority_judgment: {
    title: 'Mentions',
    rule:
      'Chacun donne une mention à chaque option. La mention majoritaire d’une option est la meilleure mention que plus de la moitié des votants lui donnent, ou mieux. Si aucune option n’a pour mention majoritaire «\u00a0Passable\u00a0» ou mieux, aucune n’est retenue. Sinon, l’option qui a la meilleure mention majoritaire est retenue ; si plusieurs options sont à égalité, on retire à chacune une mention égale à leur mention majoritaire, puis on recommence jusqu’à ce qu’elles se séparent.',
    example:
      'Exemple, 5 votants : A reçoit Très bien, Bien, Bien, Passable, À rejeter : 3 votants lui donnent Bien ou mieux, sa mention est Bien. B reçoit Très bien, Très bien, Bien, Assez bien, Insuffisant : Bien aussi. C : Bien, Assez bien, Assez bien, Passable, Passable, sa mention est Assez bien. A et B sont à égalité sur Bien : on retire un Bien à chacune. Il reste à A Très bien, Bien, Passable, À rejeter : Passable. Il reste à B Très bien, Très bien, Assez bien, Insuffisant : Assez bien. B est retenue.',
  },
  ranking: {
    title: 'Classer',
    rule:
      'Chacun range toutes les options. Chaque place rapporte des points : avec 4 options, la 1re place vaut 3 points, la 2e 2, la 3e 1 et la dernière 0. L’option qui totalise le plus de points est retenue. À égalité en tête, c’est celle qui a le plus de 1res places. L’ordre du groupe suit les totaux ; en dessous de la 1re place, des options à égalité de points partagent le même rang.',
    example:
      'Exemple, 5 votants, 4 morceaux : A totalise 11 points sur 15 possibles, B 10, C 8, D 1. A est retenue, et l’ordre du groupe est A, B, C, D.',
  },
  elimination: {
    title: 'Élimination',
    rule:
      'Chacun range toutes les options. À chaque tour, on compte les points comme dans Classer, mais seulement entre les options encore en course, et celle qui en a le moins est éliminée. Au dernier tour, il reste deux options : la gagnante est celle que la majorité des votants place devant l’autre. Si deux options sont à égalité pour la dernière place, on élimine celle que la majorité place derrière l’autre ; si elles sont encore à égalité, ou si trois options ou plus sont à égalité, elles sont éliminées ensemble. Si cela éliminait toutes les options restantes, il y a égalité et aucune n’est retenue.',
    example:
      'Exemple, mêmes 5 votants : tour 1, A 11, B 10, C 8, D 1 → D est éliminée. Tour 2, entre A, B et C (2, 1 et 0 points) : A 6, B 5, C 4 → C est éliminée. Tour 3 : 3 votants sur 5 placent A devant B → A l’emporte.',
  },
}

// --- Bulletins (parcours §2 et §3, spec §2 et §3) ---

export const MENTIONS_INSTRUCTION = 'Donne une mention à chaque option, puis valide ton vote.'

/** Consigne de Classer ; Élimination ajoute une 2e ligne (même bulletin, B2). */
export function rankingInstruction(system: RankingSystem): string[] {
  const first = 'Touche les options dans ton ordre de préférence, puis ajuste avec ↑ ↓.'
  return system === 'elimination'
    ? [first, 'Classe-les toutes : à chaque tour, ton classement compte entre les options qui restent.']
    : [first]
}

/** Message sous « Valider mon vote » quand le classement est incomplet. */
export function rankingMissingHint(missing: number): string {
  return `Classe toutes les options pour valider (il en reste ${missing}).`
}

/** Message sous « Valider mon vote » quand des mentions manquent. */
export function mentionsMissingHint(missing: number): string {
  return `Il manque une mention pour ${pluriel(missing, 'option')}.`
}

/** Récapitulatif court d'un classement : les 3 premières, puis « + 5 autres ». */
export function rankingSummary(ranking: readonly string[], labelOf: (id: string) => string, limit = 3): { shown: string; more: number } {
  const shown = ranking
    .slice(0, limit)
    .map((id, i) => `${i + 1}. ${labelOf(id)}`)
    .join(' · ')
  return { shown, more: Math.max(0, ranking.length - limit) }
}

/** Classement complet sur une ligne : « 1. B · 2. A · 3. C · 4. D ». */
export function rankingLine(ranking: readonly string[], labelOf: (id: string) => string): string {
  return ranking.map((id, i) => `${i + 1}. ${labelOf(id)}`).join(' · ')
}

/** Mentions d'un bulletin sur une ligne, de la meilleure à la moins bonne : « B Très bien · A Bien ». */
export function mentionsLine(
  mentions: Readonly<Record<string, MentionValue>>,
  options: readonly Pick<DecisionOption, 'id' | 'position' | 'label' | 'date_at'>[]
): string {
  return options
    .filter((o) => mentions[o.id] !== undefined)
    .sort((a, b) => mentions[b.id] - mentions[a.id] || a.position - b.position)
    .map((o) => `${optionLabel(o)} ${mentionLabel(mentions[o.id])}`)
    .join(' · ')
}
