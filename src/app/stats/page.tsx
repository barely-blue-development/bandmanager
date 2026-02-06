import { useEffect, useMemo, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { listAllExpenses, listConcerts, type Concert, type ConcertExpense, type ConcertStatus } from '@/lib/concerts'
import { computeStatsDashboard, statsPeriodOptions, type StatsDashboardData, type StatsPeriodFilter } from '@/lib/stats'
import { BarChart3 } from 'lucide-react'

function formatEUR(amount: number) {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(amount)
}

const STATUS_COLORS: Record<ConcertStatus, string> = {
  accepted: '#16a34a',
  negotiating: '#2563eb',
  contacted: '#eab308',
  refused: '#dc2626',
  cancelled: '#6b7280',
  completed: '#7c3aed',
}

export default function StatsPage() {
  const [period, setPeriod] = useState<StatsPeriodFilter>('year')
  const [concerts, setConcerts] = useState<Concert[]>([])
  const [expenses, setExpenses] = useState<ConcertExpense[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    ;(async () => {
      try {
        setIsLoading(true)
        setError(null)
        const [c, e] = await Promise.all([listConcerts(), listAllExpenses()])
        if (cancelled) return
        setConcerts(c)
        setExpenses(e)
      } catch (err) {
        if (cancelled) return
        setError(err instanceof Error ? err.message : 'Erreur inconnue')
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [])

  const dashboard: StatsDashboardData = useMemo(() => {
    return computeStatsDashboard({ concerts, expenses, period, now: new Date() })
  }, [concerts, expenses, period])

  const statusLines = useMemo(() => {
    const c = dashboard.kpis.concertsByStatus
    const entries: Array<{ status: ConcertStatus; count: number }> = [
      { status: 'accepted', count: c.accepted },
      { status: 'completed', count: c.completed },
      { status: 'negotiating', count: c.negotiating },
      { status: 'contacted', count: c.contacted },
      { status: 'refused', count: c.refused },
      { status: 'cancelled', count: c.cancelled },
    ]
    return entries
  }, [dashboard.kpis.concertsByStatus])

  return (
    <div className="space-y-6" data-testid="stats-page">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Statistiques</h1>
          <p className="text-sm text-muted-foreground">KPIs et tendances de vos concerts.</p>
        </div>

        <div className="grid gap-2">
          <span className="text-sm font-medium">Période</span>
          <Select value={period} onValueChange={(v) => setPeriod(v as StatsPeriodFilter)}>
            <SelectTrigger data-testid="stats-filter-period" className="w-full sm:w-[220px]">
              <SelectValue placeholder="Période" />
            </SelectTrigger>
            <SelectContent>
              {statsPeriodOptions.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {isLoading ? <p className="text-sm text-muted-foreground">Chargement des statistiques…</p> : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      {!isLoading && !error && concerts.length === 0 ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <BarChart3 className="h-4 w-4" />
              Tableau de bord
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">Ajoutez des concerts pour voir les statistiques.</p>
          </CardContent>
        </Card>
      ) : null}

      {!isLoading && !error && concerts.length > 0 ? (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Card data-testid="kpi-total-concerts">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Concerts (période)</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{dashboard.kpis.totalConcerts}</div>
                <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  {statusLines.map((s) => (
                    <div key={s.status} className="flex items-center justify-between gap-2">
                      <span className="truncate">{s.status}</span>
                      <span className="font-medium text-foreground">{s.count}</span>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card data-testid="kpi-upcoming-30">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Prochains 30 jours</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{dashboard.kpis.upcoming30Days}</div>
                <p className="mt-1 text-xs text-muted-foreground">Concerts à venir (hors refusés/annulés/terminés).</p>
              </CardContent>
            </Card>

            <Card data-testid="kpi-revenue-total">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Revenus (cachets)</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{formatEUR(dashboard.kpis.revenueTotal)}</div>
              </CardContent>
            </Card>

            <Card data-testid="kpi-expenses-total">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Dépenses</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{formatEUR(dashboard.kpis.expensesTotal)}</div>
                <p className="mt-1 text-xs text-muted-foreground">Inclut captation et parking.</p>
              </CardContent>
            </Card>

            <Card className="sm:col-span-2" data-testid="kpi-net-total">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Bilan net</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-3xl font-bold">{formatEUR(dashboard.kpis.netTotal)}</div>
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-3">
            <Card data-testid="chart-concerts-by-month">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Concerts par mois</CardTitle>
              </CardHeader>
              <CardContent className="h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dashboard.concertsByMonth} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="monthLabel" tick={{ fontSize: 12 }} interval="preserveStartEnd" />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Legend />
                    <Bar name="Concerts" dataKey="concerts" fill="#2563eb" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card data-testid="chart-revenue-vs-expenses">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Revenus vs dépenses</CardTitle>
              </CardHeader>
              <CardContent className="h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={dashboard.revenueVsExpensesByMonth} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="monthLabel" tick={{ fontSize: 12 }} interval="preserveStartEnd" />
                    <YAxis tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Legend />
                    <Line name="Revenus" type="monotone" dataKey="revenue" stroke="#16a34a" strokeWidth={2} dot={false} />
                    <Line name="Dépenses" type="monotone" dataKey="expenses" stroke="#dc2626" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card data-testid="chart-status-distribution">
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Répartition par statut</CardTitle>
              </CardHeader>
              <CardContent className="h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Tooltip />
                    <Legend />
                    <Pie data={dashboard.statusDistribution} dataKey="value" nameKey="label" innerRadius={45} outerRadius={85}>
                      {dashboard.statusDistribution.map((s) => (
                        <Cell key={s.status} fill={STATUS_COLORS[s.status]} />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </div>
        </>
      ) : null}
    </div>
  )
}
