import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { ChevronDown, ChevronUp, CirclePlus, RotateCcw, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { optionLabel, type DecisionOption } from '@/lib/decision-systems'
import { cn } from '@/lib/utils'
import { ordinalF } from '../../decision-preference-ui'
import { ballotFocus, centerInView, findByData, fromKeyboard, type BallotRevealHandle } from './ballot-focus'

/** Repère `bg-primary/10` sur la ligne déplacée (aucun en mouvement réduit), spec §3.2. */
const MOVED_HIGHLIGHT = 600

interface RankingBallotProps {
  options: readonly DecisionOption[]
  ranking: readonly string[]
  disabled?: boolean
  onChange: (ranking: string[]) => void
  /** Classement complet après un tap : le focus va sur « Valider mon vote » (`keyboard` : voir `ballotFocus`). */
  onComplete?: (keyboard: boolean) => void
  /** « Valider » incomplet : focus sur la 1re ligne de « À classer », centrée. */
  handleRef?: Ref<BallotRevealHandle>
}

type FocusTarget = { kind: 'unranked'; id: string | null } | { kind: 'action'; id: string; action: 'up' | 'down' | 'remove' }
/** `keyboard` : le geste qui déplace le focus venait du clavier, l'anneau s'affiche (`ballotFocus`). */
type FocusRequest = FocusTarget & { keyboard: boolean; seq: number }

const SECTION_TITLE = 'text-sm font-medium uppercase tracking-wide text-muted-foreground'
const LIST = 'divide-y divide-border overflow-hidden rounded-lg border border-border'

/**
 * Bulletin de Classer et d'Élimination (même bulletin, B2 ; parcours de Zoé BAR-875 §2, spec de
 * Susan BAR-876 §3). On touche les options dans son ordre de préférence, puis on ajuste avec
 * ↑ ↓ ; ✕ remet une option dans « À classer ». Pas de glisser-déposer. Le classement part
 * toujours vide, et la dernière option se place toute seule. Rien n'est envoyé ici (B3).
 */
export function RankingBallot({ options, ranking, disabled = false, onChange, onComplete, handleRef }: RankingBallotProps) {
  const rankedTitleId = useId()
  const unrankedTitleId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const [announcement, setAnnouncement] = useState('')
  const [moved, setMoved] = useState<string | null>(null)
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null)
  const highlightTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(highlightTimer.current), [])

  const byId = new Map(options.map((o) => [o.id, o]))
  const indexOf = new Map(options.map((o, i) => [o.id, i]))
  const ranked = ranking.filter((id) => byId.has(id))
  const unranked = options.filter((o) => !ranked.includes(o.id))
  const name = (id: string) => {
    const option = byId.get(id)
    return option ? optionLabel(option) : ''
  }

  const request = (next: FocusTarget, keyboard: boolean) => setFocusRequest((r) => ({ ...next, keyboard, seq: (r?.seq ?? 0) + 1 }))

  useEffect(() => {
    if (!focusRequest) return
    const root = rootRef.current
    if (focusRequest.kind === 'unranked') {
      const target =
        (focusRequest.id ? findByData(root, 'unrankedOption', focusRequest.id) : undefined) ??
        root?.querySelector<HTMLElement>('[data-unranked-option]')
      target?.focus(ballotFocus(focusRequest.keyboard))
      return
    }
    const row = findByData(root, 'rankOption', focusRequest.id)
    let target = row?.querySelector<HTMLButtonElement>(`[data-rank-action="${focusRequest.action}"]`)
    // Le bouton est devenu inactif (en haut ou en bas) : le focus passe sur l'autre flèche.
    if (target?.disabled && focusRequest.action !== 'remove') {
      target = row?.querySelector<HTMLButtonElement>(`[data-rank-action="${focusRequest.action === 'up' ? 'down' : 'up'}"]`)
    }
    target?.focus(ballotFocus(focusRequest.keyboard))
  }, [focusRequest])

  useImperativeHandle(
    handleRef,
    () => ({
      revealFirstMissing(keyboard) {
        const first = rootRef.current?.querySelector<HTMLElement>('[data-unranked-option]')
        if (!first) return
        first.focus(ballotFocus(keyboard, { preventScroll: true }))
        centerInView(first)
      },
    }),
    []
  )

  const add = (id: string, keyboard: boolean) => {
    if (disabled || ranked.includes(id)) return
    const next = [...ranked, id]
    const left = unranked.filter((o) => o.id !== id)
    let message = `${name(id)} : ${ordinalF(next.length)}.`
    if (left.length === 1) {
      // Dernière option restante : elle se place toute seule en dernier (B2, Classer et Élimination).
      next.push(left[0].id)
      message += ` ${name(left[0].id)} : ${ordinalF(next.length)}, dernière place.`
    } else if (left.length > 1) {
      message += ` Il en reste ${left.length}.`
    }
    onChange(next)
    setAnnouncement(message)
    if (next.length === options.length) {
      onComplete?.(keyboard)
      return
    }
    const position = unranked.findIndex((o) => o.id === id)
    const following = unranked[position + 1] ?? unranked[position - 1] ?? null
    request({ kind: 'unranked', id: following?.id ?? null }, keyboard)
  }

  const move = (id: string, delta: -1 | 1, keyboard: boolean) => {
    const from = ranked.indexOf(id)
    const to = from + delta
    if (disabled || from < 0 || to < 0 || to >= ranked.length) return
    const next = [...ranked]
    next[from] = next[to]
    next[to] = id
    onChange(next)
    setAnnouncement(`${name(id)} : ${ordinalF(to + 1)} sur ${options.length}.`)
    setMoved(id)
    window.clearTimeout(highlightTimer.current)
    highlightTimer.current = window.setTimeout(() => setMoved(null), MOVED_HIGHLIGHT)
    request({ kind: 'action', id, action: delta < 0 ? 'up' : 'down' }, keyboard)
  }

  const remove = (id: string, keyboard: boolean) => {
    const position = ranked.indexOf(id)
    if (disabled || position < 0) return
    const next = ranked.filter((x) => x !== id)
    onChange(next)
    setAnnouncement(`${name(id)} retiré du classement.`)
    // Focus : ✕ de la ligne suivante, sinon de la précédente, sinon la 1re ligne à classer.
    const neighbour = next[position] ?? next[position - 1]
    if (neighbour) request({ kind: 'action', id: neighbour, action: 'remove' }, keyboard)
    else request({ kind: 'unranked', id: null }, keyboard)
  }

  const reset = (keyboard: boolean) => {
    if (disabled) return
    onChange([])
    setAnnouncement('Classement vidé.')
    request({ kind: 'unranked', id: null }, keyboard)
  }

  return (
    <div ref={rootRef} className="space-y-4 md:max-w-2xl" data-testid="ballot-ranking">
      <section className="space-y-2">
        <h3 id={rankedTitleId} className={SECTION_TITLE}>
          Ton classement
        </h3>
        {ranked.length === 0 ? (
          <p className="rounded-lg border border-dashed border-input p-4 text-sm text-muted-foreground">Touche ta préférée pour commencer.</p>
        ) : (
          <ol aria-labelledby={rankedTitleId} className={LIST}>
            {ranked.map((id, position) => {
              const label = name(id)
              const i = indexOf.get(id) ?? position
              return (
                <li
                  key={id}
                  data-rank-option={id}
                  className={cn(
                    'flex min-h-14 items-center gap-2 bg-card py-1.5 pl-3 pr-1.5 motion-safe:transition-colors',
                    moved === id && 'motion-safe:bg-primary/10'
                  )}
                  data-testid={`ballot-ranked-${i}`}
                >
                  <span
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-semibold tabular-nums text-primary-foreground"
                    aria-hidden="true"
                  >
                    {position + 1}
                  </span>
                  <span className="min-w-0 flex-1 break-words text-base">
                    <span className="sr-only">{ordinalF(position + 1)} position : </span>
                    {label}
                  </span>
                  <div className="flex shrink-0 gap-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-11 w-11 disabled:opacity-40"
                      disabled={disabled || position === 0}
                      aria-label={`Monter ${label}`}
                      onClick={(e) => move(id, -1, fromKeyboard(e))}
                      data-rank-action="up"
                      data-testid={`ballot-rank-up-${i}`}
                    >
                      <ChevronUp className="h-5 w-5" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="h-11 w-11 disabled:opacity-40"
                      disabled={disabled || position === ranked.length - 1}
                      aria-label={`Descendre ${label}`}
                      onClick={(e) => move(id, 1, fromKeyboard(e))}
                      data-rank-action="down"
                      data-testid={`ballot-rank-down-${i}`}
                    >
                      <ChevronDown className="h-5 w-5" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-11 w-11 text-muted-foreground hover:text-foreground"
                      disabled={disabled}
                      aria-label={`Retirer ${label} du classement`}
                      onClick={(e) => remove(id, fromKeyboard(e))}
                      data-rank-action="remove"
                      data-testid={`ballot-rank-remove-${i}`}
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </Button>
                  </div>
                </li>
              )
            })}
          </ol>
        )}
      </section>

      {unranked.length > 0 && (
        <section className="space-y-2">
          <h3 id={unrankedTitleId} className={SECTION_TITLE}>
            À classer
          </h3>
          <ul aria-labelledby={unrankedTitleId} className={LIST}>
            {unranked.map((option) => {
              const label = optionLabel(option)
              const i = indexOf.get(option.id) ?? 0
              return (
                <li key={option.id}>
                  <button
                    type="button"
                    disabled={disabled}
                    aria-label={`Ajouter ${label} en ${ordinalF(ranked.length + 1)} position`}
                    onClick={(e) => add(option.id, fromKeyboard(e))}
                    className="flex min-h-12 w-full items-center gap-3 bg-card px-3 py-2 text-left text-base hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
                    data-unranked-option={option.id}
                    data-testid={`ballot-unranked-${i}`}
                  >
                    <CirclePlus className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                    <span className="min-w-0 flex-1 break-words">{label}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {ranked.length > 0 && (
        <Button
          type="button"
          variant="link"
          className="min-h-11 gap-1.5 px-0 text-muted-foreground"
          disabled={disabled}
          onClick={(e) => reset(fromKeyboard(e))}
          data-testid="ballot-rank-reset"
        >
          <RotateCcw className="h-4 w-4" aria-hidden="true" />
          Recommencer
        </Button>
      )}

      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </div>
  )
}

/** Classement en lecture seule (vote clos) : plus de ↑ ↓ ✕ (spec §4). */
export function RankingReadOnly({ options, ranking }: { options: readonly DecisionOption[]; ranking: readonly string[] }) {
  const byId = new Map(options.map((o) => [o.id, o]))
  const ranked = ranking.filter((id) => byId.has(id))
  return (
    <ol aria-label="Ton classement" className={cn(LIST, 'md:max-w-2xl')}>
      {ranked.map((id, position) => (
        <li key={id} className="flex min-h-11 items-center gap-2 bg-card px-3 py-1.5">
          <span
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border text-sm font-semibold tabular-nums text-foreground"
            aria-hidden="true"
          >
            {position + 1}
          </span>
          <span className="min-w-0 flex-1 break-words text-base">
            <span className="sr-only">{ordinalF(position + 1)} position : </span>
            {optionLabel(byId.get(id)!)}
          </span>
        </li>
      ))}
    </ol>
  )
}
