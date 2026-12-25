/**
 * Assistant « Je ne sais pas lequel choisir » (parcours de Zoé BAR-875 §1.2, spec de Susan
 * BAR-876 §1.3) : deux questions au plus, une réponse = un système, sans score.
 */
import type { VoteSystem } from '@/lib/decision-systems'

export type HelperStep = 'q1' | 'q2a' | 'q2b'

/** Système conseillé ; `allowMultiple` pour Choisir une option (plusieurs réponses ou une seule). */
export interface HelperResult {
  system: VoteSystem
  allowMultiple?: boolean
}

export interface HelperAnswer {
  /** Clé stable du `data-testid` `system-helper-answer-${key}`. */
  key: string
  label: string
  /** Précision entre parenthèses, en plus discret (« (oui ou non) »). */
  precision?: string
  /** Question suivante, ou système conseillé. */
  next: HelperStep | HelperResult
}

export interface HelperQuestion {
  step: HelperStep
  /** « Question 1 » ou « Question 2 », jamais « sur 2 » : certains chemins s'arrêtent à la 1re. */
  label: string
  title: string
  answers: HelperAnswer[]
}

export const HELPER_QUESTIONS: Record<HelperStep, HelperQuestion> = {
  q1: {
    step: 'q1',
    label: 'Question 1',
    title: 'Sur quoi décidez-vous ?',
    answers: [
      { key: 'yes-no', label: 'Une seule proposition', precision: '(oui ou non)', next: { system: 'approve_reject' } },
      { key: 'dates', label: 'Des dates', next: { system: 'availability' } },
      { key: 'two-options', label: 'Deux options', next: 'q2a' },
      { key: 'more-options', label: 'Trois options ou plus', next: 'q2b' },
    ],
  },
  q2a: {
    step: 'q2a',
    label: 'Question 2',
    title: 'Tu cherches…',
    answers: [
      { key: 'favorite', label: 'La préférée de chacun', next: { system: 'choice', allowMultiple: false } },
      { key: 'each-option', label: "L'avis de chacun sur chaque option", next: { system: 'rating' } },
    ],
  },
  q2b: {
    step: 'q2b',
    label: 'Question 2',
    title: 'Tu cherches…',
    answers: [
      { key: 'full-order', label: 'Un ordre complet', precision: '(setlist, priorités)', next: { system: 'ranking' } },
      { key: 'no-rejection', label: 'Une option que personne ne rejette', next: { system: 'majority_judgment' } },
      { key: 'pairwise', label: 'La préférée du groupe, comparée aux autres une à une', next: { system: 'elimination' } },
      { key: 'all-that-fit', label: 'Toutes celles qui conviennent', next: { system: 'choice', allowMultiple: true } },
      { key: 'quick-favorite', label: 'Juste la préférée de chacun, vite', next: { system: 'choice', allowMultiple: false } },
    ],
  },
}

/**
 * Question avec les seules réponses possibles sur cette base : sans la migration du lot 6,
 * Mentions, Classer et Élimination ne sont pas conseillés.
 */
export function helperQuestion(step: HelperStep, available: readonly VoteSystem[]): HelperQuestion {
  const question = HELPER_QUESTIONS[step]
  return {
    ...question,
    answers: question.answers.filter((a) => typeof a.next === 'string' || available.includes(a.next.system)),
  }
}

/** Ligne « Pourquoi » de l'écran de résultat ; `null` quand la phrase de la carte suffit. */
export function helperWhy(result: HelperResult): string | null {
  if (result.system === 'ranking') return "Tu obtiens l'ordre complet du groupe, pas seulement une gagnante."
  if (result.system === 'majority_judgment') return 'Une option rejetée par une partie du groupe a peu de chances de gagner.'
  if (result.system === 'elimination') return 'Une option que le groupe préfère à chacune des autres gagne toujours.'
  if (result.system === 'choice' && result.allowMultiple) return 'Chacun coche toutes celles qui lui vont.'
  return null
}
