import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, CircleHelp, X } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import type { VoteSystem } from '@/lib/decision-systems'
import { cn } from '@/lib/utils'
import { SYSTEM_CARDS } from '../decision-ui'
import { helperQuestion, helperWhy, type HelperAnswer, type HelperQuestion, type HelperResult, type HelperStep } from './system-helper'

/**
 * Feuille du lot 5 (ancrée en bas sur téléphone, centrée à partir de `sm`, 480 px), avec un
 * ✕ de 44 px à la place de la croix de 16 px de `DialogContent` (dernier enfant direct, masqué).
 */
const SHEET =
  'bottom-0 left-0 top-auto max-h-[85dvh] w-full max-w-none translate-x-0 translate-y-0 space-y-4 rounded-b-none rounded-t-xl border-x-0 border-b-0 pb-[max(1rem,env(safe-area-inset-bottom))] sm:bottom-auto sm:left-[50%] sm:top-[50%] sm:w-[calc(100vw-2rem)] sm:max-w-[480px] sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-lg sm:border sm:pb-6 [&>button:last-child]:hidden'

// `ring-offset-background` : sans lui, le décalage de l'anneau est blanc en sombre (BAR-952).
const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background'

type Exit = { action: 'use'; system: VoteSystem } | { action: 'all' }

interface SystemHelperProps {
  /** Systèmes proposés sur cette base : l'assistant n'en conseille pas d'autre. */
  systems: readonly VoteSystem[]
  /** « Utiliser X » : choisit la carte (et « Plusieurs réponses » pour Choisir une option). */
  onUse: (result: HelperResult) => void
  /** « Voir tous les systèmes » : ouvre « Plus de systèmes ». */
  onShowAll: () => void
  /** Focus en sortie : sur la carte conseillée (« Utiliser »), sinon sur la carte cochée. */
  onExitFocus: (system: VoteSystem | null) => void
}

/**
 * Assistant « Je ne sais pas lequel choisir » (parcours de Zoé BAR-875 §1.2, spec de Susan
 * BAR-876 §1.3). Les réponses sont des boutons : un tap passe à l'écran suivant. Il ne touche
 * ni au titre ni aux options, et ne garde pas les réponses d'une ouverture à l'autre.
 */
export function SystemHelper({ systems, onUse, onShowAll, onExitFocus }: SystemHelperProps) {
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<HelperStep | 'result'>('q1')
  const [answers, setAnswers] = useState<Partial<Record<HelperStep, string>>>({})
  const [result, setResult] = useState<{ value: HelperResult; from: HelperStep } | null>(null)
  const exit = useRef<Exit | null>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)

  // À chaque écran, le focus va sur le titre (question ou conseil), qui est annoncé.
  useEffect(() => {
    if (open) titleRef.current?.focus()
  }, [open, step])

  const onOpenChange = (next: boolean) => {
    if (next) {
      setStep('q1')
      setAnswers({})
      setResult(null)
      exit.current = null
    }
    setOpen(next)
  }

  const answer = (question: HelperQuestion, choice: HelperAnswer) => {
    setAnswers((prev) => ({ ...prev, [question.step]: choice.key }))
    if (typeof choice.next === 'string') {
      setStep(choice.next)
    } else {
      setResult({ value: choice.next, from: question.step })
      setStep('result')
    }
  }

  const back = () => setStep(step === 'result' ? (result?.from ?? 'q1') : 'q1')

  const leave = (next: Exit) => {
    exit.current = next
    if (next.action === 'use' && result) onUse(result.value)
    else onShowAll()
    setOpen(false)
  }

  const header = (left: ReactNode) => (
    <div className="flex items-center justify-between gap-2">
      {left}
      <DialogClose asChild>
        <Button type="button" variant="ghost" size="icon" className="-mr-2 h-11 w-11 shrink-0" aria-label="Fermer">
          <X className="h-5 w-5" aria-hidden="true" />
        </Button>
      </DialogClose>
    </div>
  )

  let body: ReactNode
  if (step === 'result' && result) {
    const card = SYSTEM_CARDS[result.value.system]
    const Icon = card.icon
    const why = helperWhy(result.value)
    body = (
      <>
        {header(
          <DialogTitle ref={titleRef} tabIndex={-1} className="text-sm font-normal leading-normal text-muted-foreground focus:outline-none">
            On te conseille<span className="sr-only"> : {card.label}</span>
          </DialogTitle>
        )}
        <div className="space-y-1 rounded-lg border-2 border-primary bg-primary/10 p-4" data-testid="system-helper-result">
          <p className="flex items-center gap-2">
            <Icon className="h-4 w-4 shrink-0 text-foreground" aria-hidden="true" />
            <span className="text-base font-semibold">{card.label}</span>
          </p>
          {result.value.system === 'choice' && result.value.allowMultiple && (
            <p className="text-sm font-medium text-foreground">Plusieurs réponses possibles</p>
          )}
          <p className="text-sm text-foreground">{card.description}</p>
        </div>
        {why && (
          <p className="text-sm text-foreground">
            <span className="font-medium">Pourquoi : </span>
            {why}
          </p>
        )}
        {/* Téléphone : « Utiliser », puis « Voir tous les systèmes », puis « Retour » ; bureau : côte à côte, à droite. */}
        <DialogFooter className="sm:items-center">
          <Button type="button" variant="outline" className="h-11 w-full sm:w-auto" onClick={back}>
            Retour
          </Button>
          <Button type="button" variant="link" className="min-h-11 w-full sm:w-auto" onClick={() => leave({ action: 'all' })}>
            Voir tous les systèmes
          </Button>
          <Button
            type="button"
            className="h-12 w-full sm:w-auto"
            onClick={() => leave({ action: 'use', system: result.value.system })}
            data-testid="system-helper-use"
          >
            Utiliser {card.label}
          </Button>
        </DialogFooter>
      </>
    )
  } else {
    const question = helperQuestion(step === 'result' ? 'q1' : step, systems)
    body = (
      <>
        {header(<p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{question.label}</p>)}
        <DialogTitle ref={titleRef} tabIndex={-1} className="leading-snug focus:outline-none">
          {question.title}
        </DialogTitle>
        <div className="space-y-2">
          {question.answers.map((choice) => {
            const pressed = answers[question.step] === choice.key
            return (
              <button
                key={choice.key}
                type="button"
                // Réponse déjà donnée (retour en arrière) : cochée.
                aria-pressed={pressed || undefined}
                onClick={() => answer(question, choice)}
                className={cn(
                  'flex min-h-14 w-full items-center gap-3 rounded-lg border border-input bg-card px-4 py-2 text-left text-base font-medium text-foreground hover:bg-accent',
                  FOCUS_RING,
                  pressed && 'border-2 border-primary bg-primary/10 px-[15px] hover:bg-primary/10'
                )}
                data-testid={`system-helper-answer-${choice.key}`}
              >
                <span className="min-w-0 flex-1">
                  {choice.label}
                  {choice.precision && <span className="text-sm font-normal text-muted-foreground"> {choice.precision}</span>}
                </span>
                {pressed && <Check className="ml-auto h-[18px] w-[18px] shrink-0 text-primary" aria-hidden="true" />}
              </button>
            )
          })}
        </div>
        {question.step !== 'q1' && (
          <DialogFooter>
            <Button type="button" variant="outline" className="h-11 w-full sm:w-auto" onClick={back}>
              Retour
            </Button>
          </DialogFooter>
        )}
      </>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <button
          type="button"
          className={cn('inline-flex min-h-11 items-center gap-1.5 rounded-sm text-sm font-medium text-primary hover:underline', FOCUS_RING)}
          data-testid="system-helper-open"
        >
          <CircleHelp className="h-4 w-4 shrink-0" aria-hidden="true" />
          Je ne sais pas lequel choisir
        </button>
      </DialogTrigger>
      <DialogContent
        className={SHEET}
        data-testid="system-helper-sheet"
        onOpenAutoFocus={(event) => {
          // Focus sur le titre de la question, pas sur ✕ (parcours §1.4).
          event.preventDefault()
          titleRef.current?.focus()
        }}
        onCloseAutoFocus={(event) => {
          const next = exit.current
          exit.current = null
          // ✕ et Échap : le focus revient au lien (comportement de Radix).
          if (!next) return
          event.preventDefault()
          onExitFocus(next.action === 'use' ? next.system : null)
        }}
      >
        {body}
      </DialogContent>
    </Dialog>
  )
}
