import { addMonths, format, parseISO, startOfMonth } from 'date-fns'
import { fr } from 'date-fns/locale'

import type { Concert, ConcertExpense, ConcertIncome, ConcertStatus } from '@/lib/concerts'

export const statsPeriodOptions = [
  { value: 'all', label: 'Tout' },
  { value: 'year', label: '1 an' },
  { value: '6months', label: '6 mois' },
] as const

export type StatsPeriodFilter = (typeof statsPeriodOptions)[number]['value']

export type StatsKpis = {
  totalConcerts: number
  revenueTotal: number
  expensesTotal: number
  netTotal: number
  upcoming30Days: number
}

export type StatsMonthPoint = {
  monthKey: string // YYYY-MM
  monthLabel: string
  concerts: number
  revenue: number
  expenses: number
}

export type StatsDashboardData = {
  period: StatsPeriodFilter
  kpis: StatsKpis
  concertsByMonth: Array<{ monthLabel: string; concerts: number }>
  revenueVsExpensesByMonth: Array<{ monthLabel: string; revenue: number; expenses: number }>
}

function toDate(value: string | Date) {
  return value instanceof Date ? value : parseISO(value)
}

function monthKey(d: Date) {
  return format(d, 'yyyy-MM')
}

function monthLabel(d: Date) {
  // Example: "janv. 2030"
  return format(d, 'MMM yyyy', { locale: fr })
}

export function statusLabel(status: ConcertStatus) {
  switch (status) {
    case 'contacted':
      return 'Contacté'
    case 'negotiating':
      return 'Négociation'
    case 'accepted':
      return 'Accepté'
    case 'refused':
      return 'Refusé'
    case 'completed':
      return 'Terminé'
    case 'cancelled':
      return 'Annulé'
    default:
      return status
  }
}

export function getPeriodRange(period: StatsPeriodFilter, now: Date): { start: Date | null; end: Date | null } {
  if (period === 'all') return { start: null, end: null }

  const end = new Date(now)
  const start = new Date(now)

  switch (period) {
    case 'year':
      start.setFullYear(start.getFullYear() - 1)
      break
    case '6months':
      start.setMonth(start.getMonth() - 6)
      break
    default:
      return { start: null, end: null }
  }

  return { start, end }
}

export function filterConcertsByPeriod(concerts: Concert[], period: StatsPeriodFilter, now: Date) {
  const { start, end } = getPeriodRange(period, now)
  if (!start || !end) return concerts

  const startMs = start.getTime()
  const endMs = end.getTime()

  return concerts.filter((c) => {
    const date = toDate(c.date_start)
    const ms = date.getTime()
    return ms >= startMs && ms <= endMs
  })
}

function sumMoney(values: Array<number | null | undefined>): number {
  return values.reduce((sum: number, v) => sum + Number(v ?? 0), 0)
}


function computeUpcoming30Days(concerts: Concert[], now: Date) {
  const startMs = now.getTime()
  const end = new Date(now)
  end.setDate(end.getDate() + 30)
  const endMs = end.getTime()

  return concerts.filter((c) => {
    const ms = toDate(c.date_start).getTime()
    if (ms < startMs || ms > endMs) return false
    // Upcoming means not already completed/cancelled/refused.
    return c.status !== 'completed' && c.status !== 'cancelled' && c.status !== 'refused'
  }).length
}

export function computeStatsDashboard(params: {
  concerts: Concert[]
  expenses: ConcertExpense[]
  incomes: ConcertIncome[]
  period: StatsPeriodFilter
  now: Date
}): StatsDashboardData {
  const filteredConcerts = filterConcertsByPeriod(params.concerts, params.period, params.now)
  const filteredConcertIds = new Set(filteredConcerts.map((c) => c.id))

  // Attribute expenses and incomes to the concert (by concert_id) and only keep items for concerts in the filtered set.
  const filteredExpenses = params.expenses.filter((e) => filteredConcertIds.has(e.concert_id))
  const filteredIncomes = params.incomes.filter((i) => filteredConcertIds.has(i.concert_id))

  const revenueTotal = sumMoney(filteredIncomes.map((i) => i.amount))
  const expensesTotal = sumMoney(filteredExpenses.map((e) => e.amount))
  const netTotal = revenueTotal - expensesTotal

  // By month series (based on concert date_start month)
  const monthPoints = new Map<string, StatsMonthPoint>()
  const ensureMonth = (date: Date) => {
    const key = monthKey(date)
    const existing = monthPoints.get(key)
    if (existing) return existing
    const point: StatsMonthPoint = {
      monthKey: key,
      monthLabel: monthLabel(date),
      concerts: 0,
      revenue: 0,
      expenses: 0,
    }
    monthPoints.set(key, point)
    return point
  }

  const concertMonthById = new Map<string, string>()
  for (const concert of filteredConcerts) {
    const d = toDate(concert.date_start)
    const key = monthKey(d)
    concertMonthById.set(concert.id, key)
    const point = ensureMonth(d)
    point.concerts += 1
  }

  for (const expense of filteredExpenses) {
    const mKey = concertMonthById.get(expense.concert_id)
    if (!mKey) continue
    const point = monthPoints.get(mKey)
    if (!point) continue
    point.expenses += Number(expense.amount ?? 0)
  }

  for (const income of filteredIncomes) {
    const mKey = concertMonthById.get(income.concert_id)
    if (!mKey) continue
    const point = monthPoints.get(mKey)
    if (!point) continue
    point.revenue += Number(income.amount ?? 0)
  }

  // Build a full list of months covering the entire period range, even those without concerts.
  const { start: periodStart, end: periodEnd } = getPeriodRange(params.period, params.now)

  let rangeStart: Date
  let rangeEnd: Date

  if (periodStart && periodEnd) {
    rangeStart = startOfMonth(periodStart)
    rangeEnd = startOfMonth(periodEnd)
  } else if (filteredConcerts.length > 0) {
    // "all" period: use min/max concert dates
    const dates = filteredConcerts.map((c) => toDate(c.date_start))
    rangeStart = startOfMonth(new Date(Math.min(...dates.map((d) => d.getTime()))))
    rangeEnd = startOfMonth(new Date(Math.max(...dates.map((d) => d.getTime()))))
  } else {
    rangeStart = startOfMonth(params.now)
    rangeEnd = startOfMonth(params.now)
  }

  // Generate all months in the range and fill missing ones with zeros
  const allMonths: StatsMonthPoint[] = []
  let cursor = rangeStart
  while (cursor <= rangeEnd) {
    const key = monthKey(cursor)
    const existing = monthPoints.get(key)
    if (existing) {
      allMonths.push(existing)
    } else {
      allMonths.push({
        monthKey: key,
        monthLabel: monthLabel(cursor),
        concerts: 0,
        revenue: 0,
        expenses: 0,
      })
    }
    cursor = addMonths(cursor, 1)
  }


  return {
    period: params.period,
    kpis: {
      totalConcerts: filteredConcerts.length,
      revenueTotal,
      expensesTotal,
      netTotal,
      upcoming30Days: computeUpcoming30Days(params.concerts, params.now),
    },
    concertsByMonth: allMonths.map((m) => ({ monthLabel: m.monthLabel, concerts: m.concerts })),
    revenueVsExpensesByMonth: allMonths.map((m) => ({
      monthLabel: m.monthLabel,
      revenue: m.revenue,
      expenses: m.expenses,
    })),
  }
}
