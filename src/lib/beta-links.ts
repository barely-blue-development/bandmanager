/**
 * Liens de la bêta fermée (BAR-1186, décision de l'utilisateur sur BAR-1166, §5.2 du protocole de
 * bêta BAR-326) : « Un problème, une idée ? » mène au formulaire de retour, « Conditions de la
 * bêta » à la mention. Chaque adresse vient d'une variable publique de build
 * (`VITE_BETA_FEEDBACK_URL`, `VITE_BETA_TERMS_URL`) : sans elle, le lien n'existe pas et l'appli
 * reste inchangée. Une seule instance tourne en bêta, d'où une variable et non un réglage en base.
 */

export type BetaLinkId = 'feedback' | 'terms'

export interface BetaLink {
  id: BetaLinkId
  label: string
  /** Adresse https absolue, normalisée par `URL`. */
  href: string
}

/** Libellés confirmés par Léa (BAR-1185). Espace insécable avant « ? » : il ne passe jamais seul à la ligne. */
export const BETA_FEEDBACK_LABEL = 'Un problème, une idée\u00a0?'
export const BETA_TERMS_LABEL = 'Conditions de la bêta'

/**
 * Adresse `https://` absolue, ou `null`. Toute autre valeur est ignorée : vide, `http:`,
 * `javascript:`, `data:`, `mailto:`, chemin relatif ou adresse illisible. Un lien mal réglé
 * disparaît au lieu d'ouvrir autre chose que la page prévue.
 */
export function httpsUrlOrNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    return url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/** Liens à afficher, dans l'ordre du menu : seulement ceux dont l'adresse est valable. */
export function buildBetaLinks(feedbackUrl: string | undefined, termsUrl: string | undefined): BetaLink[] {
  const candidates: [BetaLinkId, string, string | null][] = [
    ['feedback', BETA_FEEDBACK_LABEL, httpsUrlOrNull(feedbackUrl)],
    ['terms', BETA_TERMS_LABEL, httpsUrlOrNull(termsUrl)],
  ]
  return candidates.flatMap(([id, label, href]) => (href ? [{ id, label, href }] : []))
}

/**
 * Liens configurés pour ce build. Lus à l'appel (et non au chargement du module) pour que les
 * tests puissent changer les variables avec `vi.stubEnv`. Chaque variable est nommée en entier :
 * Vite la remplace alors par sa seule valeur, sans copier tout `import.meta.env` dans le bundle.
 */
export function betaLinks(): BetaLink[] {
  return buildBetaLinks(import.meta.env.VITE_BETA_FEEDBACK_URL, import.meta.env.VITE_BETA_TERMS_URL)
}
