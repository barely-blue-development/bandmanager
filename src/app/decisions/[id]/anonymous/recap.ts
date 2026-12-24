import type { LucideIcon } from 'lucide-react'

import { VOTE_CONFIG } from '@/lib/decisions'
import type { AnonymousDraft } from '@/lib/decision-participations'
import { AVAILABILITY_LABEL, optionLabel, type DecisionOption } from '@/lib/decision-systems'
import { mentionLabel, mentionOf, VOTE_ICONS, type Mention } from '../../decision-ui'

interface RecapRow {
  key: string
  label: string
  /** `null` : « Sans réponse ». */
  value: string | null
  icon?: LucideIcon
  /** Choisir : l'option est cochée, sans autre valeur. */
  chosen?: boolean
  /** Mentions : pastille de la mention, devant son libellé (spec Susan BAR-876 §2.6). */
  mention?: Mention
}

/**
 * Classer et Élimination : le récapitulatif est le classement lui-même, en liste numérotée
 * (spec Susan BAR-876 §3.4). `null` pour les autres systèmes.
 */
export function recapRanking(draft: AnonymousDraft, options: readonly DecisionOption[]): string[] | null {
  if (draft.system !== 'ranking' && draft.system !== 'elimination') return null
  const byId = new Map(options.map((o) => [o.id, o]))
  return draft.ranking.flatMap((id) => {
    const option = byId.get(id)
    return option ? [optionLabel(option)] : []
  })
}

/** Récapitulatif du bulletin (spec Susan BAR-409 §4.3) : toutes les lignes, « Sans réponse » comprises. */
export function recapRows(draft: AnonymousDraft, options: readonly DecisionOption[]): RecapRow[] {
  if (draft.system === 'approve_reject') {
    return draft.vote
      ? [{ key: 'vote', label: 'Ton choix', value: VOTE_CONFIG[draft.vote].label, icon: VOTE_ICONS[draft.vote] }]
      : []
  }
  if (draft.system === 'choice') {
    return options
      .filter((o) => draft.selected.includes(o.id))
      .map((o) => ({ key: o.id, label: optionLabel(o), value: null, chosen: true }))
  }
  if (draft.system === 'availability') {
    return options.map((o) => {
      const answer = draft.answers[o.id]
      return { key: o.id, label: optionLabel(o), value: answer ? AVAILABILITY_LABEL[answer] : null }
    })
  }
  if (draft.system === 'majority_judgment') {
    return options.map((o) => {
      const value = draft.mentions[o.id]
      return value === undefined
        ? { key: o.id, label: optionLabel(o), value: null }
        : { key: o.id, label: optionLabel(o), value: mentionLabel(value), mention: mentionOf(value) }
    })
  }
  // Classer et Élimination : pas de lignes, la feuille affiche `recapRanking` en liste numérotée.
  if (draft.system === 'ranking' || draft.system === 'elimination') return []
  return options.map((o) => {
    const rating = draft.ratings[o.id]
    return { key: o.id, label: optionLabel(o), value: rating ? `${rating}/5` : null }
  })
}
