import { EyeOff } from 'lucide-react'

import { cn } from '@/lib/utils'
import { ANONYMOUS_NOTICE_BODY, ANONYMOUS_NOTICE_LEAD, PRIVACY_STYLES } from './decision-ui'

/**
 * Bandeau du vote anonyme (spec Susan BAR-409 §3.2) : texte imposé (A7) **mot pour mot**,
 * jamais tronqué, replié ni fermable. `role="note"` : informatif, sans alerte ni annonce
 * `aria-live` à l'apparition (parcours Zoé §1.3).
 */
export function AnonymousNotice({ className }: { className?: string }) {
  return (
    <div
      role="note"
      aria-label="Vote anonyme"
      data-testid="anonymous-notice"
      className={cn('flex gap-2.5 rounded-lg border p-3 text-sm leading-relaxed', PRIVACY_STYLES.anonymous.notice, className)}
    >
      <EyeOff className={cn('mt-0.5 h-4 w-4 shrink-0', PRIVACY_STYLES.anonymous.iconColor)} aria-hidden="true" />
      <p>
        <strong className="font-semibold">{ANONYMOUS_NOTICE_LEAD}</strong> {ANONYMOUS_NOTICE_BODY}
      </p>
    </div>
  )
}
