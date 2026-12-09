import { test, expect } from '@playwright/test'

test.describe('Stats (E2E mode)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?__e2e')
    await page.evaluate(() => {
      window.localStorage.clear()
      window.sessionStorage.clear()
    })
  })

  test('shows KPIs, charts, and period filter updates', async ({ page }) => {
    await page.evaluate(() => {
      const now = new Date()
      const iso = (d: Date) => d.toISOString()

      const dRecent1 = new Date(now)
      dRecent1.setDate(dRecent1.getDate() - 5)
      const dRecent2 = new Date(now)
      dRecent2.setDate(dRecent2.getDate() - 20)
      const dOld = new Date(now)
      dOld.setDate(dOld.getDate() - 400)

      const concerts = [
        {
          id: 'c-apr',
          date_start: iso(dRecent1),
          date_end: null,
          doors_time: null,
          soundcheck_time: null,
          concert_start_time: null,
          status: 'accepted',
          venue_id: null,
          contact_id: null,
          cachet: 100,
          notes: null,
          gmail_thread_id: null,
          created_at: iso(now),
          updated_at: iso(now),
          created_by: null,
        },
        {
          id: 'c-mar',
          date_start: iso(dRecent2),
          date_end: null,
          doors_time: null,
          soundcheck_time: null,
          concert_start_time: null,
          status: 'completed',
          venue_id: null,
          contact_id: null,
          cachet: 50,
          notes: null,
          gmail_thread_id: null,
          created_at: iso(now),
          updated_at: iso(now),
          created_by: null,
        },
        {
          id: 'c-old',
          date_start: iso(dOld),
          date_end: null,
          doors_time: null,
          soundcheck_time: null,
          concert_start_time: null,
          status: 'refused',
          venue_id: null,
          contact_id: null,
          cachet: 10,
          notes: null,
          gmail_thread_id: null,
          created_at: iso(now),
          updated_at: iso(now),
          created_by: null,
        },
      ]

      // Les finances passent désormais par `concert_transactions` (payeur → bénéficiaire) :
      // les recettes ne viennent plus du champ `cachet` mais de transactions dont le groupe
      // est bénéficiaire ; les dépenses, de transactions payées par le groupe.
      const tx = (id: string, concertId: string, amount: number, direction: 'income' | 'expense', description: string) => ({
        id,
        concert_id: concertId,
        amount,
        description,
        payer: direction === 'income' ? 'Organisateur' : 'Groupe',
        payer_type: direction === 'income' ? 'external' : 'band',
        beneficiary: direction === 'income' ? 'Groupe' : 'Fournisseur',
        beneficiary_type: direction === 'income' ? 'band' : 'external',
        reimbursable: false,
        source_table: null,
        source_id: null,
        created_at: iso(now),
        updated_at: iso(now),
        created_by: null,
      })

      const transactions = [
        // Recettes (ex-cachets) : 100 + 50 sur la dernière année, 10 il y a plus d'un an
        tx('i-apr', 'c-apr', 100, 'income', 'Cachet'),
        tx('i-mar', 'c-mar', 50, 'income', 'Cachet'),
        tx('i-old', 'c-old', 10, 'income', 'Cachet'),
        // Dépenses : 20 + 10 + 50 sur la dernière année, 5 il y a plus d'un an
        tx('e1', 'c-apr', 20, 'expense', 'Essence'),
        tx('e2', 'c-apr', 10, 'expense', 'Parking'),
        tx('e3', 'c-apr', 50, 'expense', 'Captation (photo)'),
        tx('e-old', 'c-old', 5, 'expense', 'Ancienne dépense'),
      ]

      window.localStorage.setItem('bm_e2e_concerts', JSON.stringify(concerts))
      window.localStorage.setItem('bm_e2e_concert_transactions', JSON.stringify(transactions))
    })

    await page.goto('/stats?__e2e')

    await expect(page.getByRole('heading', { name: 'Statistiques' })).toBeVisible()

    // Default period is "Dernière année" => excludes the old concert
    await expect(page.getByTestId('kpi-revenue-total')).toContainText('150,00')
    await expect(page.getByTestId('kpi-expenses-total')).toContainText('80,00')
    await expect(page.getByTestId('kpi-net-total')).toContainText('70,00')

    await expect(page.getByTestId('chart-concerts-by-month')).toBeVisible()
    await expect(page.getByTestId('chart-revenue-vs-expenses')).toBeVisible()
    // Le graphique « Répartition par statut » a été retiré de la page (9591900).

    // Filter: "Tout" => includes the old concert (10 revenue + 5 expense)
    await page.getByTestId('stats-filter-period').click()
    await page.getByRole('option', { name: 'Tout' }).click()

    await expect(page.getByTestId('kpi-revenue-total')).toContainText('160,00')
    await expect(page.getByTestId('kpi-expenses-total')).toContainText('85,00')
    await expect(page.getByTestId('kpi-net-total')).toContainText('75,00')
  })
})
