import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

import type { ConcertPreparationMemberChecklistStatus } from '@/lib/concert-preparation-members'

const listConcertPreparationMemberStatuses = vi.fn()
const setConcertPreparationMemberChecklistStatus = vi.fn()

vi.mock('@/lib/concert-preparation-members', () => ({
  listConcertPreparationMemberStatuses: (...args: unknown[]) => listConcertPreparationMemberStatuses(...args),
  setConcertPreparationMemberChecklistStatus: (...args: unknown[]) => setConcertPreparationMemberChecklistStatus(...args),
}))

import { useConcertPreparationMembers } from '@/hooks/useConcertPreparationMembers'

const status = (memberEmail: string, isCompleted = false): ConcertPreparationMemberChecklistStatus => ({
  memberEmail,
  memberName: null,
  isCompleted,
  completedAt: isCompleted ? '2026-12-25T10:00:00Z' : null,
})

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

beforeEach(() => {
  listConcertPreparationMemberStatuses.mockReset()
  setConcertPreparationMemberChecklistStatus.mockReset()
})

// BAR-965 : la page Préparation reste montée quand on passe d'un concert à l'autre
// (lien d'une notification, par exemple) ; les statuts de l'ancien concert ne s'affichent pas.
describe('useConcertPreparationMembers — passage d’un concert à l’autre', () => {
  it('repasse en lecture et n’expose pas les statuts du concert précédent', async () => {
    const next = deferred<ConcertPreparationMemberChecklistStatus[]>()
    listConcertPreparationMemberStatuses.mockResolvedValueOnce([status('leo@bandmanager.test')]).mockReturnValueOnce(next.promise)
    const { result, rerender } = renderHook(({ id }) => useConcertPreparationMembers(id), { initialProps: { id: 'c1' } })
    await waitFor(() => expect(result.current.loadState).toBe('ready'))

    rerender({ id: 'c2' })

    expect(result.current.loadState).toBe('loading')
    expect(result.current.statuses).toEqual([])
    await act(async () => next.resolve([status('nina@bandmanager.test', true)]))
    expect(result.current.loadState).toBe('ready')
    expect(result.current.statuses).toEqual([status('nina@bandmanager.test', true)])
    expect(listConcertPreparationMemberStatuses).toHaveBeenNthCalledWith(2, 'c2')
  })

  it('ignore la réponse tardive du concert quitté', async () => {
    const first = deferred<ConcertPreparationMemberChecklistStatus[]>()
    const second = deferred<ConcertPreparationMemberChecklistStatus[]>()
    listConcertPreparationMemberStatuses.mockImplementation((id: string) => (id === 'c1' ? first.promise : second.promise))
    const { result, rerender } = renderHook(({ id }) => useConcertPreparationMembers(id), { initialProps: { id: 'c1' } })

    rerender({ id: 'c2' })
    await act(async () => first.resolve([status('leo@bandmanager.test')]))

    expect(result.current.loadState).toBe('loading')
    await act(async () => second.resolve([status('nina@bandmanager.test')]))
    expect(result.current.statuses).toEqual([status('nina@bandmanager.test')])
  })
})
