import { useEffect, useRef, useState } from 'react'
import { ChevronLeft } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import type { VoteSystem } from '@/lib/decision-systems'
import { SYSTEM_CARDS } from '../decision-ui'

/** Conseil de l'assistant : un système et, pour Choisir, plusieurs réponses ou non. */
export interface WizardAdvice {
  system: VoteSystem
  allowMultiple?: boolean
}

type Step = 'q1' | 'q2' | { advice: WizardAdvice; from: 'q1' | 'q2' }

interface Answer {
  id: string
  label: string
  next: 'q2' | WizardAdvice
}

/** Textes du parcours lot 3 §1.3 (Zoé). */
const QUESTIONS: Record<'q1' | 'q2', { title: string; answers: Answer[] }> = {
  q1: {
    title: 'Vous décidez sur…',
    answers: [
      { id: 'single', label: 'Une seule proposition', next: { system: 'approve_reject' } },
      { id: 'dates', label: 'Des dates', next: { system: 'availability' } },
      { id: 'options', label: 'Plusieurs options', next: 'q2' },
    ],
  },
  q2: {
    title: 'Vous cherchez…',
    answers: [
      { id: 'winner', label: 'Un gagnant', next: { system: 'choice', allowMultiple: false } },
      { id: 'ranking', label: "Un classement ou l'avis de chacun sur chaque option", next: { system: 'rating' } },
      {
        id: 'consensus',
        label: 'Ce qui convient au plus grand nombre (consensus)',
        next: { system: 'choice', allowMultiple: true },
      },
    ],
  },
}

function adviceLabel(advice: WizardAdvice): string {
  const label = SYSTEM_CARDS[advice.system].label
  return advice.system === 'choice' && advice.allowMultiple ? `${label}, plusieurs réponses possibles` : label
}

interface SystemWizardProps {
  /** Sélectionne la carte conseillée ; elle reste modifiable ensuite. */
  onUse: (advice: WizardAdvice) => void
}

/**
 * « Je ne sais pas lequel choisir » (parcours lot 3 §1.3) : deux questions, une à la fois,
 * puis un conseil. Feuille en bas d'écran au téléphone, boîte de dialogue centrée au bureau.
 * Rien n'est imposé : « Utiliser ce système » présélectionne la carte, que l'on peut changer.
 * Échap et ✕ ferment ; Radix rend le focus au lien d'origine.
 */
export function SystemWizard({ onUse }: SystemWizardProps) {
  const [open, setOpen] = useState(false)
  const [step, setStep] = useState<Step>('q1')
  const titleRef = useRef<HTMLHeadingElement>(null)
  const focusTitle = useRef(false)

  // À chaque étape, le focus va sur le titre : le bouton touché vient de disparaître.
  useEffect(() => {
    if (!focusTitle.current) return
    focusTitle.current = false
    titleRef.current?.focus()
  }, [step])

  const go = (next: Step) => {
    focusTitle.current = true
    setStep(next)
  }

  const onOpenChange = (next: boolean) => {
    setOpen(next)
    if (next) setStep('q1')
  }

  const question = typeof step === 'string' ? QUESTIONS[step] : null
  const advice = typeof step === 'string' ? null : step.advice

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="link"
          className="min-h-11 px-0 text-sm"
          data-testid="decision-system-wizard-open"
        >
          Je ne sais pas lequel choisir
        </Button>
      </DialogTrigger>
      <DialogContent
        data-testid="decision-system-wizard"
        // Téléphone : feuille collée en bas ; bureau (md) : boîte centrée, comme les autres dialogues.
        className="bottom-0 left-0 top-auto w-full max-w-none translate-x-0 translate-y-0 rounded-b-none rounded-t-xl pb-[calc(1rem+env(safe-area-inset-bottom))] md:bottom-auto md:left-[50%] md:top-[50%] md:w-[calc(100vw-2rem)] md:max-w-lg md:translate-x-[-50%] md:translate-y-[-50%] md:rounded-lg md:pb-6"
      >
        <DialogDescription className="pr-8 text-sm text-muted-foreground">
          {question ? (step === 'q1' ? 'Question 1 sur 2' : 'Question 2 sur 2') : 'Notre conseil'}
        </DialogDescription>
        <DialogTitle asChild>
          <h2 ref={titleRef} tabIndex={-1} className="text-lg font-semibold outline-none" data-testid="decision-system-wizard-title">
            {question ? question.title : `On vous conseille : ${advice ? adviceLabel(advice) : ''}`}
          </h2>
        </DialogTitle>

        {question ? (
          <div className="mt-4 space-y-2">
            {question.answers.map((answer) => (
              <Button
                key={answer.id}
                type="button"
                variant="outline"
                className="h-auto min-h-14 w-full justify-start whitespace-normal py-3 text-left text-base"
                data-testid={`decision-system-wizard-${answer.id}`}
                onClick={() =>
                  go(answer.next === 'q2' ? 'q2' : { advice: answer.next, from: step === 'q2' ? 'q2' : 'q1' })
                }
              >
                {answer.label}
              </Button>
            ))}
            {step === 'q2' && (
              <Button type="button" variant="ghost" className="min-h-11" onClick={() => go('q1')}>
                <ChevronLeft className="mr-1 h-4 w-4" aria-hidden="true" />
                Retour
              </Button>
            )}
          </div>
        ) : advice && typeof step !== 'string' ? (
          <div className="mt-4 space-y-2">
            <p className="text-sm text-muted-foreground">
              {SYSTEM_CARDS[advice.system].description} Vous pourrez encore changer de système avant de publier.
            </p>
            <Button
              type="button"
              className="min-h-11 w-full"
              data-testid="decision-system-wizard-use"
              onClick={() => {
                onUse(advice)
                setOpen(false)
              }}
            >
              Utiliser ce système
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="min-h-11 w-full"
              onClick={() => go(step.from)}
            >
              <ChevronLeft className="mr-1 h-4 w-4" aria-hidden="true" />
              Retour
            </Button>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
