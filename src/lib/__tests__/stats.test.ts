import { describe, expect, it } from 'vitest'

import type { Concert, ConcertTransaction } from '@/lib/concerts'
import { computeStatsDashboard } from '@/lib/stats'

function makeConcert(params: Partial<Concert> & Pick<Concert, 'id' | 'date_start' | 'status'>): Concert {
  return {
    id: params.id,
    date_start: params.date_start,
    band_id: 'b1',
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
    setlist_id: null,
    expenses: null,
  }
}

function makeExpense(params: Partial<ConcertTransaction> & Pick<ConcertTransaction, 'id' | 'concert_id' | 'amount'>): ConcertTransaction {
  return {
    id: params.id,
    band_id: 'b1',
    concert_id: params.concert_id,
    payer: 'band',
    payer_type: 'band',
    beneficiary: params.description ?? 'Dépense',
    beneficiary_type: 'external',
    amount: params.amount,
    reimbursable: false,
    description: params.description ?? null,
    source_table: params.source_table ?? null,
    source_id: params.source_id ?? null,
    created_at: '2030-01-01T00:00:00Z',
    updated_at: '2030-01-01T00:00:00Z',
    created_by: null,
  }
}

function makeIncome(params: Partial<ConcertTransaction> & Pick<ConcertTransaction, 'id' | 'concert_id' | 'amount'>): ConcertTransaction {
  return {
    id: params.id,
    band_id: 'b1',
    concert_id: params.concert_id,
    payer: params.description ?? 'Revenu',
    payer_type: 'external',
    beneficiary: 'band',
    beneficiary_type: 'band',
    amount: params.amount,
    reimbursable: false,
    description: params.description ?? null,
    source_table: null,
    source_id: null,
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

    const expenses: ConcertTransaction[] = [
      makeExpense({ id: 'e1', concert_id: 'c1', amount: 20, description: 'Transport' }),
      makeExpense({ id: 'e2', concert_id: 'c1', amount: 10, description: 'Parking', source_table: 'concert_parking', source_id: 'p1' }),
      makeExpense({ id: 'e3', concert_id: 'c1', amount: 50, description: 'Captation', source_table: 'concert_captation', source_id: 'cap1' }),
    ]

    const incomes: ConcertTransaction[] = [
      makeIncome({ id: 'i1', concert_id: 'c1', amount: 100, description: 'Cachet' }),
    ]

    const res = computeStatsDashboard({ concerts, expenses, incomes, period: 'all', now })

    expect(res.kpis.totalConcerts).toBe(2)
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

    const expenses: ConcertTransaction[] = [
      makeExpense({ id: 'x1', concert_id: 'm1', amount: 10, description: 'Autre' }),
      makeExpense({ id: 'x2', concert_id: 'm2', amount: 5, description: 'Autre' }),
      makeExpense({ id: 'x3', concert_id: 'old', amount: 123, description: 'Autre' }),
    ]

    const incomes: ConcertTransaction[] = [
      makeIncome({ id: 'y1', concert_id: 'm1', amount: 100, description: 'Cachet' }),
      makeIncome({ id: 'y2', concert_id: 'm2', amount: 50, description: 'Cachet' }),
      makeIncome({ id: 'y3', concert_id: 'old', amount: 999, description: 'Cachet' }),
    ]

    const resYear = computeStatsDashboard({ concerts, expenses, incomes, period: 'year', now })
    expect(resYear.kpis.totalConcerts).toBe(2)
    expect(resYear.kpis.revenueTotal).toBe(150)
    expect(resYear.kpis.expensesTotal).toBe(15)

    const monthLabels = resYear.concertsByMonth.map((m) => m.monthLabel)
    // period 'year' from 2030-04-15 back to 2029-04-15 => 13 months (both endpoints included)
    expect(monthLabels.length).toBe(13)

    const res6Months = computeStatsDashboard({ concerts, expenses, incomes, period: '6months', now })
    // last 6 months from 2030-04-15 includes 2030-04, 2030-03 but not 2028-12
    expect(res6Months.kpis.totalConcerts).toBe(2)
  })
})
