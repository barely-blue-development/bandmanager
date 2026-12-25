/**
 * Couleurs des membres (BAR-843, spec BAR-838 § 6).
 *
 * La couleur d'un membre est un hex libre, choisi par un administrateur dans
 * Utilisateurs : 12 préréglages ou une couleur personnalisée. Le nom sert partout
 * où la couleur est affichée : elle n'est jamais le seul porteur de l'information
 * (WCAG 1.4.1 ; le jaune, le vert et le cyan ont moins de 3:1 sur fond blanc).
 */

export interface MemberColorPreset {
  hex: string
  name: string
}

export const MEMBER_COLOR_PRESETS: readonly MemberColorPreset[] = [
  { hex: '#6366f1', name: 'Indigo' },
  { hex: '#8b5cf6', name: 'Violet' },
  { hex: '#ec4899', name: 'Rose' },
  { hex: '#f43f5e', name: 'Framboise' },
  { hex: '#ef4444', name: 'Rouge' },
  { hex: '#f97316', name: 'Orange' },
  { hex: '#eab308', name: 'Jaune' },
  { hex: '#22c55e', name: 'Vert' },
  { hex: '#14b8a6', name: 'Turquoise' },
  { hex: '#06b6d4', name: 'Cyan' },
  { hex: '#3b82f6', name: 'Bleu' },
  { hex: '#64748b', name: 'Ardoise' },
]

/** Nom d'une couleur hors préréglages. */
export const CUSTOM_COLOR_NAME = 'Personnalisée'

/**
 * Couleur de membre comparable aux préréglages : hex sans espaces et en minuscules,
 * `null` sans couleur. La base accepte n'importe quelle casse (`#6366F1`).
 */
export function normalizeMemberColor(color: string | null | undefined): string | null {
  return color?.trim().toLowerCase() || null
}

/**
 * Nom affiché d'une couleur de membre : celui du préréglage (sans tenir compte de la
 * casse ni des espaces), « Personnalisée » pour tout autre hex, `null` sans couleur.
 */
export function memberColorName(color: string | null | undefined): string | null {
  const hex = normalizeMemberColor(color)
  if (!hex) return null
  return MEMBER_COLOR_PRESETS.find((preset) => preset.hex === hex)?.name ?? CUSTOM_COLOR_NAME
}
