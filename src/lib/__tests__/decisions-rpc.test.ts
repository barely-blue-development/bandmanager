import { beforeEach, describe, expect, it, vi } from 'vitest'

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
  createDecision,
  DecisionRefusError,
  deleteDecision,
  deleteDecisionVersion,
  updateDecision,
  updateDecisionVersion,
} from '../decisions'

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
    ['updateDecision', () => updateDecision('d1', { status: 'closed' })],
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
