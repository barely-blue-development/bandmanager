import { Calendar, Film, FileText, Image, Minus, Smartphone, ThumbsDown, ThumbsUp, ToggleLeft } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { differenceInHours, format, parseISO } from 'date-fns'
import { fr } from 'date-fns/locale'

import type { DecisionTemplateType, DecisionVoteValue } from '@/lib/decisions'

/** Ordre d'affichage des boutons de vote (BAR-104 : système inchangé). */
export const VOTE_ORDER: DecisionVoteValue[] = ['approve', 'abstain', 'reject']

export const TEMPLATE_ICONS: Record<DecisionTemplateType, LucideIcon> = {
  story: Smartphone,
  post: Image,
  reel: Film,
  date: Calendar,
  binary: ToggleLeft,
  google_drive: FileText,
}

/** Couleur d'icône du type (pastille `Badge variant="outline"`, pas de fond saturé). */
export const TEMPLATE_ICON_COLOR: Record<DecisionTemplateType, string> = {
  story: 'text-pink-600 dark:text-pink-400',
  post: 'text-blue-600 dark:text-blue-400',
  reel: 'text-purple-600 dark:text-purple-400',
  date: 'text-green-700 dark:text-green-400',
  binary: 'text-amber-700 dark:text-amber-400',
  google_drive: 'text-teal-700 dark:text-teal-400',
}

export const VOTE_ICONS: Record<DecisionVoteValue, LucideIcon> = {
  approve: ThumbsUp,
  abstain: Minus,
  reject: ThumbsDown,
}

/** Paires clair/sombre (contraste AA) — spécification visuelle de Susan, BAR-104 §2. */
export const VOTE_STYLES: Record<DecisionVoteValue, { text: string; selected: string; bar: string }> = {
  approve: {
    text: 'text-emerald-700 dark:text-emerald-400',
    selected:
      'border-emerald-600 bg-emerald-50 text-emerald-700 hover:bg-emerald-50 dark:border-emerald-500 dark:bg-emerald-500/15 dark:text-emerald-400 dark:hover:bg-emerald-500/15',
    bar: 'bg-emerald-600 dark:bg-emerald-500',
  },
  reject: {
    text: 'text-red-700 dark:text-red-400',
    selected:
      'border-red-600 bg-red-50 text-red-700 hover:bg-red-50 dark:border-red-500 dark:bg-red-500/15 dark:text-red-400 dark:hover:bg-red-500/15',
    bar: 'bg-red-600 dark:bg-red-500',
  },
  abstain: {
    text: 'text-foreground',
    selected: 'border-foreground/40 bg-muted text-foreground hover:bg-muted',
    bar: 'bg-muted-foreground/40',
  },
}

/**
 * L'échéance d'une décision est un instant (date + heure), pas une date calendaire de concert :
 * on l'affiche dans le fuseau du navigateur.
 */
export function formatDeadline(iso: string | null, pattern = "d MMM yyyy 'à' HH'h'mm"): string | null {
  if (!iso) return null
  try {
    return format(parseISO(iso), pattern, { locale: fr })
  } catch {
    return null
  }
}

export function formatShortDate(iso: string): string {
  try {
    return format(parseISO(iso), 'd MMM yyyy', { locale: fr })
  } catch {
    return iso
  }
}

/** Échéance dans moins de 48 h (et pas encore passée) : bandeau ambre. */
export function isDeadlineSoon(iso: string | null, now: Date = new Date()): boolean {
  if (!iso) return false
  try {
    const hours = differenceInHours(parseISO(iso), now)
    return hours >= 0 && hours < 48
  } catch {
    return false
  }
}

export function initials(name: string): string {
  return (name.trim()[0] ?? '?').toUpperCase()
}
