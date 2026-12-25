/**
 * Focus et défilement des bulletins (lots 5 et 6), partagés par Noter en anonyme, Mentions et
 * Classer / Élimination.
 */

/** `focusVisible` est absente de lib.dom (TS 5.9). Un navigateur qui ne la connaît pas fait un focus simple. */
export type ScriptFocusOptions = FocusOptions & { focusVisible?: boolean }

/**
 * Noter en anonyme (lot 5, R1 de Zoé BAR-408) : l'anneau s'affiche aussi après un tap, seul
 * repère de la ligne à noter. Sans `focusVisible`, Chromium ne le montre pas quand le focus est
 * déplacé par script après un tap ou un clic (vérifié à 375 px). `preventScroll` : le défilement
 * est fait à part, voir `centerInView`. Les bulletins du lot 6 utilisent `ballotFocus`.
 */
export const FOCUS_OPTIONS: ScriptFocusOptions = { focusVisible: true, preventScroll: true }

/**
 * Le geste vient du clavier : le `click` produit par Entrée ou Espace a `detail === 0` (nombre de
 * clics), un tap ou un clic de souris a `detail >= 1`.
 */
export function fromKeyboard(event: { detail: number }): boolean {
  return event.detail === 0
}

/**
 * Focus déplacé par script dans un bulletin du lot 6 (spec Susan BAR-876 §2.4, rév. 7, BAR-952) :
 * l'anneau seulement si le geste venait du clavier, ce qui respecte WCAG 2.4.7. Après un tap, il
 * se lisait comme une présélection de l'option suivante. La carte dépliée, le centrage et
 * l'annonce `aria-live` suffisent, et le lecteur d'écran suit toujours le focus.
 * `focusVisible: false` plutôt que l'option absente : sinon, l'heuristique du navigateur décide.
 */
export function ballotFocus(keyboard: boolean, options: FocusOptions = {}): ScriptFocusOptions {
  return { ...options, focusVisible: keyboard }
}

/** Bulletin du lot 6 : « Valider » incomplet amène le focus sur ce qui manque (spec Susan §2.4, §3.4). */
export interface BallotRevealHandle {
  /** `keyboard` : « Valider » activé au clavier, l'anneau de focus s'affiche (voir `ballotFocus`). */
  revealFirstMissing: (keyboard: boolean) => void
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
