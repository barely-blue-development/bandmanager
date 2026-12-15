import {
  Ban,
  Calendar,
  CalendarCheck,
  Check,
  CircleCheck,
  CircleHelp,
  CircleDashed,
  CircleX,
  Film,
  FileText,
  Image,
  ListChecks,
  Minus,
  Scale,
  Send,
  Smartphone,
  Star,
  ThumbsDown,
  ThumbsUp,
  ToggleLeft,
  Trophy,
  X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { formatDistanceStrict, parseISO } from 'date-fns'
import { fr } from 'date-fns/locale'

import {
  isDecisionDeadlineReached,
  type DecisionCloseReason,
  TEMPLATE_CONFIG,
  type Decision,
  type DecisionResult,
  type DecisionSubject,
  type DecisionTemplateType,
  type DecisionVoteValue,
} from '@/lib/decisions'
import type { Availability, VoteSystem } from '@/lib/decision-systems'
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

/**
 * Badge « type » des décisions sans gabarit (BAR-198) : depuis BAR-168, `template_type`
 * peut être NULL (décision créée par sujet seul) ; le badge reprend alors le sujet.
 */
const SUBJECT_BADGES: Record<DecisionSubject, DecisionKindBadge> = {
  question: { label: 'Question', Icon: CircleHelp, iconColor: 'text-amber-700 dark:text-amber-400' },
  date: { label: 'Date', Icon: Calendar, iconColor: 'text-green-700 dark:text-green-400' },
  options: { label: 'Options', Icon: ListChecks, iconColor: 'text-indigo-600 dark:text-indigo-400' },
  social_post: { label: 'Publication', Icon: Image, iconColor: 'text-blue-600 dark:text-blue-400' },
  document: { label: 'Document', Icon: FileText, iconColor: 'text-teal-700 dark:text-teal-400' },
}

export interface DecisionKindBadge {
  label: string
  Icon: LucideIcon
  iconColor: string
}

/**
 * Libellé, icône et couleur du badge « type » d'une décision : le gabarit s'il existe,
 * sinon le sujet, sinon `null` (pas de badge plutôt qu'une page blanche).
 */
export function decisionKindBadge(
  decision: Pick<Decision, 'template_type' | 'subject'>
): DecisionKindBadge | null {
  const template = decision.template_type
  if (template && template in TEMPLATE_CONFIG) {
    return { label: TEMPLATE_CONFIG[template].label, Icon: TEMPLATE_ICONS[template], iconColor: TEMPLATE_ICON_COLOR[template] }
  }
  return (decision.subject && SUBJECT_BADGES[decision.subject]) || null
}

/** Décision « choix de date » : gabarit `date`, ou sujet `date` sans gabarit (BAR-198). */
export function isDateDecision(decision: Pick<Decision, 'template_type' | 'subject'>): boolean {
  return decision.template_type ? decision.template_type === 'date' : decision.subject === 'date'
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
export type VerdictOutcome =
  | 'adopted'
  | 'rejected'
  | 'selected'
  | 'tie'
  | 'no_result'
  // Lot 4 (BAR-214) : publication — état serveur, jamais recalculé par l'écran.
  | 'ready'
  | 'blocked'
  | 'published'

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
        : "Personne n'a voté. Sans vote Pour, la proposition est rejetée."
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
  // Lot 3 : égalité en tête = aucun gagnant (BAR-163), même neutralité que « aucun résultat ».
  tie: { icon: Scale, border: 'border-l-muted-foreground/40', text: 'text-foreground' },
  no_result: { icon: CircleDashed, border: 'border-l-muted-foreground/40', text: 'text-foreground' },
  // Lot 4 (maquettes BAR-210 §5) : mêmes couleurs que adopted / rejected / selected.
  ready: {
    icon: CircleCheck,
    border: 'border-l-emerald-600 dark:border-l-emerald-500',
    text: 'text-emerald-700 dark:text-emerald-400',
  },
  blocked: { icon: Ban, border: 'border-l-red-600 dark:border-l-red-500', text: 'text-red-700 dark:text-red-400' },
  published: { icon: Send, border: 'border-l-primary', text: 'text-foreground' },
}

// --- Systèmes de vote (lot 3, BAR-169) ---

/**
 * Cartes « Comment décider ? » (maquettes BAR-167 §1, textes validés par Zoé le 11/12).
 * Ordre d'affichage : Disponibilités, Pour / Contre, Choisir une option, Noter.
 */
export const SYSTEM_CARDS: Record<VoteSystem, { label: string; description: string; example: string; icon: LucideIcon }> = {
  availability: {
    label: 'Disponibilités',
    description: "Chacun dit s'il est dispo à chaque date : Oui, Si besoin, Non.",
    example: 'date de la release party ?',
    icon: CalendarCheck,
  },
  approve_reject: {
    label: 'Pour / Contre',
    description: 'Chacun répond Oui ou Non.',
    example: 'on signe avec ce label ?',
    icon: ThumbsUp,
  },
  choice: {
    label: 'Choisir une option',
    description: 'Chacun choisit son option préférée (ou plusieurs).',
    example: 'T-shirt noir ou blanc ?',
    icon: ListChecks,
  },
  rating: {
    label: 'Noter',
    description: 'Chacun donne 1 à 5 étoiles à chaque option.',
    example: 'quel morceau en rappel ?',
    icon: Star,
  },
}

export const SYSTEM_ORDER: readonly VoteSystem[] = ['availability', 'approve_reject', 'choice', 'rating']

/** Icône du verdict « Retenu » propre au système (remplace l'emoji 📅 / ✅ / ⭐). */
export const SYSTEM_VERDICT_ICON: Record<Exclude<VoteSystem, 'approve_reject'>, LucideIcon> = {
  availability: CalendarCheck,
  choice: CircleCheck,
  rating: Star,
}

/**
 * Couleurs d'état Oui · Si besoin · Non (maquettes BAR-167 §0.3, vérifiées AA dans les
 * deux thèmes). Jamais `text-destructive` en sombre. Chaque état porte aussi une icône
 * et son libellé.
 */
export const AVAILABILITY_STYLES: Record<Availability, { selected: string; icon: LucideIcon; bar: string }> = {
  yes: {
    selected:
      'border-green-700 bg-green-50 text-green-800 hover:bg-green-50 dark:border-green-500 dark:bg-green-950 dark:text-green-300 dark:hover:bg-green-950',
    icon: Check,
    bar: 'bg-emerald-600 dark:bg-emerald-500',
  },
  maybe: {
    selected:
      'border-amber-700 bg-amber-50 text-amber-800 hover:bg-amber-50 dark:border-amber-500 dark:bg-amber-950 dark:text-amber-300 dark:hover:bg-amber-950',
    icon: CircleHelp,
    bar: 'bg-amber-500 dark:bg-amber-400',
  },
  no: {
    selected:
      'border-red-700 bg-red-50 text-red-800 hover:bg-red-50 dark:border-red-500 dark:bg-red-950 dark:text-red-300 dark:hover:bg-red-950',
    icon: X,
    bar: 'bg-red-600 dark:bg-red-500',
  },
}

/** Avertissement « ⚠ À remplir » / « ⚠ À noter » (ambre AA, maquettes §2). */
export const WARNING_TEXT = 'text-amber-800 dark:text-amber-300'
