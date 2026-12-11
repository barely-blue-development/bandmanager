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
