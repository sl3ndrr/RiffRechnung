import { confirmBackupImport } from './navigation'
import { test, expect } from '@playwright/test'
import { documentAt, documentDraft, documentFamily } from '../documentFixtures'
import { saveInvoiceDraft } from '../../src/lib/invoiceActions'
import { parseBackup, STORAGE_KEY, serializeBackup } from '../../src/lib/storage'

test('P05 Browser: Ein Namensfeld und beide eingefrorenen Anschriften bleiben nach Backup und Reload erhalten', async ({
  page,
}) => {
  const family = documentFamily()
  family.guardians[0].name = 'Familie Müller, Dr. Anna'
  const issued = saveInvoiceDraft(
    family,
    {
      ...documentDraft(),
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
    name: 'kontaktbestand.json',
    mimeType: 'application/json',
    buffer: Buffer.from(serializeBackup(issued)),
  })
  expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBeNull()
  await confirmBackupImport(page)
  await expect(page.getByText(/Wiederherstellung lokal gespeichert/)).toBeVisible()
  await page.reload()
  const migrated = parseBackup((await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY))!)
  expect(migrated).toEqual(issued)
  expect(migrated.invoices[0].snapshot?.recipients.map((person) => person.street)).toEqual(['Testweg 2', 'Testweg 3'])
  expect(migrated.documentVersions[0].outputSnapshot.iban).toBe(issued.documentVersions[0].outputSnapshot.iban)
  await page.getByRole('button', { name: 'Personen', exact: true }).first().click()
  await page.getByRole('button', { name: /Familie Müller, Dr. Anna bearbeiten/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Erziehungsberechtigte Person bearbeiten' })
  await expect(dialog.getByLabel('Name *')).toHaveValue('Familie Müller, Dr. Anna')
  await expect(dialog.getByLabel('Vorname *')).toHaveCount(0)
  await expect(dialog.getByLabel('Nachname *')).toHaveCount(0)
  await expect(dialog.getByText(/IBAN|Interne Notiz|Unverändert behalten/)).toHaveCount(0)
  await dialog.getByLabel('Name *').fill('Madonna')
  await dialog.getByRole('button', { name: 'Speichern' }).click()
  await expect(dialog).not.toBeVisible()
  await page.reload()
  const changed = parseBackup((await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY))!)
  expect(changed.guardians[0].name).toBe('Madonna')
  expect(changed.documentVersions).toEqual(migrated.documentVersions)
  expect(changed.invoices).toEqual(migrated.invoices)
})
