import { test, expect } from '@playwright/test'

test.describe('Concert preparation (E2E mode)', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/?__e2e')
    await page.evaluate(() => {
      window.localStorage.clear()
      window.sessionStorage.clear()
    })
  })

  test('associate equipment and validate checklist', async ({ page }) => {
    // Create venue
    await page.goto('/venues?__e2e')
    await page.getByTestId('venue-add').click()
    await page.getByTestId('venue-name').fill('Le Préparatoire')
    await page.getByTestId('venue-type').click()
    await page.getByRole('option', { name: 'Salle' }).click()
    await page.getByTestId('venue-submit').click()
    await expect(page.getByText('Lieu créé', { exact: true })).toBeVisible()

    // Create equipment
    await page.goto('/equipment?__e2e')
    await page.getByTestId('equipment-add').click()
    await page.getByTestId('equipment-name').fill('Pedalboard')
    await page.getByTestId('equipment-category').click()
    await page.getByRole('option', { name: 'Accessoire' }).click()
    await page.getByTestId('equipment-submit').click()
    await expect(page.getByText('Matériel ajouté', { exact: true })).toBeVisible()

    // Create concert
    await page.goto('/concerts?__e2e')
    await page.getByTestId('concert-add').click()
    await page.getByTestId('concert-date-start-trigger').click()
    await page.getByRole('button', { name: '15' }).first().click()
    await page.keyboard.press('Escape')
    await page.getByTestId('concert-venue').click()
    await page.getByRole('option', { name: 'Le Préparatoire' }).click()
    await page.getByTestId('concert-submit').click()
    await expect(page.getByText('Concert créé', { exact: true })).toBeVisible()

    // Open preparation checklist
    await page.getByRole('link', { name: 'Le Préparatoire' }).click()
    await page.getByTestId('concert-preparation-link').click()
    await expect(page.getByTestId('concert-preparation')).toBeVisible()

    // Associate equipment
    await page.getByTestId('preparation-equipment-select').click()
    await page.getByRole('option', { name: 'Pedalboard' }).click()
    await page.getByTestId('preparation-add').click()
    await expect(page.getByText('Matériel ajouté au concert', { exact: true })).toBeVisible()

    // Validate equipment as ready
    await page.getByTestId('preparation-status-ready').click()
    await expect(page.getByTestId('preparation-status-badge')).toContainText('Préparation complète')
  })

  // BAR-1044 (recette BAR-1042) : déclencheur juste au-dessus de la barre de navigation du bas,
  // la liste s'ouvrait vers le bas et arrivait sur la barre (une option) ou la recouvrait (deux).
  for (const [label, names] of [
    ['une option', ['Ampli partagé']],
    ['deux options', ['Ampli partagé', 'Pedalboard']],
  ] as const) {
    test(`mobile : la liste « Choisir un équipement » reste au-dessus de la barre du bas (${label})`, async ({
      page,
      isMobile,
    }) => {
      test.skip(!isMobile, 'La barre de navigation du bas n’est affichée que sous md.')

      await page.evaluate((equipmentNames) => {
        const now = new Date().toISOString()
        const concert = {
          id: 'c-prep-liste',
          date_start: '2027-01-15T19:00:00.000Z',
          date_end: null,
          doors_time: null,
          soundcheck_time: null,
          concert_start_time: null,
          status: 'accepted',
          venue_id: null,
          contact_id: null,
          cachet: null,
          notes: null,
          gmail_thread_id: null,
          created_at: now,
          updated_at: now,
          created_by: null,
        }
        const equipment = equipmentNames.map((name, i) => ({
          id: `e-prep-liste-${i}`,
          name,
          description: null,
          category: 'amplification',
          owner_type: 'shared',
          owner_id: null,
          stored_at_user_id: 'e2e@example.com',
          photo_url: null,
          notes: null,
          is_active: true,
          created_at: now,
          updated_at: now,
          created_by: null,
          serial_number: null,
          sort_order: i,
        }))
        window.localStorage.setItem('bm_e2e_concerts', JSON.stringify([concert]))
        window.localStorage.setItem('bm_e2e_equipment', JSON.stringify(equipment))
      }, names)

      await page.goto('/concerts/c-prep-liste/preparation?__e2e')
      const trigger = page.getByTestId('preparation-equipment-select')
      await expect(trigger).toBeVisible()
      const nav = page.getByRole('navigation', { name: 'Navigation mobile' })
      const navTop = (await nav.boundingBox())!.y

      // Bas du déclencheur à 40 px de la barre, comme sur la capture de la recette.
      await trigger.evaluate(
        (el, target) => window.scrollBy(0, el.getBoundingClientRect().bottom - target),
        navTop - 40
      )
      const triggerBox = (await trigger.boundingBox())!
      expect(Math.round(navTop - (triggerBox.y + triggerBox.height))).toBe(40)

      await trigger.click()
      const listbox = page.getByRole('listbox')
      await expect(listbox).toBeVisible()
      // Mesure une fois l'animation d'ouverture finie et la position recalculée.
      await listbox.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)))
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      )

      const listBox = (await listbox.boundingBox())!
      expect(listBox.y).toBeGreaterThanOrEqual(0)
      expect(listBox.y + listBox.height).toBeLessThanOrEqual(navTop)
      await expect(page.getByRole('option')).toHaveCount(names.length)

      // Toujours sélectionnable.
      const last = names[names.length - 1]
      await page.getByRole('option', { name: last }).click()
      await expect(trigger).toContainText(last)
    })
  }
})
