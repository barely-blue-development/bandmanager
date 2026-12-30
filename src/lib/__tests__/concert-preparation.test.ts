import { describe, it, expect } from 'vitest'
import { computePreparationStatus, getPreparationReminderOffsetDays } from '@/lib/concert-preparation'

const baseEquipment = (status: 'pending' | 'ready' | 'missing' | 'issue') => [
  {
    id: '1',
    concert_id: 'c1',
    band_id: 'b1',
    equipment_id: 'e1',
    is_required: true,
    status,
    checked_by: null,
    checked_at: null,
    notes: null,
    created_at: null,
    updated_at: null,
  },
]

describe('computePreparationStatus', () => {
  it('returns completed when all required are ready', () => {
    const status = computePreparationStatus({
      concertDate: '2030-01-10T20:00:00.000Z',
      equipment: baseEquipment('ready'),
      now: new Date('2030-01-01T10:00:00.000Z'),
    })

    expect(status).toBe('completed')
  })

  it('returns overdue when within one day and not completed', () => {
    const status = computePreparationStatus({
      concertDate: '2030-01-02T20:00:00.000Z',
      equipment: baseEquipment('pending'),
      now: new Date('2030-01-01T10:00:00.000Z'),
    })

    expect(status).toBe('overdue')
  })

  it('returns in_progress when equipment exists but not ready', () => {
    const status = computePreparationStatus({
      concertDate: '2030-02-10T20:00:00.000Z',
      equipment: baseEquipment('issue'),
      now: new Date('2030-02-01T10:00:00.000Z'),
    })

    expect(status).toBe('in_progress')
  })

  it('returns not_started when no required equipment', () => {
    const status = computePreparationStatus({
      concertDate: '2030-02-10T20:00:00.000Z',
      equipment: [],
      now: new Date('2030-02-01T10:00:00.000Z'),
    })

    expect(status).toBe('not_started')
  })
})

describe('getPreparationReminderOffsetDays', () => {
  it('returns J-14, J-7 and J-1 reminder offsets', () => {
    expect(
      getPreparationReminderOffsetDays({
        concertDate: '2030-01-15T20:00:00.000Z',
        now: new Date('2030-01-01T10:00:00.000Z'),
      })
    ).toBe(14)

    expect(
      getPreparationReminderOffsetDays({
        concertDate: '2030-01-08T20:00:00.000Z',
        now: new Date('2030-01-01T10:00:00.000Z'),
      })
    ).toBe(7)

    expect(
      getPreparationReminderOffsetDays({
        concertDate: '2030-01-02T20:00:00.000Z',
        now: new Date('2030-01-01T10:00:00.000Z'),
      })
    ).toBe(1)
  })

  it('returns null outside configured reminder windows', () => {
    expect(
      getPreparationReminderOffsetDays({
        concertDate: '2030-01-03T20:00:00.000Z',
        now: new Date('2030-01-01T10:00:00.000Z'),
      })
    ).toBeNull()
  })
})
