import {
  Ban,
  Calendar,
  CalendarCheck,
  Check,
  CircleCheck,
  CircleHelp,
  CircleDashed,
  CircleX,
  EyeOff,
  Film,
  FileText,
  FileWarning,
  Flag,
  Gauge,
  Image,
  ListChecks,
  ListOrdered,
  ListX,
  Medal,
  Minus,
  Scale,
  Send,
  Smartphone,
  Star,
  ThumbsDown,
  ThumbsUp,
  ToggleLeft,
  Trophy,
  Users,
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
  type DecisionPrivacy,
  type DecisionResult,
  type DecisionSubject,
  type DecisionTemplateType,
  type DecisionVoteSystem,
  type DecisionVoteValue,
} from '@/lib/decisions'
import type { Availability, MentionValue, PreferenceSystem, VoteSystem } from '@/lib/decision-systems'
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
 * Libellé, icône et couleur du badge « type » d'une décision (carte de la liste et en-tête de
 * la fiche) : le gabarit s'il existe, sinon le sujet, sinon `null` (pas de badge plutôt qu'une
 * page blanche).
 *
 * Exception (BAR-807) : le gabarit « Oui / Non » ne décrit que la réponse Pour / Contre. Avec
 * un autre système, le badge porte ce système, libellé et icône de sa carte « Comment
 * décider ? », dans la couleur du sujet « Question ». Un système inconnu de l'écran donne
 * « Question », jamais « Oui / Non ».
 */
export function decisionKindBadge(
  decision: Pick<Decision, 'template_type' | 'subject' | 'vote_system'>
): DecisionKindBadge | null {
  const template = decision.template_type
  if (template === 'binary' && decision.vote_system !== 'approve_reject') {
    return systemKindBadge(decision.vote_system) ?? SUBJECT_BADGES.question
  }
  if (template && template in TEMPLATE_CONFIG) {
    return { label: TEMPLATE_CONFIG[template].label, Icon: TEMPLATE_ICONS[template], iconColor: TEMPLATE_ICON_COLOR[template] }
  }
  return (decision.subject && SUBJECT_BADGES[decision.subject]) || null
}

function isVoteSystem(system: string): system is VoteSystem {
  return (SYSTEM_ORDER as readonly string[]).includes(system)
}

/** Badge d'un système de vote connu de l'écran, sinon `null` (publication, système à venir). */
function systemKindBadge(system: DecisionVoteSystem): DecisionKindBadge | null {
  if (!isVoteSystem(system)) return null
  const { label, icon } = SYSTEM_CARDS[system]
  return { label, Icon: icon, iconColor: SUBJECT_BADGES.question.iconColor }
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
  | 'content_changed'
  | 'published'
  // Lot 5 (BAR-413) : vote anonyme clos sous le seuil de 3 votants — rien n'est publié.
  | 'withheld'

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
  // Garde-fou : sans résultat publié, jamais « Rejetée » (le `tally` n'a alors aucun décompte).
  if (result.verdict === 'withheld') return { outcome: 'withheld', headline: ANONYMOUS_LABELS.withheldHeadline, summary: '' }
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
  // BAR-465 : fichier Drive modifié depuis l'envoi, ambre comme « À modifier » (AA : amber-700 / amber-400).
  content_changed: {
    icon: FileWarning,
    border: 'border-l-amber-500',
    text: 'text-amber-700 dark:text-amber-400',
  },
  published: { icon: Send, border: 'border-l-primary', text: 'text-foreground' },
  // Lot 5 (spec Susan BAR-409 §0.3) : même neutralité que « aucun résultat », icône à part.
  withheld: { icon: EyeOff, border: 'border-l-muted-foreground/40', text: 'text-foreground' },
}

// --- Systèmes de vote (lot 3, BAR-169) ---

/**
 * Cartes « Comment décider ? » (maquettes BAR-167 §1, textes validés par Zoé le 11/12).
 * Ordre d'affichage : Disponibilités, Pour / Contre, Choisir une option, Noter, puis, derrière
 * « Plus de systèmes », Mentions, Classer, Élimination (lot 6, parcours de Zoé BAR-875 §1.1,
 * spec de Susan BAR-876 §1.1 et §0.3).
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
  majority_judgment: {
    label: 'Mentions',
    description: 'Chacun donne une mention à chaque option, de «\u00a0Très bien\u00a0» à «\u00a0À rejeter\u00a0».',
    example: 'quelle salle pour la release ?',
    icon: Gauge,
  },
  ranking: {
    label: 'Classer',
    description: "Chacun range les options de sa préférée à la moins aimée. On obtient l'ordre du groupe.",
    example: "l'ordre de la setlist ?",
    icon: ListOrdered,
  },
  elimination: {
    label: 'Élimination',
    description: 'Chacun range les options. À chaque tour, la moins bien classée est éliminée.',
    example: "quel nom pour l'album ?",
    icon: ListX,
  },
}

/** Les 7 systèmes, dans l'ordre d'affichage : les 4 du lot 3, puis les 3 de « Plus de systèmes ». */
export const SYSTEM_ORDER: readonly VoteSystem[] = [
  'availability',
  'approve_reject',
  'choice',
  'rating',
  'majority_judgment',
  'ranking',
  'elimination',
]

/** Systèmes rangés derrière « Plus de systèmes » (lot 6). */
export const MORE_SYSTEMS: readonly PreferenceSystem[] = ['majority_judgment', 'ranking', 'elimination']

/** Icône du verdict « Retenu » propre au système (remplace l'emoji 📅 / ✅ / ⭐ / 🏅 / 🏆 / 🏁). */
export const SYSTEM_VERDICT_ICON: Record<Exclude<VoteSystem, 'approve_reject'>, LucideIcon> = {
  availability: CalendarCheck,
  choice: CircleCheck,
  rating: Star,
  majority_judgment: Medal,
  ranking: Trophy,
  elimination: Flag,
}

// --- Mentions (lot 6, spec Susan BAR-876 §0.2) ---

/** Clés d'affichage des mentions, **de la meilleure à la moins bonne**, partout. */
export const MENTION_ORDER = ['excellent', 'good', 'fair', 'passable', 'poor', 'reject'] as const
export type Mention = (typeof MENTION_ORDER)[number]

export const MENTION_LABEL: Record<Mention, string> = {
  excellent: 'Très bien',
  good: 'Bien',
  fair: 'Assez bien',
  passable: 'Passable',
  poor: 'Insuffisant',
  reject: 'À rejeter',
}

/**
 * Pastille et segment de profil : décoratifs, toujours doublés du libellé. Toutes au-dessus de
 * 3:1 sur `card` dans les deux thèmes (spec §0.2). L'état choisi n'en dépend jamais.
 */
export const MENTION_DOT: Record<Mention, string> = {
  excellent: 'bg-emerald-700 dark:bg-emerald-300',
  good: 'bg-green-600 dark:bg-green-500',
  fair: 'bg-lime-700 dark:bg-lime-400',
  passable: 'bg-amber-600 dark:bg-amber-400',
  poor: 'bg-orange-600 dark:bg-orange-400',
  reject: 'bg-red-700 dark:bg-red-400',
}

/** Valeur envoyée à la base (BAR-877 §2) : 5 Très bien … 0 À rejeter. */
export const MENTION_VALUE: Record<Mention, MentionValue> = {
  excellent: 5,
  good: 4,
  fair: 3,
  passable: 2,
  poor: 1,
  reject: 0,
}

/** Valeur de la base → clé d'affichage. */
export function mentionOf(value: MentionValue): Mention {
  return MENTION_ORDER[5 - value]
}

/** Valeur de la base → libellé (« Bien »). */
export function mentionLabel(value: MentionValue): string {
  return MENTION_LABEL[mentionOf(value)]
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

// --- Vote anonyme (lot 5, BAR-413) ---

/**
 * Couleurs du mode de vote (spec Susan BAR-409 §0.1, contrastes AA mesurés). Le violet ne
 * s'applique qu'à l'icône, au badge et au bandeau du mode anonyme ; jamais
 * `text-muted-foreground` sur `bg-violet-50` (4,34:1).
 */
export const PRIVACY_STYLES: Record<DecisionPrivacy, { icon: LucideIcon; iconColor: string; badge: string; notice: string }> = {
  anonymous: {
    icon: EyeOff,
    iconColor: 'text-violet-700 dark:text-violet-300',
    badge:
      'border-violet-600/40 bg-violet-50 text-violet-800 dark:border-violet-400/40 dark:bg-violet-500/15 dark:text-violet-300',
    notice:
      'border-violet-600/30 bg-violet-50 text-violet-950 dark:border-violet-400/30 dark:bg-violet-500/10 dark:text-violet-100',
  },
  nominative: { icon: Users, iconColor: 'text-muted-foreground', badge: '', notice: '' },
}

/**
 * Texte imposé du bandeau (cadrage BAR-407, A7), **mot pour mot**, vouvoiement compris.
 * Toute retouche repasse par Charles. Découpé seulement pour la mise en gras :
 * `ANONYMOUS_NOTICE_LEAD + ' ' + ANONYMOUS_NOTICE_BODY === ANONYMOUS_NOTICE`.
 */
export const ANONYMOUS_NOTICE_LEAD = 'Vote anonyme :'
export const ANONYMOUS_NOTICE_BODY =
  "personne ne voit votre choix dans l'application, administrateurs compris. Seuls la participation et le résultat final sont affichés, après la clôture. Les commentaires restent signés."
export const ANONYMOUS_NOTICE = `${ANONYMOUS_NOTICE_LEAD} ${ANONYMOUS_NOTICE_BODY}`

/**
 * Hors ligne avant l'envoi, ou réponse inconnue après relecture de la participation (spec
 * Susan §4.5, texte de Charles, BAR-414). Espaces insécables devant les deux « : » : jamais
 * un « : » seul en début de ligne. La fin repose sur l'unicité de la participation (test
 * « déjà voté » de BAR-410).
 */
export const ANONYMOUS_OFFLINE_MESSAGE =
  "Pas de connexion\u00a0: ton vote n'a peut-être pas été reçu. Reste sur cet écran et réessaie quand le réseau revient\u00a0: il ne comptera qu'une fois."

/**
 * Clôture automatique en attente, en-tête de la fiche (BAR-141, BAR-478). La base clôt à
 * l'échéance, ou (vote anonyme) dans la minute qui suit le dernier vote quand tous les membres
 * actifs ont voté (BAR-410 §5.3).
 */
export const CLOSING_LABELS = {
  deadline: 'Échéance atteinte — résultat en cours de calcul',
  allVoted: 'Tout le monde a voté — résultat en cours de calcul',
  /**
   * Plus de 5 min d'attente (BAR-410 §5.4), pour le créateur et l'admin seulement. Validé par
   * Charles (C10, BAR-479 §3.2) à condition de rester **fixe** : jamais de `sqlstate`, de code
   * d'erreur ni d'extrait de journal. Espaces insécables devant « : » et « ⋯ ».
   */
  autoCloseFailed: "La clôture automatique n'a pas abouti\u00a0: clôture à la main dans le menu\u00a0⋯",
} as const

/** Libellés du vote anonyme, validés par Charles (BAR-414) et repris de Zoé (BAR-408 §8). */
export const ANONYMOUS_LABELS = {
  // Création
  privacyLegend: 'Qui voit les votes ?',
  nominative: 'Nominatif',
  nominativeDescription: 'Chacun voit qui a voté quoi.',
  anonymous: 'Anonyme',
  anonymousDescription: 'On voit qui a voté, pas le choix de chacun.',
  privacyLock: 'Ce choix est verrouillé dès le premier vote.',
  // Bulletin
  finalHint: 'Une fois envoyé, ton vote ne pourra plus être modifié.',
  submit: 'Valider mon vote',
  confirmTitle: 'Envoyer ton vote ?',
  confirmDescription: "Ton vote est définitif : tu ne pourras plus le modifier, et l'application ne te le montrera plus.",
  confirmSend: 'Envoyer mon vote',
  confirmBack: 'Revenir',
  sending: 'Envoi en cours…',
  noAnswer: 'Sans réponse',
  sentTitle: 'Tu as voté.',
  sentDescription: 'Ton vote est enregistré. Il ne peut plus être modifié.',
  closedNotCounted: "Le vote est clos : ton vote n'a pas été pris en compte.",
  closedVoted: 'Vote clos — tu as voté.',
  closedNotVoted: "Vote clos — tu n'as pas voté.",
  votedBadge: 'Tu as voté',
  retry: 'Réessayer',
  // Participation et résultat
  resultPending: 'Résultat affiché après la clôture.',
  // Ligne d'aide sur l'unanimité : texte de Charles (BAR-426 §3, validé en C10), retenu par Hugo (BAR-497).
  // Espace insécable avant « : », jamais seul en début de ligne à 375 px.
  unanimityHint: 'Le résultat est un décompte\u00a0: si tout le monde vote pareil, chacun le verra.',
  threshold: "Il faut au moins 3 votants pour qu'un résultat soit publié.",
  withheldHeadline: 'Pas de résultat publié',
  withheldBadge: 'Sans résultat',
  // Clôture
  closeFinal: 'La clôture est définitive : plus personne ne pourra voter. Le résultat sera alors affiché.',
  closeWithheldTitle: 'Clôturer sans résultat ?',
  closeWithheldConfirm: 'Clôturer sans résultat',
  // Versions et commentaires
  versionLocked: 'Vote anonyme en cours : pour changer le contenu, clôture cette décision et crée-en une nouvelle.',
  commentsSigned: 'Les commentaires restent signés.',
} as const

/** « Moins de 3 personnes ont voté (2 sur 5) : … » — chiffres lus dans le résultat figé, jamais recalculés. */
export function withheldSummary(voters: number, members: number): string {
  return `Moins de 3 personnes ont voté (${voters} sur ${members}) : le résultat d'un vote anonyme n'est publié qu'à partir de 3 votants.`
}

/** « Seulement 2 votes sur 5 : aucun résultat ne sera publié, et la clôture est définitive. » */
export function closeWithheldDescription(voters: number, members: number): string {
  return `Seulement ${voters} vote${voters > 1 ? 's' : ''} sur ${members} : aucun résultat ne sera publié, et la clôture est définitive.`
}

/** Verdict `withheld` (spec Susan §7.3) : vient du serveur (`decision_results.verdict`), affiché tel quel. */
export function withheldVerdict(result: Pick<DecisionResult, 'voters_count' | 'active_members_count'>): VerdictView {
  return {
    outcome: 'withheld',
    headline: ANONYMOUS_LABELS.withheldHeadline,
    summary: withheldSummary(result.voters_count, result.active_members_count),
  }
}
