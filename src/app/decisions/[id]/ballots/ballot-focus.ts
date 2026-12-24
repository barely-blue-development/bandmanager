/**
 * Focus et défilement des bulletins (lots 5 et 6), partagés par Noter en anonyme, Mentions et
 * Classer / Élimination.
 */

/**
 * `focusVisible` : l'anneau de focus s'affiche aussi après un tap. Sans cette option, Chromium ne
 * le montre pas quand le focus est déplacé par script après un tap ou un clic (vérifié à 375 px).
 * Un navigateur qui ne connaît pas l'option fait un focus simple. Absente de lib.dom (TS 5.9).
 * `preventScroll` : le défilement est fait à part, voir `centerInView`.
 */
export const FOCUS_OPTIONS: FocusOptions & { focusVisible?: boolean } = { focusVisible: true, preventScroll: true }

/** Focus déplacé par script, avec défilement natif (l'élément reste près de sa place). */
export const FOCUS_IN_PLACE: FocusOptions & { focusVisible?: boolean } = { focusVisible: true }

/** Bulletin du lot 6 : « Valider » incomplet amène le focus sur ce qui manque (spec Susan §2.4, §3.4). */
export interface BallotRevealHandle {
  revealFirstMissing: () => void
}

/** Mouvement réduit demandé dans les réglages du téléphone : pas de défilement animé. */
export function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * Centre un élément à l'écran. Le défilement natif du focus ne suffit pas à 375 px : il s'arrête
 * au bord de l'écran, et l'élément finit sous l'en-tête fixe ou sous la barre « Valider mon vote ».
 * jsdom n'a pas `scrollIntoView` (même garde que DecisionDetailPage).
 */
export function centerInView(element: HTMLElement | null | undefined): void {
  element?.scrollIntoView?.({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
}

/** Élément d'un conteneur repéré par un attribut `data-*` égal à `value`, sans sélecteur à échapper. */
export function findByData(
  container: HTMLElement | null | undefined,
  attribute: string,
  value: string
): HTMLElement | undefined {
  if (!container) return undefined
  const selector = `[data-${attribute.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}]`
  return Array.from(container.querySelectorAll<HTMLElement>(selector)).find((el) => el.dataset[attribute] === value)
}
