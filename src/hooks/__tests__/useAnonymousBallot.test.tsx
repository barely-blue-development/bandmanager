import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

// Aucun appel réseau ici : l'envoi hors ligne s'arrête avant la RPC.
const rpcMock = vi.hoisted(() => vi.fn())
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: rpcMock, from: vi.fn() } }))

import { useAnonymousBallot } from '@/hooks/useAnonymousBallot'
import { emptyAnonymousDraft } from '@/lib/decision-participations'

type Props = Parameters<typeof useAnonymousBallot>[0]

const props = (patch: Partial<Props> = {}): Props => ({
  decisionId: 'd1',
  versionId: 'v1',
  system: 'approve_reject',
  optionIds: [],
  allowMultiple: false,
  hasVoted: false,
  recheckParticipation: vi.fn(async () => false),
  onChanged: vi.fn(),
  ...patch,
})

const onlineSpies: { mockRestore: () => void }[] = []
afterEach(() => {
  for (const spy of onlineSpies.splice(0)) spy.mockRestore()
})

/**
 * BAR-478 (remarque de Charles, BAR-479) : la participation peut être découverte par une
 * relecture, pas par l'envoi (vote fait depuis un autre appareil, fiche ouverte). La saisie ne
 * doit pas rester dans l'état React.
 */
describe('useAnonymousBallot — participation connue par relecture (BAR-478)', () => {
  it('la saisie est effacée dès que `hasVoted` passe à vrai, et la feuille se ferme', () => {
    const { result, rerender } = renderHook((p: Props) => useAnonymousBallot(p), { initialProps: props() })
    act(() => result.current.setDraft({ system: 'approve_reject', vote: 'reject' }))
    act(() => result.current.openSheet())
    expect(result.current.draft).toEqual({ system: 'approve_reject', vote: 'reject' })
    expect(result.current.sheetOpen).toBe(true)

    rerender(props({ hasVoted: true }))
    expect(result.current.draft).toEqual(emptyAnonymousDraft('approve_reject'))
    expect(result.current.sheetOpen).toBe(false)
    expect(result.current.voted).toBe(true)
    expect(rpcMock).not.toHaveBeenCalled()
  })

  it('bulletin à options : la saisie gardée pour « Réessayer » disparaît avec le message hors ligne', async () => {
    onlineSpies.push(vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false))
    const initial = props({ system: 'rating', optionIds: ['o1', 'o2'] })
    const { result, rerender } = renderHook((p: Props) => useAnonymousBallot(p), { initialProps: initial })
    act(() => result.current.setDraft({ system: 'rating', ratings: { o1: 2, o2: 5 } }))
    await act(async () => {
      await result.current.send()
    })
    // Hors ligne : rien n'est envoyé, la saisie reste en mémoire pour « Réessayer ».
    expect(rpcMock).not.toHaveBeenCalled()
    expect(result.current.error).toEqual({ kind: 'offline' })
    expect(result.current.draft).toEqual({ system: 'rating', ratings: { o1: 2, o2: 5 } })

    // Le vote est arrivé par un autre appareil : plus rien à réessayer.
    rerender({ ...initial, hasVoted: true })
    expect(result.current.draft).toEqual(emptyAnonymousDraft('rating'))
    expect(result.current.error).toBeNull()
    expect(result.current.voted).toBe(true)
  })
})
