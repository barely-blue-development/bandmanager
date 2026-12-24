import { EyeOff } from 'lucide-react'

import { ANONYMOUS_RESULT_THRESHOLD } from '@/lib/decision-participations'
import { ANONYMOUS_LABELS } from '../../decision-ui'

/**
 * « Résultat affiché après la clôture. » (spec Susan BAR-409 §5.2) : remplace les résultats
 * provisoires d'une décision anonyme ouverte. Pas de barre vide ni de chiffre fantôme.
 * Juste dessous, la ligne d'aide sur l'unanimité (BAR-497), toujours affichée ; la ligne
 * du seuil, qui disparaît au 3e vote, vient en dernier pour ne rien faire bouger au-dessus.
 */
export function AnonymousResultPending({ voters }: { voters: number }) {
  return (
    <div data-testid="anonymous-result-pending" className="flex items-start gap-2.5 rounded-md border border-dashed border-border p-3 text-sm">
      <EyeOff className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="space-y-1">
        <p className="font-medium">{ANONYMOUS_LABELS.resultPending}</p>
        <p className="text-muted-foreground" data-testid="anonymous-unanimity-hint">
          {ANONYMOUS_LABELS.unanimityHint}
        </p>
        {voters < ANONYMOUS_RESULT_THRESHOLD && <p className="text-muted-foreground">{ANONYMOUS_LABELS.threshold}</p>}
      </div>
    </div>
  )
}
