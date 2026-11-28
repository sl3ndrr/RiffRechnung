import { LAST_BACKUP_AT_KEY } from '../../src/lib/storageFormat'
import { testOrigin } from './testOrigin'
import { confirmBackupImport } from './navigation'
import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import type { AppState } from '../../src/types'
import { dashboardStats } from '../../src/lib/dashboardStats'
import { createDemoState, emptyState } from '../../src/lib/defaults'
import { parseBackup, serializeBackup, STORAGE_KEY } from '../../src/lib/storage'
import { euro } from '../../src/lib/utils'
import { documentAt, documentDraft } from '../documentFixtures'
import { changeInvoiceStatus, saveInvoiceDraft } from '../../src/lib/invoiceActions'
import { createCorrectionDraft } from '../../src/lib/documents'
import { saveStudentState } from '../../src/lib/commands'
import { requireSuccess } from '../../src/lib/result'
import { dashboardFixture, dashboardManyOpen, dashboardNow } from '../dashboardFixtures'

async function seed(page: Page, state: AppState) {
  await page.clock.setFixedTime(dashboardNow)
  await page.goto('/')
  await page.evaluate(async (raw) => {
    const path = '/src/lib/storage.ts'
    const { StorageSession } = await import(path)
    await new StorageSession().restore(raw)
  }, serializeBackup(state))
  await page.reload()
}

const amount = (page: Page, title: string) =>
  page.getByRole('article', { name: title, exact: true }).locator('.dashboard-stat__value')
const navigation = (page: Page) => page.locator('.sidebar')
const monthCard = 'Zahlungseingang September 2026'

test('3.AP3: Startseite begrüßt den gespeicherten Vornamen und zeigt exakte Fixture-Zahlen', async ({ page }) => {
  await seed(page, dashboardFixture())
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Guten Morgen, Anna')
  await expect(page.locator('.dashboard-header time')).toHaveText('Mittwoch, 16. September 2026')
  await expect(navigation(page).getByRole('button', { name: 'Dashboard', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(amount(page, 'Offen')).toHaveText(euro.format(55))
  await expect(amount(page, 'Überfällig')).toHaveText(euro.format(30))
  await expect(amount(page, monthCard)).toHaveText(euro.format(0))
  await expect(amount(page, 'Aktive Lernende')).toHaveText('1')
  await expect(page.locator('.dashboard-drafts')).toHaveText(`1 Entwurf · ${euro.format(7.58)}`)
  await expect(page.locator('.dashboard-chart-note')).toContainText('1 Zahlung ohne bestätigten Zahlungstag: 5,00')
  await expect(page.getByRole('article', { name: 'Überfällig', exact: true })).toContainText('1 überfällige Rechnung')
  await expect(page.getByRole('heading', { name: 'Noch nicht gezahlt (2)', exact: true })).toBeVisible()
  await expect(page.locator('.dashboard-open-row__person > strong')).toHaveText(['2026-0001-a', '2026-0002-a'])
  await expect(page.locator('.dashboard-open-row').first()).toContainText('2 Tage überfällig')
  await expect(page.locator('.dashboard-open-row').first()).toContainText('seit 15 Tagen offen')
  await expect(page.locator('.dashboard-open-row').last()).toContainText('Fällig in 4 Tagen')
  await expect(page.getByRole('button', { name: 'Neue Rechnung', exact: true })).toHaveCount(1)
  await page.getByRole('button', { name: 'Neue Rechnung', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Neue Rechnung', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
})

test('3.AP3: offene Rechnung öffnet per Enter die ausgewählte Rechnungsansicht', async ({ page }) => {
  await seed(page, dashboardFixture())
  await page.locator('.dashboard-open-row').last().press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Rechnungen', exact: true })).toBeVisible()
  await expect(page.locator('.invoice-detail h2')).toHaveText('2026-0002-a')
  await expect(page.getByRole('button', { name: 'Detailansicht schließen', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('.invoice-detail')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '2026-0002-a', exact: true })).toBeFocused()
})

test('Laufender Monat, offene Restbeträge und aktive Erwachsene bleiben von der Diagrammauswahl unabhängig', async ({
  page,
}) => {
  let state = dashboardFixture()
  const partial = state.payments[0]
  state.payments.push(
    { ...partial, id: 'september-one', paidAt: '2026-09-14', amountCents: 355 },
    { ...partial, id: 'september-two', paidAt: '2026-09-15', amountCents: 645 },
  )
  state = createCorrectionDraft(state, state.invoices[0].id, 'Text berichtigen', documentAt)
  state = requireSuccess(
    saveStudentState(state, {
      ...state.students[0],
      id: 'dashboard-adult',
      name: 'Erwachsene Testperson',
      billingCode: '',
      guardianIds: [],
      selfPayer: true,
    }),
  )
  await seed(page, state)
  // Nachgerechnet: 30 € Originalanspruch plus 40 € abzüglich 10 €, 5 €, 3,55 € und 6,45 €.
  await expect(amount(page, 'Offen')).toHaveText(euro.format(45))
  await expect(amount(page, 'Überfällig')).toHaveText(euro.format(30))
  await expect(amount(page, 'Aktive Lernende')).toHaveText('2')
  await expect(page.locator('.dashboard-drafts')).toHaveText(`2 Entwürfe · ${euro.format(37.58)}`)
  await expect(amount(page, monthCard)).toHaveText(euro.format(10))
  await expect(page.getByRole('article', { name: monthCard })).toContainText('2 bestätigte Eingänge')
  const year = page.getByRole('combobox', { name: 'Diagrammjahr', exact: true })
  await expect(year.locator('option')).toHaveText(['2026', '2025'])
  const table = page.getByRole('table', { name: /Zahlungseingang pro Monat/ })
  await expect(table.locator('tbody tr')).toHaveCount(12)
  await expect(table.getByRole('row', { name: /Februar/ })).toContainText(euro.format(10))
  await expect(table.getByRole('row', { name: /September/ })).toContainText(euro.format(10))
  await expect(page.locator('.dashboard-average')).toContainText(`Jahressumme ${euro.format(20)}`)
  await year.selectOption('2025')
  await expect(amount(page, monthCard)).toHaveText(euro.format(10))
  await expect(amount(page, 'Offen')).toHaveText(euro.format(45))
  await expect(table).toHaveAccessibleName(/2025/)
  await expect(table.getByRole('row', { name: /Dezember/ })).toContainText(euro.format(50))
  await expect(page.locator('.dashboard-chart__month--empty')).toHaveCount(11)
  await year.selectOption('2026')
  await expect(amount(page, monthCard)).toHaveText(euro.format(10))
})

test('3.AP3: leerer Einstieg, Namenshinweis und Person anlegen sind bedienbar', async ({ page }) => {
  await page.clock.setFixedTime(dashboardNow)
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Guten Morgen')
  await expect(page.getByRole('heading', { name: 'Willkommen bei RiffRechnung', exact: true })).toBeVisible()
  await expect(
    page.getByText('1 Einstellungen ausfüllen · 2 Person anlegen · 3 Erste Rechnung erstellen'),
  ).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Diagrammjahr', exact: true }).locator('option')).toHaveText(['2026'])
  await expect(page.locator('.dashboard-chart__month--empty')).toHaveCount(12)
  await expect(page.getByRole('heading', { name: 'Keine offenen Forderungen' })).toBeVisible()
  await expect(page.locator('.dashboard-backup')).toHaveCount(0)
  await page.getByRole('button', { name: 'Neue Rechnung', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Neue Rechnung', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await page
    .locator('.dashboard-name-hint')
    .getByRole('button', { name: 'Namen in den Einstellungen hinterlegen', exact: true })
    .click()
  await expect(page.getByRole('heading', { name: 'Einstellungen', exact: true })).toBeVisible()
  await navigation(page).getByRole('button', { name: 'Dashboard', exact: true }).click()
  await page.getByRole('button', { name: 'Person anlegen', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Erziehungsberechtigte Person anlegen', exact: true })
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('Name *', { exact: true }).fill('Neue Familie')
  await dialog.getByRole('button', { name: 'Speichern', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await navigation(page).getByRole('button', { name: 'Dashboard', exact: true }).click()
  await expect(amount(page, 'Aktive Lernende')).toHaveText('0')
  expect(parseBackup((await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY))!).guardians[0].name).toBe(
    'Neue Familie',
  )
})

test('3.AP3: acht Vorschauzeilen führen zur vollständigen offenen Liste mit Statusfilter', async ({ page }) => {
  await seed(page, dashboardManyOpen())
  await expect(page.getByRole('heading', { name: 'Noch nicht gezahlt (10)', exact: true })).toBeVisible()
  await expect(page.locator('.dashboard-open-row')).toHaveCount(8)
  await page.getByRole('button', { name: 'Alle in Rechnungen anzeigen', exact: true }).click()
  await expect(
    page.getByRole('group', { name: 'Statusfilter' }).getByRole('button', { name: /^Offen / }),
  ).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.invoice-list-table .invoice-data-row')).toHaveCount(10)
  await expect(page.locator('.invoice-detail')).toHaveCount(0)
})

test('Offen und Überfällig öffnen reproduzierbar die passende Liste mit Tastaturfokus', async ({ page }) => {
  await seed(page, dashboardFixture())
  const dashboard = navigation(page).getByRole('button', { name: 'Dashboard', exact: true })
  const status = page.getByRole('group', { name: 'Statusfilter' })
  const filter = (label: string) => status.getByRole('button', { name: new RegExp(`^${label} `) })
  const search = page.getByRole('searchbox', { name: 'Rechnungen durchsuchen' })
  const rows = page.locator('.invoice-list-table .invoice-data-row')
  await page.getByRole('button', { name: /^Offene Rechnungen anzeigen/ }).press('Enter')
  await expect(filter('Offen')).toBeFocused()
  await expect(filter('Offen')).toHaveAttribute('aria-pressed', 'true')
  await expect(rows).toHaveCount(2)
  await search.fill('keine Treffer')
  await filter('Entwurf').click()
  await dashboard.click()
  await page.getByRole('button', { name: /^Offene Rechnungen anzeigen/ }).click()
  await expect(filter('Offen')).toHaveAttribute('aria-pressed', 'true')
  await expect(search).toHaveValue('')
  await expect(rows).toHaveCount(2)
  await dashboard.click()
  await page.getByRole('button', { name: /^Überfällige Rechnungen anzeigen/ }).click()
  await expect(filter('Überfällig')).toBeFocused()
  await expect(filter('Überfällig')).toHaveAttribute('aria-pressed', 'true')
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('2026-0001-a')
})

test('3.AP3: Dashboard-Backup exportiert den bestätigten Bestand und entfernt die Erinnerung', async ({ page }) => {
  const fixture = dashboardFixture()
  await seed(page, fixture)
  const downloading = page.waitForEvent('download')
  await page.locator('.dashboard-backup').getByRole('button', { name: 'JSON exportieren', exact: true }).click()
  const download = await downloading
  expect(parseBackup(await readFile((await download.path())!, 'utf8'))).toEqual(fixture)
  await expect(page.locator('.dashboard-backup')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.dashboard-backup')).toHaveCount(0)
  await page.evaluate(
    (key) => localStorage.setItem(key, new Date('2026-08-16T12:00:00').toISOString()),
    LAST_BACKUP_AT_KEY,
  )
  await page.reload()
  await expect(page.locator('.dashboard-backup')).toBeVisible()
})

test('3.AP3: Demo-Zahlen stimmen und die Backup-Erinnerung bleibt aus', async ({ page }) => {
  await page.clock.setFixedTime(dashboardNow)
  await page.goto('/')
  const before = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)
  await page.getByRole('button', { name: 'Mit Beispieldaten testen', exact: true }).click()
  const expected = dashboardStats(createDemoState(dashboardNow), dashboardNow)
  await expect(amount(page, monthCard)).toHaveText(euro.format(expected.paid.currentMonth.cents / 100))
  await expect(amount(page, 'Offen')).toHaveText(euro.format(expected.open.totalCents / 100))
  await expect(page.locator('.dashboard-drafts')).toContainText(euro.format(expected.drafts.totalCents / 100))
  await expect(page.locator('.dashboard-backup')).toHaveCount(0)
  expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBe(before)
})

test('3.AP3: Wiederherstellung und Zurücksetzen führen auf das Dashboard', async ({ page, browser }) => {
  await seed(page, emptyState())
  await navigation(page).getByRole('button', { name: 'Einstellungen', exact: true }).click()
  const fixture = dashboardFixture()
  await page.locator('#backup input[type=file]').setInputFiles({
    name: 'dashboard.json',
    mimeType: 'application/json',
    buffer: Buffer.from(serializeBackup(fixture)),
  })
  await confirmBackupImport(page)
  await expect(page.locator('.dashboard-page')).toBeVisible()
  await expect(amount(page, 'Offen')).toHaveText(euro.format(55))
  // Exercise the explicit confirmation in a fresh profile as well.
  const context = await browser.newContext({ baseURL: testOrigin })
  try {
    const fresh = await context.newPage()
    await fresh.goto('/')
    await navigation(fresh).getByRole('button', { name: 'Einstellungen', exact: true }).click()
    await fresh.getByRole('button', { name: 'Daten zurücksetzen', exact: true }).click()
    await fresh.getByRole('alertdialog').getByRole('checkbox').check()
    await fresh.getByRole('alertdialog').getByRole('button', { name: 'Endgültig zurücksetzen', exact: true }).click()
    await expect(fresh.locator('.dashboard-page')).toBeVisible()
  } finally {
    await context.close()
  }
})

for (const width of [320, 390, 768, 1024, 1181, 1280, 1440, 1920])
  for (const theme of ['light', 'dark'] as const) {
    test(`Dashboard: große Kennzahlen passen einzeilig bei ${width}px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 960 })
      const state = dashboardFixture()
      state.settings.theme = theme
      // Echte React-Kennzahlen aus gültigen Belegen statt nachträglicher DOM-Texte.
      const draft = documentDraft()
      draft.items = [{ ...draft.items[0], id: 'large-dashboard', quantity: 1, unitPrice: 1234567.89 }]
      let large = saveInvoiceDraft(state, draft, true, documentAt)
      large = saveInvoiceDraft(large, { ...draft, items: [{ ...draft.items[0], id: 'large-paid' }] }, true, documentAt)
      large = changeInvoiceStatus(large, large.invoices.at(-1)!.id, 'paid', documentAt, '2026-09-16')
      large = saveInvoiceDraft(
        large,
        { ...draft, items: [{ ...draft.items[0], id: 'large-draft' }] },
        false,
        documentAt,
      )
      await seed(page, large)
      const stats = dashboardStats(large, dashboardNow)
      const values = [stats.open.totalCents, stats.open.overdueCents, stats.paid.currentMonth.cents]
        .map((cents) => euro.format(cents / 100))
        .concat(String(stats.people.activeStudents))
      await expect(page.locator('.dashboard-stat__value')).toHaveText(values)
      if (width >= 1181) {
        const geometry = await page
          .locator('.dashboard-stat__value')
          .evaluateAll((nodes) =>
            nodes.map((node) => ({ font: getComputedStyle(node).fontSize, top: node.getBoundingClientRect().top })),
          )
        expect(new Set(geometry.map(({ font }) => font)).size).toBe(1)
        expect(Math.max(...geometry.map(({ top }) => top)) - Math.min(...geometry.map(({ top }) => top))).toBeLessThan(
          1,
        )
      }
      await expect(page.locator('.dashboard-drafts')).toContainText(euro.format(stats.drafts.totalCents / 100))
      await page.evaluate(() => document.fonts.ready)
      expect(
        await page.locator('.dashboard-stat__value').evaluateAll((nodes) =>
          nodes.every((node) => {
            const element = node as HTMLElement
            const range = document.createRange()
            range.selectNodeContents(element)
            const card = element.closest('.dashboard-stat')!.getBoundingClientRect()
            const rect = range.getBoundingClientRect()
            return (
              element.scrollWidth <= element.clientWidth &&
              range.getClientRects().length === 1 &&
              rect.left >= card.left &&
              rect.right <= card.right &&
              getComputedStyle(element).whiteSpace === 'nowrap'
            )
          }),
        ),
      ).toBe(true)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      if (width >= 480)
        expect(
          await page.locator('.dashboard-chart-scroll').evaluate((node) => node.scrollWidth <= node.clientWidth),
        ).toBe(true)
      expect(
        await page.locator('.dashboard-chart__value').evaluateAll((nodes) =>
          nodes.every((node) => {
            const range = document.createRange()
            range.selectNodeContents(node)
            return (
              range.getClientRects().length === 1 &&
              (node as HTMLElement).scrollWidth <= (node as HTMLElement).clientWidth
            )
          }),
        ),
      ).toBe(true)
    })
  }

test('Dashboard: vier Kennzahlen nebeneinander, Diagrammhöhe, Zukunftsmonate und nächste Fälligkeit', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 960 })
  await seed(page, dashboardFixture())
  await expect(page.locator('.dashboard-stat__next')).toContainText('20.09.26 · in 4 Tagen')
  await expect(page.locator('.dashboard-average')).toContainText('Ø 1,11')
  await expect(page.locator('.dashboard-chart__month--future')).toHaveCount(3)
  await expect(page.locator('.dashboard-chart__month--empty')).toHaveCount(11)
  const geometry = await page.locator('.dashboard-grid').evaluate((grid) => {
    const rect = (selector: string) => grid.querySelector(selector)!.getBoundingClientRect()
    return {
      list: rect('.dashboard-unpaid').height,
      chart: rect('.dashboard-monthly').height,
      plot: rect('.dashboard-chart__track').height,
      cards: Array.from(grid.querySelectorAll('.dashboard-stat'), (card) => {
        const bounds = card.getBoundingClientRect()
        return { left: bounds.left, top: bounds.top, bottom: bounds.bottom }
      }),
    }
  })
  expect(geometry.list).toBe(geometry.chart)
  expect(geometry.plot).toBeGreaterThanOrEqual(260)
  expect(new Set(geometry.cards.map(({ top }) => top)).size).toBe(1)
  expect(new Set(geometry.cards.map(({ bottom }) => bottom)).size).toBe(1)
  expect(new Set(geometry.cards.map(({ left }) => left)).size).toBe(4)
  await expect(page.locator('.dashboard-chart__value').nth(1)).toHaveText('10,00')
  await expect(page.locator('.dashboard-chart__bar').nth(1)).toHaveAttribute('title', 'Februar: 10,00 €')
  expect(await page.locator('.dashboard-chart-scroll').evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(
    true,
  )
  await page.getByRole('combobox', { name: 'Diagrammjahr', exact: true }).selectOption('2025')
  await expect(page.locator('.dashboard-chart__month--future')).toHaveCount(0)
  await expect(page.locator('.dashboard-average')).toContainText('Ø 4,17')
})

test('AP4: Entwurfszahl und schmale Statusfilter sind zugänglich', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await seed(page, dashboardFixture())
  const invoices = page.locator('.sidebar').getByRole('button', { name: 'Rechnungen', exact: true })
  await expect(invoices).toHaveAccessibleDescription('1 Entwurf')
  await expect(invoices.locator('b')).toHaveAttribute('title', '1 Entwurf')
  await invoices.click()
  const filters = page.getByRole('group', { name: 'Statusfilter' })
  const last = filters.getByRole('button', { name: /^Überfällig / })
  await last.focus()
  await expect(last).toBeInViewport()
  await last.press('Enter')
  await expect(last).toHaveAttribute('aria-pressed', 'true')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('AP4: leerer Entwurf benennt fehlende Lernende in der Liste', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Neue Rechnung', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Neue Rechnung' })
    .getByRole('button', { name: 'Als Entwurf speichern' })
    .click()
  await navigation(page).getByRole('button', { name: 'Rechnungen', exact: true }).click()
  await expect(page.locator('.invoice-data-row').getByText('Noch keine Lernenden gewählt')).toBeVisible()
  await navigation(page).getByRole('button', { name: 'Dashboard', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Keine offenen Forderungen' })).toBeVisible()
  await expect(page.locator('.dashboard-drafts')).toContainText('1 Entwurf')
})
