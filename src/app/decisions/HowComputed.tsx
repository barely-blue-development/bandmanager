import { useId, useState } from 'react'
import { ChevronRight, CircleHelp } from 'lucide-react'

import { isPreferenceSystem, type BallotSystem } from '@/lib/decision-systems'
import { cn } from '@/lib/utils'
import { PREFERENCE_HOW_COMPUTED } from './decision-preference-ui'
import { COMMON_RULE, howComputed } from './decision-results-ui'

/**
 * « Comment le résultat est calculé ? » (maquettes BAR-167 §5.2) : dépliant sur place,
 * disponible hors ligne. Textes validés par Zoé, alignés sur les règles de BAR-163, et pour le
 * lot 6 sur le cadrage BAR-874 (exemples chiffrés à 5 votants, parcours BAR-875 §5.6).
 */
export function HowComputed({ system, allowMultiple = false }: { system: BallotSystem; allowMultiple?: boolean }) {
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const text = isPreferenceSystem(system) ? PREFERENCE_HOW_COMPUTED[system] : howComputed(system, allowMultiple)
  return (
    <div data-testid="decision-how-computed">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
        className="-ml-1 flex min-h-11 items-center gap-1.5 rounded-md px-1 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      >
        <ChevronRight className={cn('h-4 w-4 transition-transform', open && 'rotate-90')} aria-hidden="true" />
        <CircleHelp className="h-4 w-4" aria-hidden="true" />
        Comment le résultat est calculé ?
      </button>
      <div id={panelId} hidden={!open} className="space-y-2 pb-1 pt-1 text-sm">
        <p className="font-medium">{text.title}</p>
        <p>{text.rule}</p>
        <p className="italic text-muted-foreground">{text.example}</p>
        <p className="text-muted-foreground">{COMMON_RULE}</p>
      </div>
    </div>
  )
}
