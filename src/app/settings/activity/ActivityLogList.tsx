import { useId, useState } from 'react'
import { AlertTriangle, ChevronDown, LogIn, LogOut, Pencil, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import {
  activityHistoryTarget,
  actorDisplayName,
  dayHeading,
  describeActivity,
  formatActivityDateTime,
  formatActivityTime,
  groupByParisDay,
  isAnonymousParticipationEntry,
  moduleLabel,
  type ActivityDecisionTitles,
  type ActivityLogEntry,
} from '@/lib/activity-log'

const EVENT_ICONS = {
  login: LogIn,
  logout: LogOut,
  create: Plus,
  update: Pencil,
  delete: Trash2,
} as const

interface ActivityLogListProps {
  entries: ActivityLogEntry[]
  /** Titres des décisions, pour la phrase d'une participation à un vote anonyme (BAR-478). */
  decisionTitles?: ActivityDecisionTitles
  now?: Date
  onShowActor: (email: string) => void
  onShowEntity: (entityType: string, entityId: string) => void
}

function ActivityRow({
  entry,
  day,
  decisionTitles,
  onShowActor,
  onShowEntity,
}: {
  entry: ActivityLogEntry
  day: string
  decisionTitles?: ActivityDecisionTitles
  onShowActor: ActivityLogListProps['onShowActor']
  onShowEntity: ActivityLogListProps['onShowEntity']
}) {
  const [expanded, setExpanded] = useState(false)
  const detailsId = useId()
  const sentence = describeActivity(entry, decisionTitles)
  const time = formatActivityTime(entry.occurred_at)
  const Icon = EVENT_ICONS[entry.event_type as keyof typeof EVENT_ICONS] ?? Pencil
  // Participation à un vote anonyme : aucun détail ni diff de la ligne (Charles, BAR-479 §3.1).
  const fields =
    entry.changed_fields?.length && !isAnonymousParticipationEntry(entry) ? entry.changed_fields.join(', ') : null
  const historyTarget = activityHistoryTarget(entry)

  return (
    <li className="border-b last:border-b-0">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={detailsId}
        aria-label={`${sentence}${entry.is_sensitive ? ' (sensible)' : ''}, ${day.toLowerCase()} ${time}`}
        onClick={() => setExpanded((v) => !v)}
        className="flex min-h-11 w-full items-start gap-3 px-1 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span
          aria-hidden="true"
          className={cn(
            'mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-foreground',
            entry.is_sensitive && 'bg-destructive/10 text-destructive'
          )}
        >
          {entry.is_sensitive ? <AlertTriangle className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm font-medium">{sentence}</span>
          <span className="mt-0.5 block text-xs text-foreground/70">
            {entry.is_sensitive && <span className="font-semibold text-destructive">Sensible · </span>}
            {moduleLabel(entry.module)}
            {fields && ` · ${fields}`}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-xs text-foreground/70">
          <time dateTime={entry.occurred_at}>{time}</time>
          <ChevronDown
            aria-hidden="true"
            className={cn('h-4 w-4 transition-transform', expanded && 'rotate-180')}
          />
        </span>
      </button>
      {expanded && (
        <div id={detailsId} className="space-y-2 pb-3 pl-12 pr-1 text-sm">
          <p>
            <time dateTime={entry.occurred_at}>{formatActivityDateTime(entry.occurred_at)}</time>{' '}
            <span className="text-foreground/70">(heure de Paris)</span>
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt className="text-foreground/70">Auteur</dt>
            <dd className="min-w-0 break-words">
              {actorDisplayName(entry)}
              {entry.actor_name && entry.actor_email ? ` (${entry.actor_email})` : ''}
            </dd>
            {fields && (
              <>
                <dt className="text-foreground/70">Champs modifiés</dt>
                <dd className="min-w-0 break-words">{fields}</dd>
              </>
            )}
          </dl>
          <div className="flex flex-wrap gap-2">
            {entry.actor_email && (
              <Button variant="outline" size="sm" onClick={() => onShowActor(entry.actor_email as string)}>
                Voir toute l’activité de {actorDisplayName(entry)}
              </Button>
            )}
            {historyTarget && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => onShowEntity(historyTarget.entityType, historyTarget.entityId)}
              >
                Voir l’historique de cet objet
              </Button>
            )}
          </div>
        </div>
      )}
    </li>
  )
}

/** Liste antéchronologique regroupée par jour (heure de Paris). */
export function ActivityLogList({ entries, decisionTitles, now, onShowActor, onShowEntity }: ActivityLogListProps) {
  return (
    <div className="space-y-2">
      {groupByParisDay(entries).map((group) => {
        const heading = dayHeading(group.day, now)
        return (
          <section key={group.day} aria-label={heading}>
            <h3 className="sticky top-0 z-10 bg-card py-1 text-xs font-semibold uppercase tracking-wider text-foreground/70">
              {heading}
            </h3>
            <ul>
              {group.entries.map((entry) => (
                <ActivityRow
                  key={entry.id}
                  entry={entry}
                  day={heading}
                  decisionTitles={decisionTitles}
                  onShowActor={onShowActor}
                  onShowEntity={onShowEntity}
                />
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
