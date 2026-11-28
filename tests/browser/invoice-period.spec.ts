import { expect, test } from '@playwright/test'
import { documentAt, documentDraft, documentFamily } from '../documentFixtures'
import { saveInvoiceDraft } from '../../src/lib/invoiceActions'
import { parseBackup, serializeBackup, STORAGE_KEY } from '../../src/lib/storage'
import { navigateToInvoices } from './navigation'

test('Rechnung auswählen, fehlenden fünften Montag klären, Entwurf speichern und neu laden', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-12T12:00:00'))
  const source = documentDraft()
  source.items = [2, 9, 16, 23, 30].map((day) => ({
    ...source.items[0],
    id: 'november-lesson-' + day,
    serviceDate: '2026-11-' + String(day).padStart(2, '0'),
    lessonType: 'duo',
  }))
  source.recipients = [
    { type: 'guardian', id: 'g-a' },
    { type: 'guardian', id: 'g-b' },
  ]
  source.invoiceDate = '2026-12-01'
  source.dueDate = '2026-12-15'
  const initial = saveInvoiceDraft(documentFamily(), source, true, documentAt)
  await page.goto('/')
  await page.evaluate(async (raw) => {
    const path = '/src/lib/storage.ts'
    const { StorageSession } = await import(path)
    await new StorageSession().restore(raw)
  }, serializeBackup(initial))
  const stored = () => page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)
  const before = await stored()
  await page.reload()
  await navigateToInvoices(page)
  await page.getByRole('button', { name: initial.invoices[0].number!, exact: true }).click()
  const next = page.getByRole('button', { name: 'Für nächsten Zeitraum', exact: true })
  await next.click()
  const editor = page.getByRole('dialog', { name: 'Für nächsten Zeitraum' })
  await expect(editor.getByLabel('Zielmonat')).toHaveValue('2026-12')
  await expect(editor.getByLabel('Rechnungsdatum', { exact: true })).toHaveValue('2026-12-12')
  await expect(editor.getByLabel('Fällig am', { exact: false })).toHaveValue('2026-12-26')
  const items = editor.locator('.editor-item')
  await expect(items).toHaveCount(5)
  await expect(items.first()).toContainText('Montag')
  await expect(items.first()).toContainText('Testkind A')
  await expect(items.first().locator('input[type=date]')).toHaveValue('2026-12-07')
  await expect(items.last().getByRole('status')).toContainText('Der fünfte Montag')
  await expect(editor.getByRole('button', { name: 'Als Entwurf speichern' })).toBeDisabled()
  await expect(editor.getByRole('button', { name: 'Finalisieren', exact: true })).toBeDisabled()
  await editor.getByRole('button', { name: 'Abbrechen', exact: true }).click()
  await expect(editor).toHaveCount(0)
  expect(await stored()).toBe(before)

  await next.click()
  await editor.getByLabel('Zielmonat').fill('2027-03')
  await expect(items.last().locator('input[type=date]')).toHaveValue('2027-03-29')
  await editor.getByLabel('Zielmonat').fill('2026-12')
  await expect(items.last().locator('input[type=date]')).toHaveValue('')
  await items.last().locator('input[type=date]').fill('2026-12-30')
  await items.last().getByRole('textbox', { name: 'Einzelpreis €', exact: true }).fill('12,50')
  await editor.getByLabel('Zielmonat').fill('2027-03')
  await expect(editor.getByRole('button', { name: 'Monat ändern und Bearbeitung verwerfen' })).toBeVisible()
  await editor.getByRole('button', { name: 'Bearbeitung behalten' }).click()
  await expect(items.last().locator('input[type=date]')).toHaveValue('2026-12-30')
  await expect(items.last().getByRole('textbox', { name: 'Einzelpreis €', exact: true })).toHaveValue('12,50')
  await editor.getByRole('button', { name: 'Als Entwurf speichern' }).click()
  await expect(editor).toHaveCount(0)
  await page.reload()
  const saved = parseBackup((await stored())!)
  expect(saved.invoices).toHaveLength(2)
  expect(saved.documentVersions).toEqual(initial.documentVersions)
  expect(saved.counters).toEqual(initial.counters)
  expect(saved.payments).toEqual(initial.payments)
  expect(saved.invoices[1].recipients).toEqual(initial.invoices[0].recipients)
  expect(saved.invoices[1].number).toBeNull()
  expect(saved.invoices[1].items.map((item) => item.serviceDate)).toEqual([
    '2026-12-07',
    '2026-12-14',
    '2026-12-21',
    '2026-12-28',
    '2026-12-30',
  ])
  expect(saved.invoices[1].items[4].unitPrice).toBe(12.5)
})

test('Zusatztermin verlangt bei abweichenden Preisen eine ausgewählte Ausgangsposition', async ({ page }) => {
  const source = documentDraft()
  source.items = [6, 13, 20, 27].map((day, index) => ({
    ...source.items[0],
    id: 'july-lesson-' + day,
    serviceDate: '2026-07-' + String(day).padStart(2, '0'),
    unitPrice: index < 3 ? 30 : 50,
    quantity: 1,
  }))
  const initial = saveInvoiceDraft(documentFamily(), source, true, documentAt)
  await page.goto('/')
  await page.evaluate(async (raw) => {
    const path = '/src/lib/storage.ts'
    const { StorageSession } = await import(path)
    await new StorageSession().restore(raw)
  }, serializeBackup(initial))
  await page.reload()
  await navigateToInvoices(page)
  await page.getByRole('button', { name: initial.invoices[0].number!, exact: true }).click()
  await page.getByRole('button', { name: 'Für nächsten Zeitraum', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Für nächsten Zeitraum' })
  const add = editor.getByRole('button', { name: 'Termin ergänzen', exact: true })
  await expect(editor.getByRole('combobox', { name: /Ausgangsposition für Montag/ })).toBeVisible()
  await expect(add).toBeDisabled()
  await editor.getByRole('combobox', { name: /Ausgangsposition für Montag/ }).selectOption({ index: 2 })
  await add.click()
  await expect(add).toHaveCount(0)
  await expect(editor.locator('.editor-item').last().locator('input[type=date]')).toHaveValue('2026-08-31')
  await expect(editor.locator('.modal-total')).toContainText('190,00')
  await editor.getByLabel('Rechnungsdatum', { exact: true }).fill('2026-08-20')
  await expect(editor.getByLabel('Fällig am', { exact: false })).toHaveValue('2026-09-03')
})
