import { describe, expect, it } from 'vitest'

import { OPTION_SYSTEMS, type VoteSystem } from '@/lib/decision-systems'
import { SYSTEM_ORDER } from '@/app/decisions/decision-ui'
import { HELPER_QUESTIONS, helperQuestion, helperWhy, type HelperResult } from '../system-helper'

/** Tous les conseils atteignables, réponse par réponse. */
function results(): HelperResult[] {
  return Object.values(HELPER_QUESTIONS).flatMap((q) =>
    q.answers.flatMap((a) => (typeof a.next === 'string' ? [] : [a.next]))
  )
}

describe('assistant « Je ne sais pas lequel choisir » (parcours BAR-875 §1.2)', () => {
  it('deux questions au plus, intitulées sans « sur 2 »', () => {
    expect(HELPER_QUESTIONS.q1.label).toBe('Question 1')
    expect(HELPER_QUESTIONS.q2a.label).toBe('Question 2')
    expect(HELPER_QUESTIONS.q2b.label).toBe('Question 2')
    // Une question 2 ne mène jamais à une 3e question.
    for (const q of [HELPER_QUESTIONS.q2a, HELPER_QUESTIONS.q2b]) {
      expect(q.answers.every((a) => typeof a.next !== 'string')).toBe(true)
    }
  })

  it('une réponse = un système : les 7 sont atteignables, Choisir avec ou sans plusieurs réponses', () => {
    const reached = new Set(results().map((r) => r.system))
    expect([...reached].sort()).toEqual([...SYSTEM_ORDER].sort())
    expect(results().filter((r) => r.system === 'choice').map((r) => !!r.allowMultiple).sort()).toEqual([false, false, true])
  })

  it('les clés des réponses sont uniques (data-testid system-helper-answer-…)', () => {
    const keys = Object.values(HELPER_QUESTIONS).flatMap((q) => q.answers.map((a) => a.key))
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('sans les systèmes du lot 6, ils ne sont pas conseillés', () => {
    const lot3: VoteSystem[] = ['approve_reject', ...OPTION_SYSTEMS]
    expect(helperQuestion('q2b', lot3).answers.map((a) => a.key)).toEqual(['all-that-fit', 'quick-favorite'])
    expect(helperQuestion('q1', lot3).answers).toHaveLength(4)
    expect(helperQuestion('q2b', SYSTEM_ORDER).answers).toHaveLength(5)
  })

  it('« Pourquoi » : Classer, Mentions, Élimination et plusieurs réponses ; la carte suffit pour les autres', () => {
    expect(helperWhy({ system: 'ranking' })).toBe("Tu obtiens l'ordre complet du groupe, pas seulement une gagnante.")
    expect(helperWhy({ system: 'majority_judgment' })).toBe('Une option rejetée par une partie du groupe a peu de chances de gagner.')
    expect(helperWhy({ system: 'elimination' })).toBe('Une option que le groupe préfère à chacune des autres gagne toujours.')
    expect(helperWhy({ system: 'choice', allowMultiple: true })).toBe('Chacun coche toutes celles qui lui vont.')
    expect(helperWhy({ system: 'choice', allowMultiple: false })).toBeNull()
    expect(helperWhy({ system: 'rating' })).toBeNull()
  })
})
