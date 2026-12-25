import { ANONYMOUS_RESULT_THRESHOLD } from '@/lib/decision-participations'
import { ANONYMOUS_LABELS, closeWithheldDescription } from '../decision-ui'

/** Confirmations de la fiche (clôture, suppressions), affichées par `ConfirmDialog`. */
export type Confirmation =
  | {
      kind: 'close'
      /**
       * Membres actifs qui n'ont pas encore voté ; `null` si la participation est inconnue
       * (lot 6 nominatif, liste des votants illisible, BAR-940).
       */
      missing: number | null
      /** Votants (participation) : sous le seuil, une décision anonyme se clôt sans résultat. */
      voters: number
      total: number
      anonymous: boolean
    }
  | { kind: 'decision' }
  | { kind: 'version'; id: string; number: number }
  | { kind: 'comment'; id: string }

export interface ConfirmTexts {
  title: string
  description: string
  confirmLabel: string
  destructive: boolean
}

function missingLine(missing: number | null): string | null {
  // Participation inconnue (BAR-940) : on ne sait pas qui manque, on le dit au lieu d'un chiffre faux.
  if (missing === null) return "Impossible de vérifier qui n'a pas encore voté. Clôturer quand même ?"
  if (missing <= 0) return null
  return `${missing} membre${missing > 1 ? "s n'ont" : " n'a"} pas encore voté. Clôturer quand même ?`
}

/** Une décision anonyme sous le seuil se clôt sans résultat : on le dit avant (spec Susan BAR-409 §7.1). */
export function closeNeedsConfirmation(c: Pick<Extract<Confirmation, { kind: 'close' }>, 'missing' | 'voters' | 'anonymous'>): boolean {
  return c.missing === null || c.missing > 0 || (c.anonymous && c.voters < ANONYMOUS_RESULT_THRESHOLD)
}

/**
 * Textes de la confirmation. Clôture d'une décision anonyme (spec Susan §7.1, textes de
 * BAR-414) : bouton jamais destructif ; sous le seuil, « Clôturer sans résultat ? ».
 */
export function confirmTexts(confirmation: Confirmation | null, decisionTitle: string): ConfirmTexts {
  switch (confirmation?.kind) {
    case 'close': {
      if (confirmation.anonymous && confirmation.voters < ANONYMOUS_RESULT_THRESHOLD) {
        return {
          title: ANONYMOUS_LABELS.closeWithheldTitle,
          description: closeWithheldDescription(confirmation.voters, confirmation.total),
          confirmLabel: ANONYMOUS_LABELS.closeWithheldConfirm,
          destructive: false,
        }
      }
      const lines = [confirmation.anonymous && ANONYMOUS_LABELS.closeFinal, missingLine(confirmation.missing)]
      return {
        title: 'Clôturer la décision ?',
        description: lines.filter(Boolean).join(' '),
        confirmLabel: 'Clôturer',
        destructive: false,
      }
    }
    case 'version':
      return {
        title: `Supprimer la version ${confirmation.number} ?`,
        description: 'Cette version sera supprimée définitivement.',
        confirmLabel: 'Supprimer',
        destructive: true,
      }
    case 'comment':
      return {
        title: 'Supprimer ce commentaire ?',
        description: 'Le commentaire sera supprimé définitivement.',
        confirmLabel: 'Supprimer',
        destructive: true,
      }
    default:
      return {
        title: `Supprimer « ${decisionTitle} » ?`,
        description: 'Les votes, versions et commentaires seront supprimés définitivement.',
        confirmLabel: 'Supprimer',
        destructive: true,
      }
  }
}
