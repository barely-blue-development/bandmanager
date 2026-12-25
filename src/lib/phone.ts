/**
 * Numéro de téléphone d'un membre (BAR-843, spec BAR-838 § 3, écrans 11 et 12).
 *
 * Stockage en E.164 (`+33612345678`), seul format accepté par la contrainte de
 * `app_users.phone` (BAR-842). Saisie acceptée :
 * - un numéro français à 10 chiffres commençant par 0 (« 06 12 34 56 78 ») ;
 * - tout numéro international commençant par `+`, soit 8 à 15 chiffres après le `+`
 *   (Belgique, Suisse… utiles en tournée).
 * Les espaces (y compris insécables), points et tirets sont ignorés.
 *
 * À l'affichage, les espaces sont insécables (`\u00a0`) : sans elles, un numéro se
 * coupe en deux à 375 px (« 06 12 34 56 / 78 »).
 */

const NBSP = '\u00a0'

/** Séparateurs ignorés à la saisie : espaces (dont insécables), points, tirets. */
const SEPARATORS = /[\s.\u00a0\u202f\u2011\u2013-]/g

const FRENCH_NATIONAL = /^0[1-9]\d{8}$/
const INTERNATIONAL = /^\+[1-9]\d{7,14}$/
/** « +33 0 6 12 34 56 78 » : le 0 national recopié après l'indicatif, erreur courante. */
const FRENCH_WITH_TRUNK_ZERO = /^\+330[1-9]\d{8}$/

export type PhoneParseResult = { ok: true; e164: string | null } | { ok: false }

/** Message unique pour toute saisie non reconnue (trop courte, trop longue, lettres…). */
export const PHONE_ERROR_MESSAGE = `Numéro non reconnu. Exemple${NBSP}: 06${NBSP}12${NBSP}34${NBSP}56${NBSP}78 ou +33${NBSP}6${NBSP}12${NBSP}34${NBSP}56${NBSP}78.`

/** Exemple affiché dans le champ vide. */
export const PHONE_PLACEHOLDER = `06${NBSP}12${NBSP}34${NBSP}56${NBSP}78`

/**
 * Saisie → numéro E.164. Champ vide → `e164: null` (le membre retire son numéro).
 */
export function parsePhoneInput(raw: string): PhoneParseResult {
  const compact = raw.replace(SEPARATORS, '')
  if (compact === '') return { ok: true, e164: null }
  if (FRENCH_NATIONAL.test(compact)) return { ok: true, e164: `+33${compact.slice(1)}` }
  if (FRENCH_WITH_TRUNK_ZERO.test(compact)) return { ok: true, e164: `+33${compact.slice(4)}` }
  if (INTERNATIONAL.test(compact)) return { ok: true, e164: compact }
  return { ok: false }
}

/** Découpe `digits` en groupes de tailles `sizes` ; `null` si les longueurs ne correspondent pas. */
function group(digits: string, sizes: number[], separator: string): string | null {
  if (sizes.reduce((total, size) => total + size, 0) !== digits.length) return null
  const parts: string[] = []
  let index = 0
  for (const size of sizes) {
    parts.push(digits.slice(index, index + size))
    index += size
  }
  return parts.join(separator)
}

/**
 * Formats internationaux connus, indicatif → groupes du numéro national (sans le 0).
 * Belgique : « +32 470 12 34 56 » (mobiles) ; Suisse : « +41 79 123 45 67 ».
 */
const INTERNATIONAL_FORMATS: Record<string, number[]> = {
  '32': [3, 2, 2, 2],
  '41': [2, 3, 2, 2],
}

/**
 * Numéro E.164 → affichage, avec des espaces insécables :
 * - `+33` à 9 chiffres : format français groupé par 2 (« 06 12 34 56 78 ») ;
 * - indicatifs connus (Belgique, Suisse) : format international (« +32 470 12 34 56 ») ;
 * - sinon : E.164 brut.
 */
export function formatPhoneForDisplay(e164: string | null | undefined, separator = NBSP): string {
  if (!e164) return ''
  const french = /^\+33(\d{9})$/.exec(e164)
  if (french) return group(`0${french[1]}`, [2, 2, 2, 2, 2], separator) ?? e164
  for (const [code, sizes] of Object.entries(INTERNATIONAL_FORMATS)) {
    if (!e164.startsWith(`+${code}`)) continue
    const grouped = group(e164.slice(code.length + 1), sizes, separator)
    if (grouped) return `+${code}${separator}${grouped}`
  }
  return e164
}

/** Valeur initiale du champ de saisie : même format que l'affichage, avec des espaces ordinaires. */
export function phoneToInputValue(e164: string | null | undefined): string {
  return formatPhoneForDisplay(e164, ' ')
}
