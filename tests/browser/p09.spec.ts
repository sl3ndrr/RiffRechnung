import { confirmBackupImport } from './navigation'
import { test, expect } from '@playwright/test'
import { documentAt, documentDraft, documentFamily } from '../documentFixtures'
import { saveInvoiceDraft } from '../../src/lib/invoiceActions'
import { parseBackup, serializeBackup, STORAGE_KEY } from '../../src/lib/storage'

test('P09 Browser: Backup und Wiederausgabe erhalten den eigenen Rechnungshinweis exakt', async ({ page }) => {
  const note = '  § 19 UStG: eigener Hinweis\nUnverändert erhalten.  '
  const issued = saveInvoiceDraft(
    documentFamily(),
    {
      ...documentDraft(),
      freeText: note,
      recipients: [
        { type: 'guardian', id: 'g-a' },
        { type: 'guardian', id: 'g-b' },
      ],
    },
    true,
    documentAt,
  )
  await page.goto('/')
  await page.getByRole('button', { name: 'Einstellungen', exact: true }).first().click()
  await page.locator('#backup input[type=file]').setInputFiles({
    name: 'rechnungshinweis.json',
    mimeType: 'application/json',
    buffer: Buffer.from(serializeBackup(issued)),
  })
  expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBeNull()
  await confirmBackupImport(page)
  await expect(page.getByText(/Wiederherstellung lokal gespeichert/)).toBeVisible()
  await page.reload()
  const migrated = parseBackup((await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY))!)
  expect(migrated).toEqual(issued)
  expect(migrated.invoices[0].freeText).toBe(note)
  const stored = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)
  expect(stored).not.toMatch(/introText|legalText|defaultLegalText|outputLegalText/)
  await page.evaluate(
    async ({ state, invoiceId }) => {
      const path = '/tests/browser/documentPrintHarness.tsx'
      const { mountDocument } = await import(path)
      mountDocument(state, invoiceId)
    },
    { state: migrated, invoiceId: migrated.invoices[0].id },
  )
  await expect(page.locator('.invoice-paper')).toContainText('Hiermit stelle ich die folgenden Leistungen in Rechnung.')
  await expect(page.locator('.invoice-paper')).toContainText('Privatrechnung')
  await expect(page.locator('.invoice-paper')).toContainText('§ 19 UStG: eigener Hinweis')
  await expect(page.locator('.invoice-paper')).toContainText('Empfaenger A')
  await expect(page.locator('.invoice-paper')).toContainText('Empfaenger B')
})
