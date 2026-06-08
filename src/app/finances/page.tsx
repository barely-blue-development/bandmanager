import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Coins, Receipt, User } from 'lucide-react'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { summarizeTransactions } from '@/lib/finances'
import { getBandDisplayName } from '@/lib/group-settings'
import { formatDateTime, formatMoney, listAllTransactions, listConcerts, type Concert, type ConcertTransaction } from '@/lib/concerts'
import { listVenues, type Venue } from '@/lib/venues'

type ConcertFinanceRow = {
  concert: Concert
  venue: Venue | null
  revenueTotal: number
  expensesTotal: number
  balance: number
}

export default function FinancesPage() {
  const [concerts, setConcerts] = useState<Concert[]>([])
  const [venues, setVenues] = useState<Venue[]>([])
  const [transactions, setTransactions] = useState<ConcertTransaction[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const bandName = useMemo(() => getBandDisplayName(), [])

  useEffect(() => {
    let cancelled = false

    ;(async () => {
      try {
        setIsLoading(true)
        setError(null)
        const [concertRows, venueRows, transactionRows] = await Promise.all([listConcerts(), listVenues(), listAllTransactions()])
        if (cancelled) return
        setConcerts(concertRows)
        setVenues(venueRows)
        setTransactions(transactionRows)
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

  const venueById = useMemo(() => new Map(venues.map((venue) => [venue.id, venue])), [venues])
  const financeSummary = useMemo(() => summarizeTransactions(transactions, bandName), [transactions, bandName])

  const concertRows = useMemo<ConcertFinanceRow[]>(() => {
    return concerts
      .map((concert) => {
        const summary = summarizeTransactions(
          transactions.filter((transaction) => transaction.concert_id === concert.id),
          bandName
        )

        return {
          concert,
          venue: concert.venue_id ? venueById.get(concert.venue_id) ?? null : null,
          revenueTotal: summary.revenueTotal,
          expensesTotal: summary.expensesTotal,
          balance: summary.balance,
        }
      })
      .filter((row) => row.revenueTotal > 0 || row.expensesTotal > 0)
  }, [concerts, transactions, bandName, venueById])

  return (
    <div className="space-y-6" data-testid="finances-page">
      <div>
        <h1 className="text-2xl font-bold">Finances</h1>
        <p className="text-sm text-muted-foreground">Synthèse des flux du groupe, des remboursements membres et des bilans par concert.</p>
      </div>

      {isLoading ? <p className="text-sm text-muted-foreground">Chargement des finances…</p> : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      {!isLoading && !error ? (
        <>
          <Card>
            <CardContent className="pt-6">
              <div className="space-y-3 bg-muted/20 p-4 rounded-lg border">
                <div className="flex justify-between items-end text-sm font-medium">
                  <div className="flex flex-col">
                    <span className="text-muted-foreground text-xs uppercase tracking-wider">Recettes</span>
                    <span className="text-green-600 dark:text-green-500 font-semibold">{formatMoney(financeSummary.revenueTotal)}</span>
                  </div>
                  <div className="flex flex-col items-center">
                    <span className="text-muted-foreground text-xs uppercase tracking-wider">Balance</span>
                    <span className={`text-lg font-bold ${financeSummary.balance >= 0 ? 'text-green-600 dark:text-green-500' : 'text-destructive'}`}>
                      {financeSummary.balance > 0 ? '+' : ''}{formatMoney(financeSummary.balance)}
                    </span>
                  </div>
                  <div className="flex flex-col text-right">
                    <span className="text-muted-foreground text-xs uppercase tracking-wider">Dépenses</span>
                    <span className="text-destructive font-semibold">{formatMoney(financeSummary.expensesTotal)}</span>
                  </div>
                </div>

                <div className="relative h-6 w-full rounded-md overflow-hidden flex bg-muted/50 border shadow-inner">
                  <div className="absolute left-1/2 top-0 bottom-0 w-[2px] bg-foreground/50 z-10" />
                  {financeSummary.revenueTotal === 0 && financeSummary.expensesTotal === 0 ? (
                    <div className="w-full h-full bg-muted" />
                  ) : (
                    <>
                      <div
                        className="bg-green-500/80 dark:bg-green-600/80 h-full transition-all"
                        style={{ width: `${(financeSummary.revenueTotal / (financeSummary.revenueTotal + financeSummary.expensesTotal)) * 100}%` }}
                      />
                      <div
                        className="bg-destructive/80 h-full transition-all"
                        style={{ width: `${(financeSummary.expensesTotal / (financeSummary.revenueTotal + financeSummary.expensesTotal)) * 100}%` }}
                      />
                    </>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          <div className="grid gap-3 lg:grid-cols-[1.1fr_0.9fr]">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <User className="h-4 w-4" />
                  Soldes membres
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {financeSummary.memberBalances.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Aucun membre n'a de solde ouvert avec le groupe.</p>
                ) : (
                  financeSummary.memberBalances.map((entry) => (
                    <div key={entry.member} className="flex items-center justify-between gap-3 rounded-md border p-3">
                      <div>
                        <p className="font-medium">{entry.member}</p>
                        <p className="text-sm text-muted-foreground">
                          {entry.balance > 0 ? 'Le groupe doit lui rembourser' : 'Doit reverser au groupe'}
                        </p>
                      </div>
                      <span className={entry.balance > 0 ? 'font-semibold text-amber-700 dark:text-amber-400' : 'font-semibold text-primary'}>
                        {formatMoney(Math.abs(entry.balance))}
                      </span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Coins className="h-4 w-4" />
                  Flux consolidés
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {financeSummary.consolidatedFlows.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Aucun flux consolidé.</p>
                ) : (
                  financeSummary.consolidatedFlows.map((flow) => (
                    <div key={flow.key} className="flex items-center justify-between gap-3 rounded-md border p-3">
                      <div>
                        <p className="font-medium">
                          {flow.amount >= 0 ? flow.leftParty : flow.rightParty}
                          {' → '}
                          {flow.amount >= 0 ? flow.rightParty : flow.leftParty}
                        </p>
                        <p className="text-sm text-muted-foreground">Flux net consolidé</p>
                      </div>
                      <span className={flow.amount >= 0 ? 'font-semibold text-green-600 dark:text-green-500' : 'font-semibold text-destructive'}>
                        {formatMoney(Math.abs(flow.amount))}
                      </span>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-base">
                <Receipt className="h-4 w-4" />
                Bilans par concert
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {concertRows.length === 0 ? (
                <p className="text-sm text-muted-foreground">Aucun concert avec des flux financiers.</p>
              ) : (
                concertRows.map((row) => (
                  <div key={row.concert.id} className="flex flex-col gap-3 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">
                        <Link to={`/concerts/${row.concert.id}`} className="hover:underline">
                          {row.venue?.name ?? 'Concert sans lieu'}
                        </Link>
                      </p>
                      <p className="text-sm text-muted-foreground">{formatDateTime(row.concert.date_start, row.concert.date_end)}</p>
                      <p className="mt-1 text-sm text-muted-foreground">
                        Recettes {formatMoney(row.revenueTotal)} · Dépenses {formatMoney(row.expensesTotal)}
                      </p>
                    </div>
                    <span className={row.balance >= 0 ? 'font-semibold text-green-600 dark:text-green-500' : 'font-semibold text-destructive'}>
                      {row.balance > 0 ? '+' : ''}{formatMoney(row.balance)}
                    </span>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  )
}