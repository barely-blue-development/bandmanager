import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Faux client Supabase : rpc() et une chaîne from().update/delete().eq().select().
const rpcMock = vi.hoisted(() => vi.fn())
const resultat = vi.hoisted(() => ({ current: { data: null as unknown, error: null as unknown } }))
const fromMock = vi.hoisted(() =>
  vi.fn(() => {
    const chaine = {
      update: vi.fn(() => chaine),
      delete: vi.fn(() => chaine),
      eq: vi.fn(() => chaine),
      select: vi.fn(() => Promise.resolve(resultat.current)),
    }
    return chaine
  })
)
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: rpcMock, from: fromMock } }))

import {
  addDecisionVersion,
  closeDecision,
  createDecision,
  deleteDecisionVote,
  DecisionRefusError,
  deleteDecision,
  deleteDecisionVersion,
  listDecisionVotes,
  updateDecision,
  updateDecisionVersion,
  upsertDecisionVote,
} from '../decisions'
import { E2E_DECISIONS_KEY } from '../e2e-decisions'

beforeEach(() => {
  rpcMock.mockReset()
  fromMock.mockClear()
  resultat.current = { data: null, error: null }
})

describe('createDecision (RPC create_decision, BAR-107)', () => {
  it('crée la décision et ses versions en un seul appel', async () => {
    const decision = { id: 'd1', title: 'Date du concert' }
    rpcMock.mockResolvedValue({ data: decision, error: null })

    const res = await createDecision(
      { title: 'Date du concert', description: null, template_type: 'date', deadline: '2027-01-01T20:00:00Z' },
      [
        { title: 'A', date_option: '2027-01-10T20:00:00Z', is_active: true },
        { title: 'B', tags: ['x'] },
      ]
    )

    expect(res).toBe(decision)
    expect(rpcMock).toHaveBeenCalledTimes(1)
    expect(rpcMock).toHaveBeenCalledWith('create_decision', {
      p_title: 'Date du concert',
      p_template_type: 'date',
      p_description: undefined,
      p_deadline: '2027-01-01T20:00:00Z',
      p_versions: [
        { title: 'A', date_option: '2027-01-10T20:00:00Z', is_active: true },
        { title: 'B', tags: ['x'] },
      ],
    })
    // Plus aucun insert direct dans decisions ni decision_versions.
    expect(fromMock).not.toHaveBeenCalled()
  })

  it("n'envoie ni created_by, ni status, ni version_number", async () => {
    rpcMock.mockResolvedValue({ data: { id: 'd1' }, error: null })
    await createDecision({ title: 'T', description: 'ctx', template_type: 'binary', deadline: null }, [{ title: 'V' }])
    const args = rpcMock.mock.calls[0][1]
    expect(JSON.stringify(args)).not.toMatch(/created_by|status|version_number/)
    expect(args.p_description).toBe('ctx')
    expect(args.p_deadline).toBeUndefined()
  })

  it("propage l'erreur de la base", async () => {
    const erreur = { code: '42501', message: 'new row violates row-level security policy' }
    rpcMock.mockResolvedValue({ data: null, error: erreur })
    await expect(
      createDecision({ title: 'T', description: null, template_type: 'binary', deadline: null }, [{}])
    ).rejects.toBe(erreur)
  })
})

describe('addDecisionVersion (RPC add_decision_version, BAR-107)', () => {
  it('laisse la base attribuer le numéro', async () => {
    const version = { id: 'v2', version_number: 2 }
    rpcMock.mockResolvedValue({ data: version, error: null })
    const res = await addDecisionVersion('d1', { title: 'V2', is_active: false })
    expect(res).toBe(version)
    expect(rpcMock).toHaveBeenCalledWith('add_decision_version', {
      p_decision_id: 'd1',
      p_version: { title: 'V2', is_active: false },
    })
  })

  it("propage l'erreur de la base", async () => {
    const erreur = { code: '42501', message: 'new row violates row-level security policy' }
    rpcMock.mockResolvedValue({ data: null, error: erreur })
    await expect(addDecisionVersion('d1', {})).rejects.toBe(erreur)
  })
})

describe('refus silencieux de la RLS (aucune ligne touchée)', () => {
  const cas: Array<[string, () => Promise<void>]> = [
    ['updateDecision', () => updateDecision('d1', { title: 'x' })],
    ['deleteDecision', () => deleteDecision('d1')],
    ['updateDecisionVersion', () => updateDecisionVersion('v1', { title: 'x' })],
    ['deleteDecisionVersion', () => deleteDecisionVersion('v1')],
  ]

  it.each(cas)('%s lève DecisionRefusError quand rien n’est modifié', async (_nom, appel) => {
    resultat.current = { data: [], error: null }
    await expect(appel()).rejects.toBeInstanceOf(DecisionRefusError)
  })

  it.each(cas)('%s réussit quand une ligne est modifiée', async (_nom, appel) => {
    resultat.current = { data: [{ id: 'x' }], error: null }
    await expect(appel()).resolves.toBeUndefined()
  })
})

describe('moteur de vote (BAR-140)', () => {
  it('createDecision transmet les réglages et la clé d’idempotence', async () => {
    rpcMock.mockResolvedValue({ data: { id: 'd1' }, error: null })
    await createDecision(
      {
        title: 'T',
        description: null,
        template_type: 'binary',
        deadline: null,
        subject: 'question',
        vote_system: 'approve_reject',
        privacy: 'nominative',
        auto_close_when_all_voted: false,
        client_request_id: 'c1',
      },
      [{ title: 'V' }]
    )
    expect(rpcMock.mock.calls[0][1]).toMatchObject({
      p_subject: 'question',
      p_vote_system: 'approve_reject',
      p_privacy: 'nominative',
      p_auto_close_when_all_voted: false,
      p_client_request_id: 'c1',
    })
  })

  it('le vote passe par cast_decision_vote, sans user_id (auth.uid() côté base)', async () => {
    rpcMock.mockResolvedValue({ data: {}, error: null })
    await upsertDecisionVote('d1', 'u1', 'approve', 'v2')
    expect(rpcMock).toHaveBeenCalledWith('cast_decision_vote', {
      p_decision_id: 'd1',
      p_vote: 'approve',
      p_version_id: 'v2',
    })
    expect(fromMock).not.toHaveBeenCalled()
  })

  it('le retrait passe par retract_decision_vote', async () => {
    rpcMock.mockResolvedValue({ data: true, error: null })
    await deleteDecisionVote('d1', 'u1', 'v2')
    expect(rpcMock).toHaveBeenCalledWith('retract_decision_vote', { p_decision_id: 'd1', p_version_id: 'v2' })
  })

  it('une version dépassée remonte l’erreur de la base', async () => {
    const erreur = { code: 'P0001', message: 'decision_version_outdated' }
    rpcMock.mockResolvedValue({ data: null, error: erreur })
    await expect(upsertDecisionVote('d1', 'u1', 'reject', 'v1')).rejects.toBe(erreur)
  })

  it('la clôture passe par close_decision et renvoie le résultat figé', async () => {
    const r = { decision_id: 'd1', verdict: 'rejected' }
    rpcMock.mockResolvedValue({ data: r, error: null })
    await expect(closeDecision('d1')).resolves.toBe(r)
    expect(rpcMock).toHaveBeenCalledWith('close_decision', { p_decision_id: 'd1' })
  })

  it('updateDecision({ status: "closed" }) clôt par la RPC, sans UPDATE direct du statut', async () => {
    rpcMock.mockResolvedValue({ data: { decision_id: 'd1' }, error: null })
    await updateDecision('d1', { status: 'closed' })
    expect(rpcMock).toHaveBeenCalledWith('close_decision', { p_decision_id: 'd1' })
    expect(fromMock).not.toHaveBeenCalled()
  })

  it('updateDecision({ status: "open" }) est refusé : la clôture est définitive', async () => {
    await expect(updateDecision('d1', { status: 'open' })).rejects.toThrow('decision_closed_final')
    expect(rpcMock).not.toHaveBeenCalled()
  })
})

describe('vote Pour / Contre : base ou harnais ?__e2e (BAR-1003)', () => {
  /** Mode E2E (`isE2EMode`) : `?__e2e` dans l'URL, retenu ensuite pour la session. */
  function modeE2E(actif: boolean) {
    window.sessionStorage.clear()
    window.localStorage.clear()
    window.history.pushState({}, '', actif ? '/decisions/e2e-pour?__e2e' : '/decisions/d1')
  }

  afterEach(() => modeE2E(false))

  it('hors ?__e2e : cast_decision_vote, rien dans le harnais', async () => {
    modeE2E(false)
    rpcMock.mockResolvedValue({ data: {}, error: null })
    await upsertDecisionVote('d1', 'u1', 'approve', 'v2')
    expect(rpcMock).toHaveBeenCalledTimes(1)
    expect(rpcMock).toHaveBeenCalledWith('cast_decision_vote', {
      p_decision_id: 'd1',
      p_vote: 'approve',
      p_version_id: 'v2',
    })
    expect(window.localStorage.getItem(E2E_DECISIONS_KEY)).toBeNull()
  })

  it('en ?__e2e : le vote, son changement et son retrait passent par le harnais, sans appel à la base', async () => {
    modeE2E(true)
    const mien = async () => (await listDecisionVotes('e2e-pour')).map((v) => [v.version_id, v.vote])
    await upsertDecisionVote('e2e-pour', 'u1', 'approve', 'e2e-pour-v1')
    expect(await mien()).toEqual([['e2e-pour-v1', 'approve']])
    await upsertDecisionVote('e2e-pour', 'u1', 'reject', 'e2e-pour-v1')
    expect(await mien()).toEqual([['e2e-pour-v1', 'reject']])
    await deleteDecisionVote('e2e-pour', 'u1', 'e2e-pour-v1')
    expect(await mien()).toEqual([])
    expect(rpcMock).not.toHaveBeenCalled()
    expect(fromMock).not.toHaveBeenCalled()
  })
})
