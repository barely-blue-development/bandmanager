import { useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from 'react'
import { Check, ChevronDown, ChevronUp, TriangleAlert } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { optionLabel, type DecisionOption, type MentionValue } from '@/lib/decision-systems'
import { cn } from '@/lib/utils'
import {
  MENTION_DOT,
  MENTION_LABEL,
  MENTION_ORDER,
  MENTION_VALUE,
  WARNING_TEXT,
  mentionLabel,
  mentionOf,
} from '../../decision-ui'
import { ballotFocus, centerInView, findByData, fromKeyboard, type BallotRevealHandle } from './ballot-focus'

/** Temps pendant lequel la mention choisie reste cochée avant l'option suivante (spec §2.4). */
export const MENTION_ADVANCE_DELAY = 250

interface MentionsBallotProps {
  options: readonly DecisionOption[]
  mentions: Readonly<Record<string, MentionValue>>
  disabled?: boolean
  /** Après un « Valider » incomplet : « ⚠ À évaluer » sur les lignes sans mention (spec §2.2). */
  showMissing?: boolean
  onChange: (optionId: string, value: MentionValue) => void
  /** Toutes les options ont une mention : le focus va sur « Valider mon vote » (`keyboard` : voir `ballotFocus`). */
  onComplete?: (keyboard: boolean) => void
  /** « Valider » avec des trous : déplie la 1re option sans mention, la centre et y met le focus. */
  handleRef?: Ref<BallotRevealHandle>
}

/** `keyboard` : le geste qui déplace le focus venait du clavier, l'anneau s'affiche (`ballotFocus`). */
type FocusRequest = { id: string; target: 'radio' | 'row'; center: boolean; keyboard: boolean; seq: number }

/** Prochaine option sans mention après `fromIndex`, en revenant au début. */
function nextMissing(
  options: readonly DecisionOption[],
  mentions: Readonly<Record<string, MentionValue>>,
  fromIndex: number
): DecisionOption | null {
  for (let k = 1; k <= options.length; k++) {
    const option = options[(fromIndex + k) % options.length]
    if (mentions[option.id] === undefined) return option
  }
  return null
}

/** Tabulation « itinérante » : un seul arrêt par groupe, sur la mention choisie (ou la première). */
const rovingTab = (checked: boolean, index: number, anyChecked: boolean) => (checked || (!anyChecked && index === 0) ? 0 : -1)

function rowName(label: string, value: MentionValue | undefined, missing: boolean): string {
  if (value !== undefined) return `${label}, mention : ${mentionLabel(value)}`
  return missing ? `${label}, à évaluer` : `${label}, pas de mention`
}

/**
 * Bulletin Mentions (parcours de Zoé BAR-875 §3, spec de Susan BAR-876 §2) : une seule option
 * dépliée à la fois, ses 6 mentions en grille 3 × 2 (une ligne de 6 sur bureau). Un tap retient
 * la mention **en mémoire** (rien n'est envoyé, B3), puis l'option suivante sans mention se
 * déplie. Les flèches changent seulement la mention, sans jamais replier ni avancer.
 */
export function MentionsBallot({
  options,
  mentions,
  disabled = false,
  showMissing = false,
  onChange,
  onComplete,
  handleRef,
}: MentionsBallotProps) {
  // Ouverture : la 1re option sans mention ; tout replié si le bulletin est complet (« Modifier »).
  const [expanded, setExpanded] = useState<string | null>(() => options.find((o) => mentions[o.id] === undefined)?.id ?? null)
  const [announcement, setAnnouncement] = useState('')
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const mentionsRef = useRef(mentions)
  useEffect(() => {
    mentionsRef.current = mentions
  }, [mentions])
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const requestFocus = (id: string, target: FocusRequest['target'], center: boolean, keyboard: boolean) =>
    setFocusRequest((r) => ({ id, target, center, keyboard, seq: (r?.seq ?? 0) + 1 }))

  // Focus après le rendu : la ligne visée vient d'être dépliée (ou repliée).
  useEffect(() => {
    if (!focusRequest) return
    const row = findByData(listRef.current, 'mentionOption', focusRequest.id)
    const element =
      focusRequest.target === 'radio'
        ? row?.querySelector<HTMLElement>('[role="radio"][tabindex="0"]')
        : row?.querySelector<HTMLElement>('button[aria-expanded="false"]')
    element?.focus(ballotFocus(focusRequest.keyboard, { preventScroll: true }))
    if (focusRequest.center) centerInView(row)
  }, [focusRequest])

  const reveal = (id: string, center: boolean, keyboard: boolean) => {
    setExpanded(id)
    requestFocus(id, 'radio', center, keyboard)
  }

  // Sans tableau de dépendances : la poignée suit chaque rendu (options et fonctions à jour).
  useImperativeHandle(handleRef, () => ({
    revealFirstMissing(keyboard) {
      const first = options.find((o) => mentionsRef.current[o.id] === undefined)
      if (first) reveal(first.id, true, keyboard)
    },
  }))

  const advance = (fromId: string, value: MentionValue, keyboard: boolean) => {
    const latest = { ...mentionsRef.current, [fromId]: value }
    const index = options.findIndex((o) => o.id === fromId)
    const done = `${mentionLabel(value)} pour ${optionLabel(options[index])}.`
    const next = nextMissing(options, latest, index)
    if (next) {
      setAnnouncement(`${done} Option suivante : ${optionLabel(next)}.`)
      reveal(next.id, true, keyboard)
    } else {
      setExpanded(null)
      setAnnouncement(`${done} Toutes les options ont une mention.`)
      onComplete?.(keyboard)
    }
  }

  const choose = (optionId: string, value: MentionValue, keyboard: boolean) => {
    if (disabled) return
    const already = mentions[optionId] === value
    if (!already) onChange(optionId, value)
    window.clearTimeout(timer.current)
    // Nouveau tap sur la mention déjà choisie : on passe tout de suite à la suite, sans effacer.
    timer.current = window.setTimeout(() => advance(optionId, value, keyboard), already ? 0 : MENTION_ADVANCE_DELAY)
  }

  /** Flèches : change la mention et déplace le focus, sans replier ni avancer (spec §2.4). */
  const onMentionKeys = (e: KeyboardEvent<HTMLButtonElement>, optionId: string) => {
    const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!delta || disabled) return
    const group = e.currentTarget.closest('[role="radiogroup"]')
    const radios = group ? Array.from(group.querySelectorAll<HTMLElement>('[role="radio"]')) : []
    const index = radios.indexOf(e.currentTarget)
    if (index < 0) return
    e.preventDefault()
    window.clearTimeout(timer.current)
    const nextIndex = (index + delta + MENTION_ORDER.length) % MENTION_ORDER.length
    onChange(optionId, MENTION_VALUE[MENTION_ORDER[nextIndex]])
    radios[nextIndex]?.focus()
  }

  return (
    <>
      <ul ref={listRef} aria-label="Mentions" className="space-y-2 md:max-w-2xl" data-testid="ballot-mentions">
        {options.map((option, i) => {
          const label = optionLabel(option)
          const value = mentions[option.id]
          const open = expanded === option.id
          return (
            <li key={option.id} data-mention-option={option.id} data-testid={`ballot-mention-row-${i}`}>
              {open ? (
                <div className="rounded-lg border-2 border-primary bg-card p-2">
                  <div className="flex items-center gap-2 pl-1">
                    <span className="min-w-0 flex-1 break-words text-base font-semibold">{label}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-11 w-11 shrink-0"
                      aria-expanded={true}
                      aria-label={`Replier ${label}`}
                      onClick={(e) => {
                        setExpanded(null)
                        requestFocus(option.id, 'row', false, fromKeyboard(e))
                      }}
                    >
                      <ChevronUp className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                  <div role="radiogroup" aria-label={`Mention pour ${label}`} className="mt-1.5 grid grid-cols-3 gap-1.5 md:grid-cols-6">
                    {MENTION_ORDER.map((mention, k) => {
                      const mentionValue = MENTION_VALUE[mention]
                      const checked = value === mentionValue
                      return (
                        <button
                          key={mention}
                          type="button"
                          role="radio"
                          aria-checked={checked}
                          tabIndex={rovingTab(checked, k, value !== undefined)}
                          disabled={disabled}
                          onClick={(e) => choose(option.id, mentionValue, fromKeyboard(e))}
                          onKeyDown={(e) => onMentionKeys(e, option.id)}
                          className={cn(
                            'flex min-h-11 min-w-0 items-center justify-center gap-1 rounded-md border border-input bg-card px-0.5 py-1 text-center text-[13px] font-semibold leading-tight text-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-60 sm:text-sm',
                            // Choisie : bordure, fond, coche et libellé ; jamais la couleur de mention seule.
                            checked && 'border-2 border-primary bg-primary/10 hover:bg-primary/10'
                          )}
                          data-testid={`ballot-mention-${i}-${mention}`}
                        >
                          {checked ? (
                            <Check className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                          ) : (
                            <span className={cn('h-2 w-2 shrink-0 rounded-full', MENTION_DOT[mention])} aria-hidden="true" />
                          )}
                          {MENTION_LABEL[mention]}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  aria-expanded={false}
                  aria-label={rowName(label, value, showMissing)}
                  disabled={disabled}
                  onClick={(e) => reveal(option.id, false, fromKeyboard(e))}
                  className="flex min-h-14 w-full items-center gap-3 rounded-lg border border-border bg-card px-3 py-2 text-left hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <span className="min-w-0 flex-1 break-words text-base font-medium">{label}</span>
                  {value !== undefined ? (
                    <span className="flex shrink-0 items-center gap-1.5 text-sm font-semibold text-foreground">
                      <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', MENTION_DOT[mentionOf(value)])} aria-hidden="true" />
                      {mentionLabel(value)}
                    </span>
                  ) : showMissing ? (
                    <span className={cn('flex shrink-0 items-center gap-1 text-sm font-medium', WARNING_TEXT)}>
                      <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />À évaluer
                    </span>
                  ) : (
                    <span className="shrink-0 text-sm text-muted-foreground">Pas de mention</span>
                  )}
                  <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
              )}
            </li>
          )
        })}
      </ul>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </>
  )
}

/** Bulletin Mentions en lecture seule (vote clos) : les lignes ne sont plus des boutons (spec §4). */
export function MentionsReadOnly({
  options,
  mentions,
}: {
  options: readonly DecisionOption[]
  mentions: Readonly<Record<string, MentionValue>>
}) {
  return (
    <ul aria-label="Tes mentions" className="space-y-2 md:max-w-2xl">
      {options.map((option) => {
        const value = mentions[option.id]
        return (
          <li key={option.id} className="flex min-h-11 items-center gap-3 rounded-lg border border-border bg-card px-3 py-2">
            <span className="min-w-0 flex-1 break-words text-base">{optionLabel(option)}</span>
            {value !== undefined ? (
              <span className="flex shrink-0 items-center gap-1.5 text-sm font-semibold text-foreground">
                <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', MENTION_DOT[mentionOf(value)])} aria-hidden="true" />
                {mentionLabel(value)}
              </span>
            ) : (
              <span className="shrink-0 text-sm text-muted-foreground">Pas de mention</span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
