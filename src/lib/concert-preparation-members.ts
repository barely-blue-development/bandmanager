import { e2eStorageGet, e2eStorageSet, getE2EAppUser, isE2EMode } from '@/lib/e2e'
import { supabase } from '@/lib/supabase'

const E2E_MEMBER_STATUS_KEY = 'bm_e2e_concert_preparation_member_statuses'

interface StoredMemberChecklistStatus {
  concertId: string
  memberEmail: string
  memberName: string | null
  completedAt: string | null
}

export interface ConcertPreparationMemberChecklistStatus {
  memberEmail: string
  memberName: string | null
  isCompleted: boolean
  completedAt: string | null
}

export async function listConcertPreparationMemberStatuses(concertId: string) {
  if (isE2EMode()) {
    const appUser = getE2EAppUser()
    const rows = e2eStorageGet<StoredMemberChecklistStatus[]>(E2E_MEMBER_STATUS_KEY, [])
    const current = rows.find((row) => row.concertId === concertId && row.memberEmail === appUser.email)

    return [
      {
        memberEmail: appUser.email,
        memberName: appUser.name,
        isCompleted: !!current?.completedAt,
        completedAt: current?.completedAt ?? null,
      },
    ] satisfies ConcertPreparationMemberChecklistStatus[]
  }

  const { data, error } = await supabase.functions.invoke('concert-preparation-members', {
    body: {
      action: 'list',
      concertId,
    },
  })

  if (error) throw error
  if (data?.error) throw new Error(data.error)

  return (data?.statuses ?? []) as ConcertPreparationMemberChecklistStatus[]
}

export async function setConcertPreparationMemberChecklistStatus(concertId: string, isCompleted: boolean) {
  if (isE2EMode()) {
    const appUser = getE2EAppUser()
    const rows = e2eStorageGet<StoredMemberChecklistStatus[]>(E2E_MEMBER_STATUS_KEY, [])
    const completedAt = isCompleted ? new Date().toISOString() : null
    const nextRow: StoredMemberChecklistStatus = {
      concertId,
      memberEmail: appUser.email,
      memberName: appUser.name,
      completedAt,
    }

    const existingIndex = rows.findIndex((row) => row.concertId === concertId && row.memberEmail === appUser.email)
    const next = [...rows]
    if (existingIndex >= 0) {
      next[existingIndex] = nextRow
    } else {
      next.push(nextRow)
    }
    e2eStorageSet(E2E_MEMBER_STATUS_KEY, next)

    return {
      memberEmail: appUser.email,
      memberName: appUser.name,
      isCompleted,
      completedAt,
    } satisfies ConcertPreparationMemberChecklistStatus
  }

  const { data, error } = await supabase.functions.invoke('concert-preparation-members', {
    body: {
      action: 'set-completed',
      concertId,
      isCompleted,
    },
  })

  if (error) throw error
  if (data?.error) throw new Error(data.error)

  return data.status as ConcertPreparationMemberChecklistStatus
}