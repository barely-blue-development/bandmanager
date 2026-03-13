import { describe, expect, it } from 'vitest'

import type { Concert, ConcertExpense } from '@/lib/concerts'
import { computeStatsDashboard } from '@/lib/stats'

function makeConcert(params: Partial<Concert> & Pick<Concert, 'id' | 'date_start' | 'status'>): Concert {
  return {
    id: params.id,
    date_start: params.date_start,
    date_end: null,
    doors_time: null,
    soundcheck_time: null,
    concert_start_time: null,
    status: params.status,
    venue_id: null,
    contact_id: null,
    cachet: params.cachet ?? null,
    notes: null,
    gmail_thread_id: null,
    created_at: '2030-01-01T00:00:00Z',
    updated_at: '2030-01-01T00:00:00Z',
    created_by: null,
  }
}

function makeExpense(params: Partial<ConcertExpense> & Pick<ConcertExpense, 'id' | 'concert_id' | 'category' | 'amount'>): ConcertExpense {
  return {
    id: params.id,
    concert_id: params.concert_id,
    category: params.category,
    amount: params.amount,
    description: params.description ?? null,
    paid_by: null,
    source_table: params.source_table ?? null,
    source_id: params.source_id ?? null,
    created_at: '2030-01-01T00:00:00Z',
    updated_at: '2030-01-01T00:00:00Z',
    created_by: null,
  }
}

describe('stats calculations', () => {
  it('computes KPIs and includes captation + parking via expenses', () => {
    const now = new Date('2030-04-15T12:00:00Z')

    const concerts: Concert[] = [
      makeConcert({ id: 'c1', date_start: '2030-04-10T20:00:00Z', status: 'accepted', cachet: 100 }),
      makeConcert({ id: 'c2', date_start: '2030-04-11T20:00:00Z', status: 'completed', cachet: 0 }),
    ]

    const expenses: ConcertExpense[] = [
      makeExpense({ id: 'e1', concert_id: 'c1', category: 'transport', amount: 20 }),
      makeExpense({ id: 'e2', concert_id: 'c1', category: 'parking', amount: 10, source_table: 'concert_parking', source_id: 'p1' }),
      makeExpense({ id: 'e3', concert_id: 'c1', category: 'captation', amount: 50, source_table: 'concert_captation', source_id: 'cap1' }),
    ]

    const res = computeStatsDashboard({ concerts, expenses, period: 'all', now })

    expect(res.kpis.totalConcerts).toBe(2)
    expect(res.kpis.concertsByStatus.accepted).toBe(1)
    expect(res.kpis.concertsByStatus.completed).toBe(1)

    expect(res.kpis.revenueTotal).toBe(100)
    expect(res.kpis.expensesTotal).toBe(80)
    expect(res.kpis.netTotal).toBe(20)

    // Upcoming 30 days counts accepted (future/present), excludes completed/refused/cancelled.
    expect(res.kpis.upcoming30Days).toBe(0)
  })

  it('filters by period and groups by month', () => {
    const now = new Date('2030-04-15T12:00:00Z')

    const concerts: Concert[] = [
      makeConcert({ id: 'm1', date_start: '2030-04-10T20:00:00Z', status: 'accepted', cachet: 100 }),
      makeConcert({ id: 'm2', date_start: '2030-03-20T20:00:00Z', status: 'accepted', cachet: 50 }),
      makeConcert({ id: 'old', date_start: '2028-12-01T20:00:00Z', status: 'accepted', cachet: 999 }),
    ]

    const expenses: ConcertExpense[] = [
      makeExpense({ id: 'x1', concert_id: 'm1', category: 'autre', amount: 10 }),
      makeExpense({ id: 'x2', concert_id: 'm2', category: 'autre', amount: 5 }),
      makeExpense({ id: 'x3', concert_id: 'old', category: 'autre', amount: 123 }),
    ]

    const resYear = computeStatsDashboard({ concerts, expenses, period: 'year', now })
    expect(resYear.kpis.totalConcerts).toBe(2)
    expect(resYear.kpis.revenueTotal).toBe(150)
    expect(resYear.kpis.expensesTotal).toBe(15)

    const monthLabels = resYear.concertsByMonth.map((m) => m.monthLabel)
    expect(monthLabels.length).toBe(2)

    const res6Months = computeStatsDashboard({ concerts, expenses, period: '6months', now })
    // last 6 months from 2030-04-15 includes 2030-04, 2030-03 but not 2028-12
    expect(res6Months.kpis.totalConcerts).toBe(2)
  })
})
