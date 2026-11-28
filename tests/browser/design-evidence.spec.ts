import { test, expect } from '@playwright/test'
import { serializeBackup } from '../../src/lib/storage'
import { saveInvoiceDraft } from '../../src/lib/invoiceActions'
import { dashboardFixture, dashboardNow } from '../dashboardFixtures'
import { documentAt, documentDraft } from '../documentFixtures'

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
  { width: 1024, height: 768 },
]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`Arbeitsfläche bei ${viewport.width} × ${viewport.height} in ${theme}`, async ({ page }, testInfo) => {
      const { width } = viewport
      await page.setViewportSize(viewport)
      await page.clock.setFixedTime(dashboardNow)
      const source = dashboardFixture()
      source.settings.theme = theme
      source.guardians[0].name = 'Dr. Anna Maria Beispiel von der langen Musterstraße'
      source.students[0].name = 'Lernende Person mit einem mehrteiligen synthetischen Familiennamen'
      const draft = documentDraft()
      draft.items = [5, 12, 19].map((day) => ({
        ...draft.items[0],
        id: 'desktop-proof-' + day,
        serviceDate: '2026-10-' + String(day).padStart(2, '0'),
        description: 'Gitarrenunterricht und gemeinsame Rhythmusübung',
        quantity: 1,
        unitPrice: 5000,
      }))
      const state = saveInvoiceDraft(source, draft, true, documentAt)
      const invoice = state.invoices.at(-1)!
      await page.goto('/')
      await page.evaluate(async (raw) => {
        const path = '/src/lib/storage.ts'
        const { StorageSession } = await import(path)
        await new StorageSession().restore(raw)
      }, serializeBackup(state))
      await page.reload()
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      const capture = async (view: string) => {
        await page.evaluate(() => document.fonts.ready)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
        const path = testInfo.outputPath(`${view}-${width}-${theme}.png`)
        await page.screenshot({ path, animations: 'disabled' })
        await testInfo.attach(`${view}-${width}-${theme}`, { path, contentType: 'image/png' })
      }
      const navigation = page.getByRole('navigation', { name: 'Hauptnavigation', exact: true })
      await capture('dashboard')
      await navigation.getByRole('button', { name: 'Rechnungen', exact: true }).click()
      const row = page.getByRole('button', { name: invoice.number!, exact: true })
      await row.click()
      await expect(row).toHaveAttribute('aria-current', 'true')
      const detail = page.getByRole('complementary', { name: `Details zu ${invoice.number}` })
      const next = detail.getByRole('button', { name: 'Für nächsten Zeitraum', exact: true })
      await expect(next).toBeInViewport()
      await expect(detail.getByRole('button', { name: 'PDF / Drucken', exact: true })).toBeInViewport()
      await expect(detail.locator('.invoice-detail__amount')).toContainText('15.000,00')
      await expect(detail.getByText(source.guardians[0].name, { exact: true })).toBeVisible()
      if (width >= 1440) {
        const list = (await page.locator('.invoice-list-card').boundingBox())!
        const selected = (await detail.boundingBox())!
        expect(selected.x).toBeGreaterThan(list.x + list.width)
        expect(Math.abs(selected.y - list.y)).toBeLessThan(4)
      }
      await capture('invoices')

      await next.click()
      const editor = page.getByRole('dialog', { name: 'Für nächsten Zeitraum', exact: true })
      await expect(editor.locator('.editor-item')).toHaveCount(3)
      await expect(editor.locator('.modal-total')).toContainText('15.000,00')
      await editor.locator('.editor-item').first().scrollIntoViewIfNeeded()
      await capture('editor')
      await page.keyboard.press('Escape')
      await expect(editor).toHaveCount(0)
      await navigation.getByRole('button', { name: 'Einstellungen', exact: true }).click()
      await capture('settings')
    })
  }
}
