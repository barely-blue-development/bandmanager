/** Bulletins du lot 6 (Mentions, Classer, Élimination) : type, consignes et messages. */
import type { Ballot, PreferenceSystem } from '@/lib/decision-systems'
import {
  MENTIONS_INSTRUCTION,
  mentionsMissingHint,
  rankingInstruction,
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
