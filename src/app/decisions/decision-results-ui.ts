/**
 * Verdict et détail des systèmes à options (lot 3, BAR-169) — textes des maquettes
 * BAR-167 §5.1. On **lit** le verdict, les gagnants et les ex æquo dans le résultat
 * figé par la base ; aucune règle de départage n'est appliquée ici.
 */
import type { DecisionResult } from '@/lib/decisions'
import {
  formatAverage,
  isBallotSystem,
  optionLabel,
  type DecisionOption,
  type OptionSystem,
  type OptionTally,
  type OptionsTally,
} from '@/lib/decision-systems'
import { ANONYMOUS_LABELS, approveRejectVerdict, type VerdictOutcome, type VerdictView } from './decision-ui'

/** Verdict d'un système à options, tel que figé par la base (contrat BAR-168). */
export type OptionsVerdict = 'selected' | 'tie' | 'no_result'

export interface ResultRow {
  optionId: string
  label: string
  /** Gagnante (« ✓ Retenu ») ou ex æquo (« ⚖️ Ex æquo ») ; null sinon ou pendant le vote. */
  status: 'winner' | 'tied' | null
  /** Valeur principale, à droite de la barre : « 4 dispo », « 3 voix », « 4,2/5 ». */
  value: string
  /** Sous-ligne : « 4 Oui · 0 Si besoin · 1 Non », « 5 notes · 2 × 5★ ». */
  detail: string | null
  /** Remplissage de la barre décorative, entre 0 et 1. */
  ratio: number
  /** Disponibilités : barre empilée Oui / Si besoin / Non (parts entre 0 et 1). */
  stack: { yes: number; maybe: number; no: number } | null
  /** Noter : moyenne (pour les mini-étoiles décoratives). */
  average: number | null
}

export interface OptionsResultView extends VerdictView {
  rows: ResultRow[]
}

function pluriel(n: number, singulier: string, plurielForme = `${singulier}s`): string {
  return `${n} ${n > 1 ? plurielForme : singulier}`
}

/** « A », « A et B », « A, B et C ». */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  return `${names.slice(0, -1).join(', ')} et ${names[names.length - 1]}`
}

/**
 * Libellé d'une ligne : l'option chargée, sinon la copie figée dans le décompte
 * (libellé et date copiés à la clôture, contrat BAR-168 §6).
 */
function labelOf(t: OptionTally, option: DecisionOption | undefined, withTime = true): string {
  return optionLabel(option ?? { label: t.label, date_at: t.date_at, position: t.position }, withTime)
}

function rowFor(
  system: OptionSystem,
  allowMultiple: boolean,
  t: OptionTally,
  option: DecisionOption | undefined,
  voters: number,
  status: ResultRow['status'],
  aggregateOnly = false
): ResultRow {
  const base = { optionId: t.option_id, label: labelOf(t, option), status, average: null, stack: null }
  if (system === 'availability' && aggregateOnly) {
    // Vote anonyme (BAR-410 §6) : seul le nombre de dispo est publié, pas la répartition.
    return { ...base, value: `${t.available} dispo`, detail: null, ratio: voters > 0 ? t.available / voters : 0 }
  }
  if (system === 'availability') {
    const answered = t.yes + t.maybe + t.no
    const denom = Math.max(voters, answered, 1)
    return {
      ...base,
      value: `${t.available} dispo`,
      detail: `${t.yes} Oui · ${t.maybe} Si besoin · ${t.no} Non`,
      ratio: t.available / denom,
      stack: { yes: t.yes / denom, maybe: t.maybe / denom, no: t.no / denom },
    }
  }
  if (system === 'choice') {
    return {
      ...base,
      value: allowMultiple ? `${t.votes} sur ${pluriel(voters, 'votant')}` : pluriel(t.votes, 'voix', 'voix'),
      detail: null,
      ratio: voters > 0 ? t.votes / voters : 0,
    }
  }
  const fives = t.fives > 0 ? ` · ${t.fives} × 5★` : ''
  return {
    ...base,
    value: t.count > 0 ? `${formatAverage(t.average)}/5` : 'Pas noté',
    detail: t.count > 0 ? `${pluriel(t.count, 'note')}${fives}` : null,
    ratio: t.average !== null ? t.average / 5 : 0,
    average: t.average,
  }
}

/**
 * Lignes du détail. Avec un résultat figé (`frozen`), l'option retenue ou les ex æquo
 * (`top_option_ids` de la base) passent en tête, les autres suivent dans l'ordre des
 * positions ; aucun classement n'est recalculé ici. Pendant le vote : ordre des options.
 */
export function resultRows(
  system: OptionSystem,
  allowMultiple: boolean,
  tallies: readonly OptionTally[],
  options: readonly DecisionOption[],
  voters: number,
  frozen?: { verdict: OptionsVerdict; top: readonly string[] },
  /** Vote anonyme : le décompte publié n'a que l'agrégat (pas de Oui / Si besoin / Non). */
  aggregateOnly = false
): ResultRow[] {
  const byId = new Map(options.map((o) => [o.id, o]))
  const top = frozen && frozen.verdict !== 'no_result' ? frozen.top : []
  const ordered = [
    ...top.map((id) => tallies.find((t) => t.option_id === id)).filter((t): t is OptionTally => !!t),
    ...tallies.filter((t) => !top.includes(t.option_id)),
  ]
  const topStatus: ResultRow['status'] = frozen?.verdict === 'tie' ? 'tied' : 'winner'
  return ordered.map((t) =>
    rowFor(system, allowMultiple, t, byId.get(t.option_id), voters, top.includes(t.option_id) ? topStatus : null, aggregateOnly)
  )
}

/**
 * Verdict figé d'un système à options → bandeau + détail (maquettes §5.1).
 * `verdict` et `top_option_ids` viennent de la base ; le texte ne fait que les citer.
 */
export function optionsVerdict(input: {
  system: OptionSystem
  allowMultiple: boolean
  verdict: OptionsVerdict
  tally: OptionsTally
  options: readonly DecisionOption[]
  voters: number
  /** Vote anonyme (lot 5) : agrégat seul, voir `resultRows`. */
  aggregateOnly?: boolean
}): OptionsResultView {
  const { system, allowMultiple, verdict, tally, options, voters, aggregateOnly = false } = input
  const byId = new Map(options.map((o) => [o.id, o]))
  const rows = resultRows(system, allowMultiple, tally.options, options, voters, { verdict, top: tally.top }, aggregateOnly)
  const top = tally.top
    .map((id) => tally.options.find((t) => t.option_id === id))
    .filter((t): t is OptionTally => !!t)
  // Dans le bandeau, une date se cite sans l'heure (« dim. 13 déc. »).
  const name = (t: OptionTally) => labelOf(t, byId.get(t.option_id), system !== 'availability')
  const nothing = system === 'availability' ? 'Aucune date retenue.' : 'Aucune option retenue.'

  if (verdict === 'no_result' || voters === 0 || top.length === 0) {
    if (voters > 0 && system === 'availability') {
      return { outcome: 'no_result', headline: 'Aucune date retenue', summary: 'Aucune date ne convient à personne.', rows }
    }
    if (voters > 0) return { outcome: 'no_result', headline: 'Aucun résultat', summary: nothing, rows }
    return { outcome: 'no_result', headline: 'Aucun vote', summary: 'Pas de résultat.', rows }
  }

  const first = top[0]
  if (verdict === 'tie') {
    let score: string
    if (system === 'availability') score = `${first.available}/${voters} dispo.`
    else if (system === 'choice') score = `${allowMultiple ? pluriel(first.votes, 'votant') : pluriel(first.votes, 'voix', 'voix')} chacun.`
    else score = `${formatAverage(first.average)}/5.`
    return {
      outcome: 'tie',
      headline: `Égalité : ${joinNames(top.map(name))}`,
      summary: `${score} ${nothing} À départager par une nouvelle version.`,
      rows,
    }
  }

  let summary: string
  if (system === 'availability') {
    // En anonyme, `maybe` n'est pas publié (BAR-410 §6) : la précision n'est jamais affichée,
    // même si un résultat la contenait.
    const maybe = aggregateOnly ? 0 : first.maybe
    summary = `${first.available}/${voters} dispo${maybe > 0 ? `, dont ${maybe} si besoin` : ''}`
  } else if (system === 'choice') {
    summary = allowMultiple
      ? `${pluriel(first.votes, 'votant')} sur ${voters} d'accord`
      : `${pluriel(first.votes, 'voix', 'voix')} sur ${voters}`
  } else {
    summary = `${formatAverage(first.average)}/5, ${pluriel(first.count, 'note')}`
  }
  return { outcome: 'selected', headline: `Retenu : ${name(first)}`, summary, rows }
}

/** Mention sous le bandeau (maquettes §5) : « 5 votants sur 6 membres ». */
export function votersLabel(voters: number, members: number): string {
  return `${pluriel(voters, 'votant')} sur ${pluriel(members, 'membre')}`
}

// --- « Comment le résultat est calculé ? » (maquettes §5.2, textes validés par Zoé) ---

export interface HowComputedText {
  title: string
  rule: string
  example: string
}

export const COMMON_RULE =
  'Le résultat est calculé à la clôture, sur les votes de la dernière version de la décision. Sans aucun vote, il n’y a pas de résultat.'

export function howComputed(system: OptionSystem, allowMultiple: boolean): HowComputedText {
  if (system === 'availability') {
    return {
      title: 'Disponibilités',
      rule:
        'Pour chaque date, on compte les personnes dispo (« Oui » ou « Si besoin »). La date qui en a le plus est retenue. À égalité, celle qui a le plus de « Oui » l’emporte. Si l’égalité persiste, aucune date n’est retenue. Une date où personne n’est dispo n’est jamais retenue.',
      example:
        'Exemple, 5 votants : sam. 12 → 3 Oui, 1 Si besoin, 1 Non (4 dispo) ; dim. 13 → 4 Oui, 1 Non (4 dispo) ; ven. 18 → 2 Oui, 3 Non (2 dispo). Sam. 12 et dim. 13 sont à égalité avec 4 dispo ; dim. 13 a plus de « Oui » (4 contre 3) : il est retenu.',
    }
  }
  if (system === 'choice' && allowMultiple) {
    return {
      title: 'Choisir une option (plusieurs réponses)',
      rule:
        'Chacun coche toutes les options qui lui conviennent. Celle qui est cochée par le plus de votants est retenue. En cas d’égalité en tête, aucune option n’est retenue.',
      example: 'Exemple, 5 votants : Noir coché par 4, Blanc par 3, Gris par 1 → Noir est retenu.',
    }
  }
  if (system === 'choice') {
    return {
      title: 'Choisir une option (une réponse)',
      rule:
        'Chacun choisit une option. Celle qui a le plus de voix est retenue. En cas d’égalité en tête, aucune option n’est retenue.',
      example: 'Exemple, 5 votants : Noir 3 voix, Blanc 2 voix → Noir est retenu.',
    }
  }
  return {
    title: 'Noter',
    rule:
      'Chacun note chaque option de 1 à 5 étoiles. On calcule la moyenne de chaque option ; la plus haute est retenue. À moyenne égale, celle qui a reçu le plus de 5 étoiles l’emporte. Si l’égalité persiste, aucune option n’est retenue.',
    example:
      'Exemple, 5 votants : Morceau A reçoit 5, 4, 4, 3, 5 → moyenne 4,2. Morceau B reçoit 5, 5, 3, 2, 4 → moyenne 3,8. Morceau A est retenu.',
  }
}

/**
 * Verdict court de la liste des décisions. Les options ne sont pas chargées dans la
 * liste : on cite l'issue figée par la base, le détail est sur la fiche.
 */
export function cardVerdict(result: Pick<DecisionResult, 'verdict' | 'tally' | 'vote_system'>): {
  outcome: VerdictOutcome
  headline: string
} {
  // Vote anonyme sous le seuil (lot 5) : « Sans résultat », jamais « Rejetée » ni « Aucun résultat ».
  if (result.verdict === 'withheld') return { outcome: 'withheld', headline: ANONYMOUS_LABELS.withheldBadge }
  if (!isBallotSystem(result.vote_system)) return approveRejectVerdict(result)
  if (result.verdict === 'selected') {
    return { outcome: 'selected', headline: result.vote_system === 'availability' ? 'Date retenue' : 'Option retenue' }
  }
  if (result.verdict === 'tie') return { outcome: 'tie', headline: 'Égalité' }
  // Lot 6, Mentions sous le seuil (B5, `rejected`) : « Aucun résultat » aussi (spec Susan §6).
  return { outcome: 'no_result', headline: 'Aucun résultat' }
}
