import { format, parseISO } from 'date-fns'
import { fr } from 'date-fns/locale'

import type { Concert, ConcertExpense, ConcertStatus } from '@/lib/concerts'

export const statsPeriodOptions = [
  { value: 'month', label: 'Dernier mois' },
  { value: 'quarter', label: 'Dernier trimestre' },
  { value: 'year', label: 'Dernière année' },
  { value: 'all', label: 'Tout' },
] as const

export type StatsPeriodFilter = (typeof statsPeriodOptions)[number]['value']

export type StatsKpis = {
  totalConcerts: number
  concertsByStatus: Record<ConcertStatus, number>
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

export type StatsStatusSlice = {
  status: ConcertStatus
  label: string
  value: number
}

export type StatsDashboardData = {
  period: StatsPeriodFilter
  kpis: StatsKpis
  concertsByMonth: Array<{ monthLabel: string; concerts: number }>
  revenueVsExpensesByMonth: Array<{ monthLabel: string; revenue: number; expenses: number }>
  statusDistribution: StatsStatusSlice[]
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
    case 'month':
      start.setMonth(start.getMonth() - 1)
      break
    case 'quarter':
      start.setMonth(start.getMonth() - 3)
      break
    case 'year':
      start.setFullYear(start.getFullYear() - 1)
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

function sumMoney(values: Array<number | null | undefined>) {
  return values.reduce((sum, v) => sum + Number(v ?? 0), 0)
}

function initStatusCounts(): Record<ConcertStatus, number> {
  return {
    contacted: 0,
    negotiating: 0,
    accepted: 0,
    refused: 0,
    completed: 0,
    cancelled: 0,
  }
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
  period: StatsPeriodFilter
  now: Date
}): StatsDashboardData {
  const filteredConcerts = filterConcertsByPeriod(params.concerts, params.period, params.now)
  const filteredConcertIds = new Set(filteredConcerts.map((c) => c.id))

  // Attribute expenses to the concert (by concert_id) and only keep expenses for concerts in the filtered set.
  const filteredExpenses = params.expenses.filter((e) => filteredConcertIds.has(e.concert_id))

  const concertsByStatus = initStatusCounts()
  for (const concert of filteredConcerts) {
    concertsByStatus[concert.status] = (concertsByStatus[concert.status] ?? 0) + 1
  }

  const revenueTotal = sumMoney(filteredConcerts.map((c) => c.cachet))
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
    point.concert += 1
    point.revenue += Number(concert.cachet ?? 0)
  }

  for (const expense of filteredExpenses) {
    const mKey = concertMonthById.get(expense.concert_id)
    if (!mKey) continue
    const point = monthPoints.get(mKey)
    if (!point) continue
    point.expenses += Number(expense.amount ?? 0)
  }

  const monthsSorted = [...monthPoints.values()].sort((a, b) => (a.monthKey < b.monthKey ? -1 : 1))

  const statusDistribution: StatsStatusSlice[] = (Object.keys(concertsByStatus) as ConcertStatus[]).map((status) => ({
    status,
    label: statusLabel(status),
    value: concertsByStatus[status] ?? 0,
  }))

  return {
    period: params.period,
    kpis: {
      totalConcerts: filteredConcerts.length,
      concertsByStatus,
      revenueTotal,
      expensesTotal,
      netTotal,
      upcoming30Days: computeUpcoming30Days(params.concerts, params.now),
    },
    concertsByMonth: monthsSorted.map((m) => ({ monthLabel: m.monthLabel, concerts: m.concerts })),
    revenueVsExpensesByMonth: monthsSorted.map((m) => ({
      monthLabel: m.monthLabel,
      revenue: m.revenue,
      expenses: m.expenses,
    })),
    statusDistribution,
  }
}
