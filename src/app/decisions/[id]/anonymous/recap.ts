import type { LucideIcon } from 'lucide-react'

import { VOTE_CONFIG } from '@/lib/decisions'
import type { AnonymousDraft } from '@/lib/decision-participations'
import { AVAILABILITY_LABEL, optionLabel, type DecisionOption } from '@/lib/decision-systems'
import { VOTE_ICONS } from '../../decision-ui'

interface RecapRow {
  key: string
  label: string
  /** `null` : « Sans réponse ». */
  value: string | null
  icon?: LucideIcon
  /** Choisir : l'option est cochée, sans autre valeur. */
  chosen?: boolean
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
  return options.map((o) => {
    const rating = draft.ratings[o.id]
    return { key: o.id, label: optionLabel(o), value: rating ? `${rating}/5` : null }
  })
}
