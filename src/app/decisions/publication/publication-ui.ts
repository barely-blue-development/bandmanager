// Styles et libellés de l'écran de publication (maquettes Susan BAR-210 §4-5).
// Aucun nouveau token : emerald / amber / red / primary / muted, contrastes AA.
import { Ban, Check, Pencil, type LucideIcon } from 'lucide-react'

import { formatParis } from '@/lib/paris-time'
import type { ElementDisplayState, ElementVoteValue, PublicationState } from '@/lib/publications'

export const CHOICES: Array<{
  value: ElementVoteValue
  label: string
  /** Libellé visible sous 390 px, quand le libellé complet passerait sur 2 lignes (BAR-275). */
  shortLabel?: string
  icon: LucideIcon
  active: string
}> = [
  {
    value: 'ok',
    label: 'OK',
    icon: Check,
    // Blanc sur emerald-600 = 3,8:1 (exclu) : emerald-700 en clair (5,5:1), rappel de Susan.
    active:
      'border-emerald-700 bg-emerald-700 text-white dark:border-emerald-500 dark:bg-emerald-500 dark:text-emerald-950',
  },
  {
    value: 'change',
    label: 'À modifier',
    shortLabel: 'Modifier',
    icon: Pencil,
    active: 'border-amber-500 bg-amber-500 text-amber-950',
  },
  {
    value: 'veto',
    label: 'Veto',
    icon: Ban,
    active: 'border-red-600 bg-red-600 text-white dark:border-red-500 dark:bg-red-500 dark:text-red-950',
  },
]

export const STATE_STYLES: Record<ElementDisplayState, { border: string; badge: string; label: string }> = {
  to_vote: { border: 'border-l-border', badge: '', label: 'À voter' },
  in_progress: { border: 'border-l-border', badge: '', label: 'En cours' },
  validated: {
    border: 'border-l-emerald-600 dark:border-l-emerald-500',
    badge: 'border-transparent bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
    label: 'Validé',
  },
  to_revise: {
    border: 'border-l-amber-500',
    badge: 'border-transparent bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300',
    // Même terme que le bouton de vote et le parcours (§0) : « À modifier » (BAR-406).
    label: 'À modifier',
  },
  // BAR-465 : le fichier Drive a changé depuis l'envoi. Pas une demande de modification d'un
  // membre : libellé et icône propres (badge), mêmes couleurs ambre que « À modifier ».
  content_changed: {
    border: 'border-l-amber-500',
    badge: 'border-transparent bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-300',
    label: 'Fichier modifié',
  },
  blocked: {
    border: 'border-l-red-600 dark:border-l-red-500',
    badge: 'border-transparent bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
    label: 'Bloqué (veto)',
  },
  removed: { border: 'border-l-border', badge: '', label: 'Retiré' },
}

export const COMMENT_PROMPT: Record<Exclude<ElementVoteValue, 'ok'>, string> = {
  change: 'Qu’est-ce qui doit changer ?',
  veto: 'Pourquoi ce veto ?',
}

export const VOTE_WORD: Record<ElementVoteValue, string> = { ok: 'OK', change: 'À modifier', veto: 'Veto' }

/** « Publication prévue samedi 19 déc. à 18:00 » (heure de Paris). */
export function publicationDateLabel(iso: string): string {
  const d = new Date(iso)
  const weekday = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long' }).format(d)
  return `${weekday} ${formatParis(d, 'dayMonthTime')}`
}

/**
 * Verdict affiché : uniquement pour Prête / Bloquée / Fichier Drive modifié / Publié (état
 * serveur). `content_changed` (BAR-465) : comme un veto, il empêche de publier tant qu'une
 * nouvelle version n'est pas envoyée.
 */
export type PublicationOutcome = 'ready' | 'blocked' | 'content_changed' | 'published'

const OUTCOMES: ReadonlySet<PublicationState['state']> = new Set([
  'ready',
  'blocked',
  'content_changed',
  'published',
])

export function publicationOutcome(state: PublicationState['state']): PublicationOutcome | null {
  return OUTCOMES.has(state) ? (state as PublicationOutcome) : null
}

/**
 * BAR-465 : avertissement à l'auteur, après l'envoi, pour les fichiers dont Google ne donne
 * pas de révision (drive-media/check : `revision: 'indisponible'`). L'envoi n'est pas bloqué.
 */
export function noRevisionWarning(names: string[]): string {
  const files = names.map((n) => `« ${n || 'sans nom'} »`)
  const list = files.length > 1 ? `${files.slice(0, -1).join(', ')} et ${files[files.length - 1]}` : files[0]
  return `Drive ne permet pas de suivre les modifications de ${list} : ${
    files.length > 1 ? 's’ils changent' : 's’il change'
  } pendant la validation, le groupe ne sera pas prévenu.`
}

/** BAR-465 : message du verdict « Fichier Drive modifié » (mêmes mots que le refus de « publiée »). */
export function contentChangedMessage(count: number, isAuthor: boolean): string {
  const what = count > 1 ? `${count} fichiers Drive ont changé` : 'Le fichier Drive a changé'
  return `${what} depuis la validation : ${
    isAuthor ? 'renvoie' : 'l’auteur doit renvoyer'
  } une nouvelle version au vote.`
}
