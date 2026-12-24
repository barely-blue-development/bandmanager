/**
 * Constantes des décisions sans aucune dépendance : importables à la fois par l'écran et par
 * le harnais `?__e2e` sans import circulaire (BAR-412, revue de la PR #131).
 */

/**
 * Seuil de publication d'un résultat anonyme (BAR-410 §6) : en dessous, la base clôt avec le
 * verdict `withheld`. L'écran ne s'en sert que pour prévenir (encadré, confirmation de clôture).
 */
export const ANONYMOUS_RESULT_THRESHOLD = 3
