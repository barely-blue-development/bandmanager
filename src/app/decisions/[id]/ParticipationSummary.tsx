import { useId, useState } from 'react'
import { Check, ChevronDown, Clock, Minus } from 'lucide-react'

import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { VOTE_CONFIG, type DecisionParticipation, type DecisionVoteValue } from '@/lib/decisions'
import { cn, nameInitials } from '@/lib/utils'
import { VOTE_ORDER, VOTE_STYLES } from '../decision-ui'

const MAX_AVATARS = 6

/**
 * Pastille de statut, 14 px, décalée de 4 px hors de l'avatar : elle ne couvre plus la 2ᵉ initiale.
 * `z-10` la garde au-dessus de l'avatar suivant dans la rangée empilée (Susan, BAR-461).
 */
function StatusDot({ status, isClosed }: { status: 'voted' | 'pending' | 'unknown'; isClosed: boolean }) {
  if (status === 'unknown') return null
  return (
    <span
      aria-hidden="true"
      data-testid="participation-status-dot"
      className={cn(
        'absolute -bottom-1 -right-1 z-10 flex h-3.5 w-3.5 items-center justify-center rounded-full ring-2 ring-background',
        status === 'voted' ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
      )}
    >
      {status === 'voted' ? (
        <Check className="h-2.5 w-2.5" />
      ) : isClosed ? (
        <Minus className="h-2.5 w-2.5" />
      ) : (
        <Clock className="h-2.5 w-2.5" />
      )}
    </span>
  )
}

/** Décision close : plus d'attente possible, le membre « n'a pas voté » (BAR-159). */
function pendingLabel(isClosed: boolean): string {
  return isClosed ? "N'a pas voté" : 'En attente'
}

function statusLabel(status: 'voted' | 'pending' | 'unknown', vote: DecisionVoteValue | null, isClosed: boolean): string {
  if (status === 'voted') return vote ? `A voté · ${VOTE_CONFIG[vote].label}` : 'A voté'
  if (status === 'pending') return pendingLabel(isClosed)
  return 'Statut non visible'
}

function participationLabel(voted: number, total: number): string {
  return `${voted} membre${voted > 1 ? 's' : ''} sur ${total} ${voted > 1 ? 'ont' : 'a'} voté`
}

/** « x/y ont voté » + barre + avatars des membres actifs (BAR-104, parcours §4 / visuel §6). */
export function ParticipationSummary({
  participation,
  isClosed = false,
}: {
  participation: DecisionParticipation
  /** Décision close : plus d'appel à voter (BAR-154). */
  isClosed?: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  const listId = useId()
  const { voted, total, members, pendingNames } = participation
  const percent = total > 0 ? Math.round((voted / total) * 100) : 0
  const visible = members.slice(0, MAX_AVATARS)
  const hidden = members.length - visible.length

  return (
    <section aria-label="Participation" className="space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">Participation</h2>
        <span className="text-sm text-muted-foreground" data-testid="participation-count">
          {voted}/{total} ont voté
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={participationLabel(voted, total)}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={voted}
        className="h-2 w-full overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${percent}%` }} />
      </div>

      {voted === 0 && (
        <p className="text-sm text-muted-foreground" data-testid="participation-empty">
          {isClosed ? 'Aucun vote' : <>Personne n&apos;a encore voté — sois le premier.</>}
        </p>
      )}

      {members.length > 0 && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => setExpanded((v) => !v)}
          className="-mx-1 flex min-h-11 w-[calc(100%+0.5rem)] items-center gap-3 rounded-md px-1 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {/* Chevauchement de 2 px : à 8 px, l'avatar suivant mangeait la 2ᵉ initiale (« MW » lu « MV »).
              `isolate` confine le `z-10` des pastilles à la rangée (Susan, BAR-461). */}
          <span className="isolate flex -space-x-0.5" aria-hidden="true" data-testid="participation-avatars">
            {visible.map(({ member, status }) => (
              <span key={member.email} className="relative">
                <Avatar className="h-8 w-8 ring-2 ring-background">
                  <AvatarFallback className="text-xs font-semibold">{nameInitials(member.name)}</AvatarFallback>
                </Avatar>
                <StatusDot status={status} isClosed={isClosed} />
              </span>
            ))}
            {hidden > 0 && (
              <Avatar className="h-8 w-8 ring-2 ring-background">
                <AvatarFallback className="bg-muted text-xs">+{hidden}</AvatarFallback>
              </Avatar>
            )}
          </span>
          <span className="flex-1 text-sm text-muted-foreground">{expanded ? 'Masquer le détail' : 'Voir qui a voté'}</span>
          <ChevronDown className={cn('h-4 w-4 text-muted-foreground transition-transform', expanded && 'rotate-180')} aria-hidden="true" />
        </button>
      )}

      {pendingNames.length > 0 && (
        <p className="text-sm" data-testid="pending-names">
          <span className="text-muted-foreground">{pendingLabel(isClosed)} : </span>
          {pendingNames.join(', ')}
        </p>
      )}

      <ul id={listId} hidden={!expanded} className="space-y-1">
        {members.map(({ member, status, vote }) => (
          <li key={member.email} className="flex min-h-11 items-center gap-3">
            <span className="relative">
              <Avatar className="h-8 w-8">
                <AvatarFallback className="text-xs font-semibold">{nameInitials(member.name)}</AvatarFallback>
              </Avatar>
              <StatusDot status={status} isClosed={isClosed} />
            </span>
            <span className="flex-1 text-sm font-medium">{member.name}</span>
            <span className="text-xs text-muted-foreground">{statusLabel(status, vote, isClosed)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Résultats Approuver / Abstention / Refus : barre empilée + chiffres en texte (visuel §2). */
export function VoteResults({ counts }: { counts: Record<DecisionVoteValue, number> }) {
  const total = counts.approve + counts.abstain + counts.reject
  if (total === 0) return null
  const summary = `${counts.approve} pour · ${counts.reject} contre · ${counts.abstain} abst.`
  return (
    <section aria-label="Résultats" className="space-y-2">
      <h2 className="text-sm font-semibold">Résultats</h2>
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        {VOTE_ORDER.filter((v) => counts[v] > 0).map((v) => (
          <div key={v} className={VOTE_STYLES[v].bar} style={{ width: `${(counts[v] / total) * 100}%` }} />
        ))}
      </div>
      <p className="text-sm text-muted-foreground" data-testid="vote-results">{summary}</p>
    </section>
  )
}
