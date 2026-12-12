import { describe, expect, it } from 'vitest'

import { seedE2EDecisions } from '@/lib/e2e-decisions'

type Row = { yes?: number; maybe?: number; no?: number; votes?: number; ratings?: number }

describe('amorce E2E des décisions (BAR-207)', () => {
  it('chaque verdict figé est cohérent : votants = décompte, aucune option au-delà', () => {
    const { results } = seedE2EDecisions()
    expect(results.length).toBeGreaterThan(0)
    for (const r of results) {
      const tally = r.tally as unknown as { voters: number; options: Row[] }
      expect(r.voters_count, r.decision_id).toBe(tally.voters)
      expect(r.active_members_count - r.non_voters_count, r.decision_id).toBe(r.voters_count)
      for (const o of tally.options) {
        const answers = o.ratings ?? o.votes ?? (o.yes ?? 0) + (o.maybe ?? 0) + (o.no ?? 0)
        expect(answers, r.decision_id).toBeLessThanOrEqual(tally.voters)
      }
    }
  })

  it('« Pochette du single » : 2 votants pour 2 notes par option', () => {
    const note = seedE2EDecisions().results.find((r) => r.decision_id === 'e2e-note-close')!
    expect(note.voters_count).toBe(2)
  })
})
