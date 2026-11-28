import { navigateToInvoices } from './navigation'
import { test, expect, type Page } from '@playwright/test'
import type { AppState } from '../../src/types'
import { duoDrafts, households } from '../duoFixtures'
import { documentAt, documentFamily, documentDraft } from '../documentFixtures'
import { saveInvoiceDraft } from '../../src/lib/invoiceActions'
import { parseBackup, serializeBackup, STORAGE_KEY } from '../../src/lib/storage'

async function stateOf(page: Page): Promise<AppState> {
  return parseBackup((await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY))!)
}
async function seed(page: Page, state: AppState) {
  await page.goto('/')
  await page.evaluate(async (raw) => {
    const path = '/src/lib/storage.ts'
    const { StorageSession } = await import(path)
    await new StorageSession().restore(raw)
  }, serializeBackup(state))
  await page.reload()
}
async function openDraft(page: Page, name: string) {
  await navigateToInvoices(page)
  await page
    .locator('.invoice-list-table .invoice-data-row')
    .filter({ hasText: name })
    .getByRole('button', { name: 'Entwurf', exact: true })
    .click()
  await page.locator('.invoice-detail').getByRole('button', { name: 'Bearbeiten', exact: true }).click()
  return page.getByRole('dialog', { name: 'Entwurf bearbeiten', exact: true })
}

test('P03 Browser: beide Erziehungsberechtigte ausdrücklich auf einer gemeinsamen Duo-Rechnung wählen', async ({
  page,
}) => {
  const state = documentFamily()
  await seed(
    page,
    saveInvoiceDraft(
      state,
      { ...documentDraft(), recipients: [].map((id) => ({ type: 'guardian' as const, id })) },
      false,
      documentAt,
    ),
  )
  const editor = await openDraft(page, 'Testkind A')
  const audience = editor.getByRole('group', { name: 'Rechnungsempfänger' })
  await audience.locator('label.choice-chip').filter({ hasText: 'Empfaenger A' }).click()
  await audience.locator('label.choice-chip').filter({ hasText: 'Empfaenger B' }).click()
  await expect(audience.getByRole('checkbox', { name: /Empfaenger A/ })).toBeChecked()
  await expect(audience.getByRole('checkbox', { name: /Empfaenger B/ })).toBeChecked()
  await editor.getByRole('combobox', { name: 'Art', exact: true }).selectOption('duo')
  await expect(editor.getByRole('textbox', { name: 'Einzelpreis €', exact: true })).toHaveValue('20')
  await editor.getByRole('button', { name: 'Finalisieren', exact: true }).click()
  await expect(editor).not.toBeVisible()
  await page.reload()
  const saved = await stateOf(page)
  expect(saved.invoices).toHaveLength(1)
  expect(saved.documentVersions).toHaveLength(1)
  expect(saved.invoices[0].snapshot?.recipients.map((person) => person.id)).toEqual(['g-a', 'g-b'])
  expect(saved.invoices[0].number).toBe('2026-0001-a')
  expect('duoGroups' in saved).toBe(false)
  await expect(page.getByRole('button', { name: 'Duo · zwei Haushalte', exact: true })).toHaveCount(0)
})

test('P03 Browser: unabhängige Entwürfe überstehen Speicherkonflikt und Quota ohne Partnerabschluss', async ({
  page,
  context,
}) => {
  await seed(page, duoDrafts())
  const second = await context.newPage()
  await second.goto('/')
  const firstEditor = await openDraft(page, households[0].student),
    secondEditor = await openDraft(second, households[1].student)
  const before = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)
  await page.evaluate((key) => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (target, value) {
      if (target === key) throw new DOMException('Synthetischer P03-Quotafehler', 'QuotaExceededError')
      return original.call(this, target, value)
    }
  }, STORAGE_KEY)
  await firstEditor.getByRole('button', { name: 'Finalisieren', exact: true }).click()
  await expect(page.getByText('Synthetischer P03-Quotafehler', { exact: true }).first()).toBeVisible()
  expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBe(before)
  await page.reload()
  const retry = await openDraft(page, households[0].student)
  await retry.getByRole('button', { name: 'Finalisieren', exact: true }).click()
  await expect(retry).not.toBeVisible()
  await secondEditor.getByRole('button', { name: 'Finalisieren', exact: true }).click()
  await expect(second.locator('.external-update')).toBeVisible()
  const saved = await stateOf(second)
  expect(saved.documentVersions).toHaveLength(1)
  expect(saved.invoices.find((invoice) => invoice.id === 'duo-invoice-1')?.status).toBe('draft')
  await second.close()
})
