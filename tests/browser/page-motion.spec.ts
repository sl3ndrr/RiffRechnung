import { test, expect, type Page } from '@playwright/test'
import { serializeBackup } from '../../src/lib/storage'
import { dashboardStats } from '../../src/lib/dashboardStats'
import { euro } from '../../src/lib/utils'
import { dashboardFixture, dashboardManyOpen, dashboardNow } from '../dashboardFixtures'
import { navigateToInvoices } from './navigation'

async function seed(page: Page, many = false) {
  await page.clock.setFixedTime(dashboardNow)
  await page.goto('/')
  await page.evaluate(
    async (raw) => {
      const path = '/src/lib/storage.ts'
      const { StorageSession } = await import(path)
      await new StorageSession().restore(raw)
    },
    serializeBackup(many ? dashboardManyOpen() : dashboardFixture()),
  )
  await page.reload()
}

const navigation = (page: Page) => page.locator('.sidebar')

test('3.AP7: Dashboard-Endwerte sind sofort zugänglich und erreichen exakt die AP2-Kennzahlen', async ({ page }) => {
  await seed(page)
  const expected = dashboardStats(dashboardFixture(), dashboardNow)
  const values = [expected.open.totalCents, expected.open.overdueCents, expected.paid.currentMonth.cents]
    .map((value) => euro.format(value / 100))
    .concat(String(expected.people.activeStudents))
  await expect(page.locator('.dashboard-stat__value')).toHaveText(values)
  await expect(page.locator('.dashboard-stat__value[aria-hidden="true"]')).toHaveCount(0)
  await page.getByRole('combobox', { name: 'Diagrammjahr', exact: true }).selectOption('2025')
  await expect(page.locator('.dashboard-stat--paid .dashboard-stat__value')).toHaveText(euro.format(0))
  await expect(page.locator('.dashboard-average')).toContainText(`Jahressumme ${euro.format(50)}`)
})

test('3.AP7: Suche, Offen-Filter und Zahlung bleiben ohne Eintrittsanimation bedienbar', async ({ page }) => {
  await seed(page, true)
  await navigateToInvoices(page)
  const firstRow = page.locator('.invoice-list-table .invoice-data-row').first()
  await page.getByRole('searchbox', { name: 'Rechnungen durchsuchen', exact: true }).fill('2026')
  await expect(firstRow).toHaveCSS('animation-name', 'none')
  await page.getByRole('searchbox', { name: 'Rechnungen durchsuchen', exact: true }).fill('')
  await page
    .getByRole('group', { name: 'Statusfilter' })
    .getByRole('button', { name: /^Offen / })
    .click()
  await expect(firstRow).toHaveCSS('animation-name', 'none')
  await page.getByRole('button', { name: '2026-0001-a', exact: true }).click()
  await page.getByLabel('Tatsächlicher Zahlungstag', { exact: true }).fill('2026-09-16')
  await page.getByRole('button', { name: 'Vollzahlung erfassen', exact: true }).click()
  await expect(page.locator('.invoice-detail__amount .status-chip').first()).toHaveText('Bezahlt')
  await expect(firstRow).toHaveCSS('animation-name', 'none')
})

test('3.AP7: Suche, Aktivfilter und Speichern aktualisieren die Personenliste', async ({ page }) => {
  await seed(page)
  await navigation(page).getByRole('button', { name: 'Personen', exact: true }).click()
  await page.getByRole('searchbox', { name: 'Personen durchsuchen', exact: true }).fill('Testkind A')
  await expect(page.locator('.student-card')).toHaveCount(1)
  await expect(page.locator('.student-card')).toHaveCSS('animation-name', 'none')
  await page.getByRole('searchbox', { name: 'Personen durchsuchen', exact: true }).fill('')
  await page.getByLabel('Nur aktive Lernende anzeigen').uncheck()
  await page.locator('.student-card').first().getByRole('button', { name: 'Bearbeiten', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Lernende Person bearbeiten', exact: true })
  await dialog.getByLabel('Name *', { exact: true }).fill('Aktualisierte Person')
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await expect(page.locator('.student-card').filter({ hasText: 'Aktualisierte Person' })).toHaveCount(1)
})

test('3.AP7: Detailwechsel hält nur einen bedienbaren Bereich und Eingaben sind sofort möglich', async ({ page }) => {
  await seed(page)
  await navigateToInvoices(page)
  await page.getByRole('button', { name: '2026-0001-a', exact: true }).click()
  await page.getByRole('button', { name: '2026-0002-a', exact: true }).click()
  await expect(page.locator('.invoice-detail')).toHaveCount(1)
  await expect(page.locator('.invoice-detail .status-chip')).toHaveCount(1)
  await expect(page.getByRole('complementary', { name: 'Details zu 2026-0002-a', exact: true })).toHaveCount(1)
  await expect(page.getByRole('complementary', { name: 'Details zu 2026-0001-a', exact: true })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Detailansicht schließen', exact: true })).toBeFocused()
  await page.getByLabel('Tatsächlicher Zahlungstag', { exact: true }).fill('2026-09-16')
  await expect(page.getByLabel('Tatsächlicher Zahlungstag', { exact: true })).toHaveValue('2026-09-16')
})

test('3.AP7: Editor entfernt Positionen sofort und lässt die verbleibende Zeile bedienbar', async ({ page }) => {
  await seed(page)
  await page.getByRole('button', { name: 'Neue Rechnung', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Neue Rechnung', exact: true })
  const student = dialog.getByRole('group', { name: 'Lernende', exact: true }).getByRole('checkbox').first()
  await student.press('Space')
  await expect(student).toBeChecked()
  await expect(dialog.locator('[data-item-id]')).toHaveCount(1)
  await dialog.getByRole('button', { name: 'Position', exact: true }).click()
  await expect(dialog.locator('[data-item-id]')).toHaveCount(2)
  await dialog.locator('[data-item-id]').last().getByLabel('Beschreibung', { exact: true }).fill('Sofort bedienbar')
  await dialog.getByRole('button', { name: 'Position 1 löschen', exact: true }).click()
  await expect(dialog.locator('[data-item-id]')).toHaveCount(1)
  await expect(dialog.locator('[data-item-id]').getByLabel('Beschreibung', { exact: true })).toHaveValue(
    'Sofort bedienbar',
  )
  await expect(dialog.locator('.editor-item--exit')).toHaveCount(0)
})

test('Eine Restzahlung bestätigt den Banktag und lässt frühere Eingänge erhalten', async ({ page }) => {
  await seed(page)
  await navigateToInvoices(page)
  await page.getByRole('button', { name: '2026-0002-a', exact: true }).click()
  const detail = page.getByRole('complementary', { name: 'Details zu 2026-0002-a', exact: true })
  const confirm = detail.getByRole('button', { name: 'Restzahlung erfassen', exact: true })
  await expect(detail.getByText(/Offener Restbetrag 25,00/)).toBeVisible()
  await expect(confirm).toBeDisabled()
  await detail.getByLabel('Tatsächlicher Zahlungstag', { exact: true }).fill('2026-09-16')
  await confirm.click()
  await expect(detail.locator('.status-chip').first()).toHaveText('Bezahlt')
  await page.reload()
  await navigateToInvoices(page)
  await page.getByRole('button', { name: '2026-0002-a', exact: true }).click()
  await expect(detail.locator('.status-chip').first()).toHaveText('Bezahlt')
  const incoming = await page.evaluate(async () => {
    const path = '/src/lib/storage.ts'
    const { StorageSession } = await import(path)
    return new StorageSession().state.payments.map(
      ({ amountCents, paidAt }: { amountCents: number; paidAt: string | null }) => ({ amountCents, paidAt }),
    )
  })
  expect(incoming).toEqual([
    { amountCents: 1000, paidAt: '2026-02-03' },
    { amountCents: 500, paidAt: null },
    { amountCents: 5000, paidAt: '2025-12-15' },
    { amountCents: 2500, paidAt: '2026-09-16' },
  ])
})
