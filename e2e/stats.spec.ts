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

      const expenses = [
        {
          id: 'e1',
          concert_id: 'c-apr',
          category: 'transport',
          description: 'Essence',
          amount: 20,
          paid_by: null,
          source_table: null,
          source_id: null,
          created_at: iso(now),
          updated_at: iso(now),
          created_by: null,
        },
        {
          id: 'e2',
          concert_id: 'c-apr',
          category: 'parking',
          description: 'Parking',
          amount: 10,
          paid_by: null,
          source_table: 'concert_parking',
          source_id: 'p1',
          created_at: iso(now),
          updated_at: iso(now),
          created_by: null,
        },
        {
          id: 'e3',
          concert_id: 'c-apr',
          category: 'captation',
          description: 'Captation (photo)',
          amount: 50,
          paid_by: null,
          source_table: 'concert_captation',
          source_id: 'cap1',
          created_at: iso(now),
          updated_at: iso(now),
          created_by: null,
        },
        {
          id: 'e-old',
          concert_id: 'c-old',
          category: 'autre',
          description: 'Ancienne dépense',
          amount: 5,
          paid_by: null,
          source_table: null,
          source_id: null,
          created_at: iso(now),
          updated_at: iso(now),
          created_by: null,
        },
      ]

      window.localStorage.setItem('bm_e2e_concerts', JSON.stringify(concerts))
      window.localStorage.setItem('bm_e2e_concert_expenses', JSON.stringify(expenses))
    })

    await page.goto('/stats?__e2e')

    await expect(page.getByRole('heading', { name: 'Statistiques' })).toBeVisible()

    // Default period is "Dernière année" => excludes the old concert
    await expect(page.getByTestId('kpi-revenue-total')).toContainText('150,00')
    await expect(page.getByTestId('kpi-expenses-total')).toContainText('80,00')
    await expect(page.getByTestId('kpi-net-total')).toContainText('70,00')

    await expect(page.getByTestId('chart-concerts-by-month')).toBeVisible()
    await expect(page.getByTestId('chart-revenue-vs-expenses')).toBeVisible()
    await expect(page.getByTestId('chart-status-distribution')).toBeVisible()

    // Filter: "Tout" => includes the old concert (10 revenue + 5 expense)
    await page.getByTestId('stats-filter-period').click()
    await page.getByRole('option', { name: 'Tout' }).click()

    await expect(page.getByTestId('kpi-revenue-total')).toContainText('160,00')
    await expect(page.getByTestId('kpi-expenses-total')).toContainText('85,00')
    await expect(page.getByTestId('kpi-net-total')).toContainText('75,00')
  })
})
