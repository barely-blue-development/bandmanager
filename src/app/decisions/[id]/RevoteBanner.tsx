import { RotateCcw } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { VOTE_CONFIG, type DecisionPrivacy, type DecisionVoteValue } from '@/lib/decisions'

interface RevoteBannerProps {
  /** Numéro de la version en cours (celle sur laquelle on revote). */
  currentVersion: number
  /** Ton dernier vote sur une version précédente. */
  previousVote: DecisionVoteValue
  previousVersion: number
  /** Affiche la version précédente (« Voir ce qui a changé »). */
  onShowPrevious: () => void
  /** Mode de la décision : jamais de bandeau en anonyme (un seul tour, A10). */
  privacy?: DecisionPrivacy
}

/**
 * Bandeau « Nouvelle version — revote » (spec Susan BAR-139 §3.2, parcours Zoé §3) :
 * visible tant que le membre n'a pas revoté sur la dernière version. Il n'existe pas en
 * vote anonyme (spec Susan BAR-409 §3.3) : il citerait le vote précédent, et une décision
 * anonyme n'a qu'un tour.
 */
export function RevoteBanner({ currentVersion, previousVote, previousVersion, onShowPrevious, privacy }: RevoteBannerProps) {
  if (privacy === 'anonymous') return null
  return (
    <div
      role="status"
      data-testid="decision-revote-banner"
      className="flex gap-2 rounded-lg border border-amber-600/40 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200"
    >
      <RotateCcw className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 space-y-1">
        <p className="font-semibold">Nouvelle version (V{currentVersion}) — revote</p>
        <p>
          Les votes ont été remis à zéro. Ton vote précédent : {VOTE_CONFIG[previousVote].label} (V{previousVersion}).
          Revote ci-dessous.
        </p>
        <Button
          type="button"
          variant="link"
          className="-ml-1 h-11 px-1 text-amber-900 underline dark:text-amber-200"
          onClick={onShowPrevious}
        >
          Voir ce qui a changé
        </Button>
      </div>
    </div>
  )
}
