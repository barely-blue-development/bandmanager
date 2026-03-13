import { test, expect } from '@playwright/test'

test.describe('Contact bug reproduction', () => {
    test.beforeEach(async ({ page }) => {
        await page.goto('/?__e2e')
        await page.evaluate(() => {
            window.localStorage.clear()
            window.sessionStorage.clear()
        })
    })

    test('create contact after navigation', async ({ page }) => {
        await page.goto('/?__e2e')
        // Click on a link to Contacts in the assumed sidebar or nav
        // Wait, the sidebar has a link to Contacts.
        await page.getByRole('link', { name: 'Contacts' }).click()

        await expect(page.getByRole('heading', { name: 'Contacts' })).toBeVisible()

        // 1st time
        await page.getByTestId('contact-add').click()
        await page.getByTestId('contact-last').fill('Doe')
        await page.getByTestId('contact-submit').click()

        await expect(page.getByText('Contact créé', { exact: true })).toBeVisible()
        await expect(page.getByText('Doe')).toBeVisible()

        // 2nd time without refresh
        await page.getByTestId('contact-add').click()
        await page.getByTestId('contact-last').fill('Smith')
        await page.getByTestId('contact-submit').click()

        await expect(page.getByText('Contact créé', { exact: true })).toBeVisible()
        await expect(page.getByText('Smith')).toBeVisible()
    })
})
