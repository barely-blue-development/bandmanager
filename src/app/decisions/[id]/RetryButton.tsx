import { Button } from '@/components/ui/button'

interface RetryButtonProps {
  /** Relecture en cours : le bouton l'indique et ne relance pas une seconde requête. */
  retrying: boolean
  onRetry: () => void
}

/** « Réessayer » d'un bloc de la fiche en erreur (options, verdict) — BAR-174. */
export function RetryButton({ retrying, onRetry }: RetryButtonProps) {
  return (
    <Button variant="outline" className="min-h-11" onClick={onRetry} disabled={retrying} aria-busy={retrying}>
      {retrying ? 'Chargement…' : 'Réessayer'}
    </Button>
  )
}

/** Options de vote illisibles : on le dit plutôt que d'afficher un bulletin vide (BAR-169, BAR-174). */
export function OptionsLoadError(props: RetryButtonProps) {
  return (
    <div role="alert" className="space-y-3 rounded-lg border border-border bg-card p-4 text-center" data-testid="decision-options-error">
      <p className="text-sm text-muted-foreground">Impossible d&apos;afficher les options de vote.</p>
      <RetryButton {...props} />
    </div>
  )
}

/**
 * Lot 6 nominatif ouvert, liste des votants illisible (decision_voters) : on le dit, sans
 * compteur. Compter les seuls bulletins lisibles (le tien) afficherait « 1/5 » (BAR-940).
 * Prend la place du compteur, de la barre et des avatars de `ParticipationSummary`, sous le
 * même titre. Même texte hors ligne : la fiche relit seule au retour du réseau (BAR-941).
 */
export function ParticipationLoadError(props: RetryButtonProps) {
  return (
    <section aria-label="Participation" className="space-y-3" data-testid="decision-participation-error">
      <h2 className="text-sm font-semibold">Participation</h2>
      <div role="alert" className="space-y-3">
        <p className="text-sm text-muted-foreground">Participation indisponible pour l&apos;instant.</p>
        <RetryButton {...props} />
      </div>
    </section>
  )
}

/** Décision close dont le résultat figé n'a pas pu être lu : jamais de verdict par défaut (BAR-174). */
export function VerdictLoadError(props: RetryButtonProps) {
  return (
    <div role="alert" className="space-y-3 rounded-lg border border-border bg-card p-4 text-center" data-testid="decision-verdict-error">
      <p className="text-sm text-muted-foreground">Impossible d&apos;afficher le résultat.</p>
      <RetryButton {...props} />
    </div>
  )
}
