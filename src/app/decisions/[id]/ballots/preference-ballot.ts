/** Bulletins du lot 6 (Mentions, Classer, Élimination) : type, consignes et messages. */
import { optionLabel, type Ballot, type DecisionOption, type PreferenceSystem } from '@/lib/decision-systems'
import {
  MENTIONS_INSTRUCTION,
  mentionsLine,
  mentionsMissingHint,
  rankingInstruction,
  rankingLine,
  rankingMissingHint,
} from '../../decision-preference-ui'

/** Bulletin d'un système du lot 6 : Mentions, Classer ou Élimination. */
export type PreferenceBallot = Extract<Ballot, { system: PreferenceSystem }>

export function isPreferenceBallot(ballot: { system: string }): ballot is PreferenceBallot {
  return ballot.system === 'majority_judgment' || ballot.system === 'ranking' || ballot.system === 'elimination'
}

/** Consigne sous le titre, identique dans les deux modes (spec Susan §2.1 et §3.1). */
export function preferenceInstruction(system: PreferenceSystem): string[] {
  return system === 'majority_judgment' ? [MENTIONS_INSTRUCTION] : rankingInstruction(system)
}

/** Message sous « Valider mon vote » après un tap sur un bulletin incomplet (B3). */
export function preferenceMissingHint(ballot: PreferenceBallot, optionIds: readonly string[]): string {
  if (ballot.system === 'majority_judgment') {
    return mentionsMissingHint(optionIds.filter((id) => ballot.mentions[id] === undefined).length)
  }
  return rankingMissingHint(optionIds.filter((id) => !ballot.ranking.includes(id)).length)
}

/**
 * Bulletin sur une ligne : « 1. B · 2. A · 3. C » (classement) ou « B Très bien · A Bien »
 * (mentions). Sert à « Vote clos — ton vote : … » et à « Voir le vote de chacun ».
 */
export function preferenceBallotLine(ballot: PreferenceBallot, options: readonly DecisionOption[]): string {
  if (ballot.system === 'majority_judgment') return mentionsLine(ballot.mentions, options)
  const byId = new Map(options.map((o) => [o.id, o]))
  const known = ballot.ranking.filter((id) => byId.has(id))
  return rankingLine(known, (id) => optionLabel(byId.get(id)!))
}
