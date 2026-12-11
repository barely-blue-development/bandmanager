import {
  Calendar,
  CircleCheck,
  CircleDashed,
  CircleX,
  Film,
  FileText,
  Image,
  Minus,
  Smartphone,
  ThumbsDown,
  ThumbsUp,
  ToggleLeft,
  Trophy,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { formatDistanceStrict, parseISO } from 'date-fns'
import { fr } from 'date-fns/locale'

import {
  isDecisionDeadlineReached,
  type DecisionCloseReason,
  type DecisionResult,
  type DecisionTemplateType,
  type DecisionVoteValue,
} from '@/lib/decisions'
import { formatParis, type ParisDateStyle } from '@/lib/paris-time'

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
 * L'échéance d'une décision (comme la date proposée ou la date de publication) est un
 * instant : on l'affiche à l'heure de Paris, celle de la saisie, quel que soit le fuseau
 * du navigateur (BAR-35).
 */
export function formatDeadline(iso: string | null, style: ParisDateStyle = 'dateTime'): string | null {
  if (!iso) return null
  try {
    return formatParis(parseISO(iso), style)
  } catch {
    return null
  }
}

export function formatShortDate(iso: string): string {
  try {
    return formatParis(parseISO(iso), 'date')
  } catch {
    return iso
  }
}

const DEADLINE_SOON_MS = 48 * 60 * 60 * 1000

/**
 * Échéance dans moins de 48 h et pas encore atteinte : bandeau ambre.
 * Comparaison d'instants en millisecondes (indépendante du fuseau et des changements d'heure) ;
 * `differenceInHours` tronquait vers 0 et gardait le bandeau jusqu'à 59 min après l'échéance (BAR-112).
 */
export function isDeadlineSoon(iso: string | null, now: Date = new Date()): boolean {
  if (!iso) return false
  const remaining = parseISO(iso).getTime() - now.getTime()
  // NaN (date invalide) rend les deux comparaisons fausses.
  return remaining > 0 && remaining < DEADLINE_SOON_MS
}

/**
 * Échéance atteinte : la base refuse alors tout vote (`decision_deadline_passed`) même si la
 * décision n'est pas close. Comparaison d'instants, comme la base (`now() > deadline`) (BAR-136).
 */
export const isDeadlinePassed = isDecisionDeadlineReached

export function initials(name: string): string {
  return (name.trim()[0] ?? '?').toUpperCase()
}

/** « il y a 5 minutes » : date relative d'un instant (brouillon modifié…). */
export function formatRelative(iso: string, now: Date = new Date()): string {
  const date = parseISO(iso)
  if (Number.isNaN(date.getTime())) return ''
  if (now.getTime() - date.getTime() < 60 * 1000) return "à l'instant"
  return formatDistanceStrict(date, now, { addSuffix: true, locale: fr })
}

// --- Verdict (BAR-141) ---

/**
 * Forme générique d'un verdict affiché (spec Susan BAR-139 §2) : `selected` et
 * `no_result` serviront aux systèmes des lots 3 et 6.
 */
export type VerdictOutcome = 'adopted' | 'rejected' | 'selected' | 'no_result'

export interface VerdictView {
  outcome: VerdictOutcome
  headline: string
  summary: string
}

function pluriel(n: number, singulier: string, plurielForme = `${singulier}s`): string {
  return `${n} ${n > 1 ? plurielForme : singulier}`
}

/**
 * Verdict du système Pour / Contre, **lu** dans le résultat figé par la base
 * (`decision_results`) : l'issue vient toujours de `result.verdict`, jamais d'un calcul
 * à l'écran. Le décompte ne sert qu'à rédiger la phrase d'explication (parcours Zoé §2).
 */
export function approveRejectVerdict(result: Pick<DecisionResult, 'verdict' | 'tally'>): VerdictView {
  const { approve, reject, abstain } = result.tally
  const abstentions = abstain > 0 ? `, ${pluriel(abstain, 'abstention')}` : ''
  if (result.verdict === 'adopted') {
    return { outcome: 'adopted', headline: 'Adoptée', summary: `${approve} pour, ${reject} contre${abstentions}.` }
  }
  let summary: string
  if (approve === 0 && reject === 0) {
    summary =
      abstain > 0
        ? `Aucun vote Pour ni Contre (${pluriel(abstain, 'abstention')}) : sans majorité Pour, la proposition est rejetée.`
        : "Personne n'a voté : sans vote Pour, la proposition est rejetée."
  } else if (approve === reject) {
    summary = `Égalité ${approve} pour, ${reject} contre${abstentions}. En cas d'égalité, la proposition est rejetée.`
  } else {
    summary = `${approve} pour, ${reject} contre${abstentions}.`
  }
  return { outcome: 'rejected', headline: 'Rejetée', summary }
}

/** Mention du mode de clôture, sous le verdict (« · clôture automatique à l'échéance »). */
export function closeReasonLabel(reason: DecisionCloseReason, closedByName: string | null): string | null {
  if (reason === 'auto_deadline') return "clôture automatique à l'échéance"
  if (reason === 'auto_all_voted') return 'clôture automatique : tout le monde a voté'
  return closedByName ? `clôturée par ${closedByName}` : null
}

/** Couleurs du verdict (spec Susan BAR-139 §2) : paires AA du lot 1, jamais la couleur seule. */
export const VERDICT_STYLES: Record<VerdictOutcome, { icon: LucideIcon; border: string; text: string }> = {
  adopted: {
    icon: CircleCheck,
    border: 'border-l-emerald-600 dark:border-l-emerald-500',
    text: 'text-emerald-700 dark:text-emerald-400',
  },
  rejected: {
    icon: CircleX,
    border: 'border-l-red-600 dark:border-l-red-500',
    text: 'text-red-700 dark:text-red-400',
  },
  selected: { icon: Trophy, border: 'border-l-primary', text: 'text-foreground' },
  no_result: { icon: CircleDashed, border: 'border-l-muted-foreground/40', text: 'text-foreground' },
}
