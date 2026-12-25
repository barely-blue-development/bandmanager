import { useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp, CircleX, Copy } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { toast } from '@/hooks/use-toast'
import type { DecisionResult } from '@/lib/decisions'
import { parsePreferenceTally, type EliminationTally, type MentionsTally, type RankingTally } from '@/lib/decision-preferences'
import type { DecisionOption, MentionValue, PreferenceSystem } from '@/lib/decision-systems'
import { cn } from '@/lib/utils'
import {
  eliminationResult,
  mentionsResult,
  rankingOrderText,
  rankingResult,
  type EliminationRoundView,
  type MentionResultRow,
  type RankingResultRow,
  type ResultStatus,
} from '../decision-preference-ui'
import {
  closeReasonLabel,
  MENTION_DOT,
  MENTION_LABEL,
  MENTION_ORDER,
  MENTION_VALUE,
  mentionLabel,
  mentionOf,
  SYSTEM_VERDICT_ICON,
  type VerdictView,
} from '../decision-ui'
import { HowComputed } from '../HowComputed'
import { DecisionVerdict } from './DecisionVerdict'

const SECTION_TITLE = 'text-sm font-medium uppercase tracking-wide text-muted-foreground'

/** Index de chaque option dans l'ordre de l'auteur (`data-testid`, spec Susan §10). */
function authorIndex(options: readonly { option_id: string; position: number }[]): Map<string, number> {
  return new Map([...options].sort((a, b) => a.position - b.position).map((o, i) => [o.option_id, i]))
}

/** Pastille de rang (spec Susan §6.1) : pleine pour le 1er rang, cerclée pour les autres. */
function RankPill({ rank }: { rank: number }) {
  return (
    <span
      className={cn(
        'flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums',
        rank === 1 ? 'bg-primary text-primary-foreground' : 'border border-border bg-card text-foreground'
      )}
      aria-hidden="true"
    >
      {rank}
    </span>
  )
}

function StatusBadge({ status }: { status: ResultStatus }) {
  if (status === 'winner') return <Badge>✓ Retenu</Badge>
  if (status === 'tied') return <Badge variant="outline">⚖️ Ex æquo</Badge>
  return null
}

function MentionDot({ value }: { value: MentionValue }) {
  return <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', MENTION_DOT[mentionOf(value)])} aria-hidden="true" />
}

/** Barre décorative : part des points (ou des votants), la valeur est toujours écrite à côté. */
function Bar({ ratio }: { ratio: number }) {
  return (
    <div aria-hidden="true" className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
      <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(1, Math.max(0, ratio)) * 100}%` }} />
    </div>
  )
}

// --- Mentions ---

/** Profil des mentions : un segment par mention reçue, de la meilleure à la moins bonne, repère à 50 %. */
function MentionProfile({ profile, testId }: { profile: readonly number[]; testId: string }) {
  return (
    <div className="relative" data-testid={testId}>
      <div aria-hidden="true" className="flex h-3 gap-px overflow-hidden rounded-full bg-muted">
        {MENTION_ORDER.map((mention) => {
          const n = profile[MENTION_VALUE[mention]] ?? 0
          return n > 0 ? <div key={mention} className={MENTION_DOT[mention]} style={{ flexGrow: n, flexBasis: 0 }} /> : null
        })}
      </div>
      <span aria-hidden="true" className="absolute -top-1 left-1/2 h-5 w-0.5 -translate-x-1/2 rounded-full bg-foreground" />
    </div>
  )
}

function MentionsDetail({ rows, tally }: { rows: MentionResultRow[]; tally: MentionsTally }) {
  const index = authorIndex(tally.options)
  return (
    <section className="space-y-3" data-testid="mention-results">
      <h3 className={SECTION_TITLE}>Détail</h3>
      <ul className="space-y-4">
        {rows.map((row) => (
          <li
            key={row.optionId}
            className="space-y-1.5 md:grid md:grid-cols-[1fr_16rem] md:items-center md:gap-x-4 md:space-y-0"
            data-testid="option-result-row"
          >
            <div className="flex flex-wrap items-center gap-2">
              {row.rank !== null && <RankPill rank={row.rank} />}
              <span className={cn('min-w-0 break-words text-sm', row.status === 'winner' && 'font-semibold')}>
                {row.rank !== null && <span className="sr-only">Rang {row.rank} : </span>}
                {row.label}
              </span>
              <StatusBadge status={row.status} />
              {row.majority !== null && (
                <span className="ml-auto flex shrink-0 items-center gap-1.5 text-sm font-medium">
                  <MentionDot value={row.majority} />
                  <span className="sr-only">mention majoritaire : </span>
                  {mentionLabel(row.majority)}
                </span>
              )}
            </div>
            <div className="space-y-1">
              <MentionProfile profile={row.profile} testId={`mention-profile-${index.get(row.optionId) ?? 0}`} />
              <p className="text-xs text-muted-foreground">{row.profileText}</p>
            </div>
          </li>
        ))}
      </ul>
      <ul aria-label="Légende des mentions" className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {MENTION_ORDER.map((mention) => (
          <li key={mention} className="flex items-center gap-1">
            <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', MENTION_DOT[mention])} aria-hidden="true" />
            {MENTION_LABEL[mention]}
          </li>
        ))}
      </ul>
    </section>
  )
}

// --- Classer ---

function RankingDetail({ rows }: { rows: RankingResultRow[] }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(rankingOrderText(rows))
      toast({ title: 'Ordre copié' })
    } catch {
      toast({ title: "Impossible de copier l'ordre", variant: 'destructive' })
    }
  }
  return (
    <section className="space-y-3" data-testid="ranking-results">
      <h3 className={SECTION_TITLE}>Classement du groupe</h3>
      <ol className="space-y-3">
        {rows.map((row) => (
          <li key={row.optionId} className="space-y-1" data-testid="option-result-row">
            <span className="sr-only">{row.srLabel}</span>
            <div aria-hidden="true" className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                {row.rank !== null && <RankPill rank={row.rank} />}
                <span className={cn('min-w-0 break-words text-sm', row.status === 'winner' && 'font-semibold')}>{row.label}</span>
                <StatusBadge status={row.status} />
                <span className="ml-auto shrink-0 text-sm font-medium tabular-nums">{row.value}</span>
              </div>
              <div className="flex items-center gap-3">
                <Bar ratio={row.ratio} />
              </div>
            </div>
            {row.firstPlacesLine && <p className="text-xs text-muted-foreground">{row.firstPlacesLine}</p>}
          </li>
        ))}
      </ol>
      {rows.length > 0 && typeof navigator !== 'undefined' && navigator.clipboard && (
        <Button type="button" variant="outline" className="h-11 gap-2" onClick={() => void copy()}>
          <Copy className="h-4 w-4" aria-hidden="true" />
          Copier l&apos;ordre
        </Button>
      )}
    </section>
  )
}

// --- Élimination ---

function RoundItem({ round }: { round: EliminationRoundView }) {
  const [open, setOpen] = useState(round.isLast)
  const Chevron = open ? ChevronUp : ChevronDown
  return (
    <li className="relative" data-testid={`elimination-round-${round.round}`}>
      <span
        aria-hidden="true"
        className={cn(
          'absolute -left-[27px] top-4 h-3 w-3 rounded-full',
          round.isLast ? 'bg-primary' : 'border-2 border-border bg-card'
        )}
      />
      <button
        type="button"
        aria-expanded={open}
        aria-label={round.accessibleName}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md py-1 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        <span className="min-w-0">
          <span className={cn('block break-words', (open || round.isLast) && 'font-semibold')}>{open ? round.expandedTitle : round.title}</span>
          {!open && <span className="block break-words text-xs text-muted-foreground">{round.pointsLine}</span>}
        </span>
        <Chevron className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
      {open && (
        <div className="space-y-2 pb-1 pt-1">
          {round.duelLine && <p className="text-sm">{round.duelLine}</p>}
          <ul className="space-y-2">
            {round.rows.map((row) => (
              <li key={row.optionId} className="space-y-1">
                <div className={cn('flex flex-wrap items-center gap-2 text-sm', row.eliminated && 'text-muted-foreground')}>
                  <span className={cn('min-w-0 break-words', row.status === 'winner' && 'font-semibold')}>{row.label}</span>
                  <StatusBadge status={row.status} />
                  {row.eliminated && (
                    <span className="flex items-center gap-1 text-xs">
                      <CircleX className="h-4 w-4 shrink-0" aria-hidden="true" />
                      Éliminée
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <Bar ratio={row.ratio} />
                  <span className="shrink-0 text-sm font-medium tabular-nums">{row.value}</span>
                </div>
              </li>
            ))}
          </ul>
          {round.tieBreak && <p className="text-sm text-foreground">{round.tieBreak}</p>}
        </div>
      )}
    </li>
  )
}

function EliminationDetail({ rounds }: { rounds: EliminationRoundView[] }) {
  return (
    <section className="space-y-3" data-testid="elimination-rounds">
      <h3 className={SECTION_TITLE}>Déroulé des tours</h3>
      <ol aria-label="Déroulé des tours, du dernier au premier" className="relative ml-2 space-y-2 border-l-2 border-border pl-5">
        {rounds.map((round) => (
          <RoundItem key={round.round} round={round} />
        ))}
      </ol>
    </section>
  )
}

// --- Verdict ---

interface PreferenceView {
  view: VerdictView
  detail: ReactNode
}

function preferenceView(
  system: PreferenceSystem,
  result: DecisionResult,
  options: readonly DecisionOption[],
  anonymous: boolean
): PreferenceView {
  const tally = parsePreferenceTally(system, result.tally)
  if (system === 'majority_judgment') {
    const mentions = tally as MentionsTally
    const { view, rows } = mentionsResult({ verdict: result.verdict, tally: mentions, options })
    return { view, detail: rows.length > 0 ? <MentionsDetail rows={rows} tally={mentions} /> : null }
  }
  if (system === 'ranking') {
    const { view, rows } = rankingResult({ verdict: result.verdict, tally: tally as RankingTally, options, anonymous })
    return { view, detail: rows.length > 0 ? <RankingDetail rows={rows} /> : null }
  }
  const { view, rounds } = eliminationResult({ verdict: result.verdict, tally: tally as EliminationTally, options })
  return { view, detail: rounds.length > 0 ? <EliminationDetail rounds={rounds} /> : null }
}

interface PreferenceVerdictProps {
  system: PreferenceSystem
  result: DecisionResult
  /** Options de la version figée (repli pour les libellés : le résultat les recopie). */
  options: readonly DecisionOption[]
  closedByName: string | null
  /** Anonyme : agrégat publié seulement (C6-a), aucun texte sur le vote de chacun (C10-c). */
  anonymous: boolean
  /** Sous le détail : « Voir le vote de chacun » et ton vote (nominatif seulement). */
  children?: ReactNode
}

/**
 * Verdict d'une décision Mentions, Classer ou Élimination close (parcours de Zoé BAR-875 §5,
 * spec de Susan BAR-876 §6). Tout vient du résultat figé par la base (`decision_results`) :
 * l'écran ne recalcule rien (C6-c).
 */
export function PreferenceVerdict({ system, result, options, closedByName, anonymous, children }: PreferenceVerdictProps) {
  const { view, detail } = preferenceView(system, result, options, anonymous)
  return (
    <DecisionVerdict
      verdict={view}
      icon={view.outcome === 'selected' ? SYSTEM_VERDICT_ICON[system] : undefined}
      closedAt={result.closed_at}
      versionNumber={result.version_number}
      closeLabel={closeReasonLabel(result.close_reason, closedByName)}
      dataOutcome={view.outcome}
    >
      <div className="space-y-4">
        {detail}
        <HowComputed system={system} />
        {children}
      </div>
    </DecisionVerdict>
  )
}

/** Une ligne par votant : « Ana : 1. B · 2. A · 3. C » (nominatif, décision close, parcours §5.4). */
export interface EachVoteLine {
  key: string
  name: string
  line: string
}

/**
 * « Voir le vote de chacun » : dépliant sous le détail, **seulement** pour une décision close et
 * nominative (C10-b). Le parent ne le rend jamais en anonyme.
 */
export function EachVote({ lines }: { lines: EachVoteLine[] }) {
  const [open, setOpen] = useState(false)
  if (lines.length === 0) return null
  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="link"
        className="-ml-1 min-h-11 gap-1 px-1"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        data-testid="each-vote-toggle"
      >
        {open ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
        Voir le vote de chacun
      </Button>
      {open && (
        <ul className="space-y-1 text-sm" data-testid="each-vote">
          {lines.map((l) => (
            <li key={l.key} className="break-words">
              <span className="font-medium">{l.name}</span> : {l.line}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
