import { beforeEach, describe, expect, it, vi } from 'vitest'

// Accès de `decisions.ts` en mode E2E (harnais `?__e2e`) : aucune requête Supabase.
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), from: vi.fn() } }))
vi.mock('@/lib/e2e', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/e2e')>()),
  isE2EMode: () => true,
}))

import {
  closeDecision,
  getDecisionResult,
  listAllDecisionVotes,
  listDecisionVoteHistory,
  listDecisionVotes,
} from '../decisions'
import { E2E_LOT6_IDS, readE2EDecisions, writeE2EDecisions } from '../e2e-decisions'

/** Membre connecté du harnais (`getE2EUser`). */
const MOI = 'e2e@example.com'
const ids = E2E_LOT6_IDS

beforeEach(() => {
  window.localStorage.clear()
})

describe('decisions.ts en mode E2E, lot 6 (BAR-879)', () => {
  it('ne rend que son propre bulletin tant que la décision est ouverte, comme la base (L6-9)', async () => {
    expect(await listDecisionVotes(ids.mentionsOpen)).toEqual([])
    expect((await listDecisionVotes(ids.mentionsVoted)).map((v) => v.voter_email)).toEqual([MOI])
    expect((await listDecisionVoteHistory(ids.rankingVoted)).map((v) => v.voter_email)).toEqual([MOI])
    const all = await listAllDecisionVotes()
    expect(all.filter((v) => v.decision_id === ids.mentionsOpen)).toEqual([])
    expect(all.filter((v) => v.decision_id === ids.rankingVoted).map((v) => v.voter_email)).toEqual([MOI])
    // Close : tous les bulletins, pour « Voir le vote de chacun » (nominatif).
    expect(await listDecisionVotes(ids.m1)).toHaveLength(5)
  })

  it('laisse lisibles les bulletins des systèmes des lots 1 à 4 (résultat provisoire inchangé)', async () => {
    const db = readE2EDecisions()
    const leo = db.votes.find((v) => v.decision_id === ids.rankingOpen)!
    db.votes.push({ ...leo, id: 'vote-leo-choix', decision_id: 'e2e-choix', version_id: 'e2e-choix-v1', choice: { options: ['e2e-choix-o1'] } })
    writeE2EDecisions(db)
    expect((await listDecisionVotes('e2e-choix')).map((v) => v.voter_email)).toEqual(['leo@example.com'])
  })

  it('clôt une décision nominative du lot 6 sans vote en « no_result », avec un décompte figé', async () => {
    const r = await closeDecision(ids.rankingOpen8)
    expect(r.verdict).toBe('no_result')
    expect(await getDecisionResult(ids.rankingOpen8)).toMatchObject({ verdict: 'no_result', voters_count: 0 })
    expect(readE2EDecisions().decisions.find((d) => d.id === ids.rankingOpen8)?.status).toBe('closed')
  })

  it("n'invente pas de verdict quand des membres ont voté", async () => {
    await expect(closeDecision(ids.mentionsOpen)).rejects.toThrow(/non simulé/)
    expect(readE2EDecisions().decisions.find((d) => d.id === ids.mentionsOpen)?.status).toBe('open')
  })
})
