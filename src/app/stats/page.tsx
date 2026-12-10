import { useEffect, useMemo, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { listAllExpenses, listAllIncomes, listConcerts, type Concert, type ConcertTransaction } from '@/lib/concerts'
import { computeStatsDashboard, statsPeriodOptions, type StatsDashboardData, type StatsPeriodFilter } from '@/lib/stats'
import { BarChart3 } from 'lucide-react'

function formatEUR(amount: number) {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(amount)
}


export default function StatsPage() {
  const [period, setPeriod] = useState<StatsPeriodFilter>('year')
  const [concerts, setConcerts] = useState<Concert[]>([])
  const [expenses, setExpenses] = useState<ConcertTransaction[]>([])
  const [incomes, setIncomes] = useState<ConcertTransaction[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

      ; (async () => {
        try {
          setIsLoading(true)
          setError(null)
          const [c, e, i] = await Promise.all([listConcerts(), listAllExpenses(), listAllIncomes()])
          if (cancelled) return
          setConcerts(c)
          setExpenses(e)
          setIncomes(i)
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
    return computeStatsDashboard({ concerts, expenses, incomes, period, now: new Date() })
  }, [concerts, expenses, incomes, period])


  return (
    <div className="space-y-6" data-testid="stats-page">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold">Statistiques</h1>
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
          <div className="grid grid-cols-2 gap-3">
            <Card data-testid="kpi-total-concerts">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Concerts (période)</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{dashboard.kpis.totalConcerts}</div>
              </CardContent>
            </Card>

            <Card data-testid="kpi-upcoming-30">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">Prochains 30 jours</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-bold">{dashboard.kpis.upcoming30Days}</div>
              </CardContent>
            </Card>



            <Card className="col-span-2" data-testid="kpi-net-total">
              <CardContent className="pt-6">
                <div className="space-y-3 bg-muted/20 p-4 rounded-lg border">
                  <div className="flex justify-between items-end text-sm font-medium">
                    <div className="flex flex-col">
                      <span className="text-muted-foreground text-xs uppercase tracking-wider">Recettes</span>
                      <span className="text-green-600 dark:text-green-500 font-semibold" data-testid="kpi-revenue-total">{formatEUR(dashboard.kpis.revenueTotal)}</span>
                    </div>
                    <div className="flex flex-col items-center">
                      <span className="text-muted-foreground text-xs uppercase tracking-wider">Balance</span>
                      <span
                        className={`text-lg font-bold ${dashboard.kpis.netTotal >= 0 ? 'text-green-600 dark:text-green-500' : 'text-destructive'}`}
                        data-testid="stats-balance"
                      >
                        {dashboard.kpis.netTotal > 0 ? '+' : ''}{formatEUR(dashboard.kpis.netTotal)}
                      </span>
                    </div>
                    <div className="flex flex-col text-right">
                      <span className="text-muted-foreground text-xs uppercase tracking-wider">Dépenses</span>
                      <span className="text-destructive font-semibold" data-testid="kpi-expenses-total">{formatEUR(dashboard.kpis.expensesTotal)}</span>
                    </div>
                  </div>

                  <div className="relative h-6 w-full rounded-md overflow-hidden flex bg-muted/50 border shadow-inner">
                    <div className="absolute left-1/2 top-0 bottom-0 w-[2px] bg-foreground/50 z-10" />

                    {dashboard.kpis.revenueTotal === 0 && dashboard.kpis.expensesTotal === 0 ? (
                      <div className="w-full h-full bg-muted" />
                    ) : (
                      <>
                        <div
                          className="bg-green-500/80 dark:bg-green-600/80 h-full transition-all"
                          style={{ width: `${(dashboard.kpis.revenueTotal / (dashboard.kpis.revenueTotal + dashboard.kpis.expensesTotal)) * 100}%` }}
                        />
                        <div
                          className="bg-destructive/80 h-full transition-all"
                          style={{ width: `${(dashboard.kpis.expensesTotal / (dashboard.kpis.revenueTotal + dashboard.kpis.expensesTotal)) * 100}%` }}
                        />
                      </>
                    )}
                  </div>
                </div>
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
                    <CartesianGrid strokeDasharray="3 3" vertical={false} strokeOpacity={0.3} />
                    <XAxis dataKey="monthLabel" tick={{ fontSize: 11 }} interval={0} angle={-45} textAnchor="end" height={60} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12 }} domain={[0, Math.max(...dashboard.concertsByMonth.map((m) => m.concerts), 0) + 1]} />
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
                    <CartesianGrid strokeDasharray="3 3" vertical={false} strokeOpacity={0.3} />
                    <XAxis dataKey="monthLabel" tick={{ fontSize: 11 }} interval={0} angle={-45} textAnchor="end" height={60} />
                    <YAxis tick={{ fontSize: 12 }} />
                    <Tooltip />
                    <Legend />
                    <Line name="Revenus" type="monotone" dataKey="revenue" stroke="#16a34a" strokeWidth={2} dot={false} />
                    <Line name="Dépenses" type="monotone" dataKey="expenses" stroke="#dc2626" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

          </div>
        </>
      ) : null}
    </div>
  )
}
