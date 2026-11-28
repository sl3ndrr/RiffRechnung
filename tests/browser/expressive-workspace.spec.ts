import { test, expect, type Page } from '@playwright/test'
import { serializeBackup, STORAGE_KEY } from '../../src/lib/storage'
import { createDemoState } from '../../src/lib/defaults'
import { dashboardFixture, dashboardNow } from '../dashboardFixtures'
import { invoiceTotalCents, sumCents } from '../../src/lib/money'
import { euro } from '../../src/lib/utils'
import { selectedInvoices } from '../../src/lib/documents'

const nav = (page: Page) => page.locator('.sidebar')
async function seed(page: Page, raw: string) {
  await page.clock.setFixedTime(dashboardNow)
  await page.goto('/')
  await page.evaluate(async (backup) => {
    const path = '/src/lib/storage.ts'
    const { StorageSession } = await import(path)
    await new StorageSession().restore(backup)
  }, raw)
  await page.reload()
}

test('Reset: issued stock, cancel focus/trap, Escape, JSON backup, explicit confirmation and reload', async ({
  page,
}) => {
  await seed(page, serializeBackup(dashboardFixture()))
  const before = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)
  await nav(page).getByRole('button', { name: 'Einstellungen', exact: true }).click()
  const trigger = page.getByRole('button', { name: 'Daten zurücksetzen', exact: true })
  await expect(trigger).toBeEnabled()
  await trigger.click()
  const dialog = page.getByRole('alertdialog', { name: 'Alle lokalen Daten endgültig löschen?', exact: true })
  const cancel = dialog.getByRole('button', { name: 'Abbrechen', exact: true })
  await expect(cancel).toBeFocused()
  const final = dialog.getByRole('button', { name: 'Endgültig zurücksetzen', exact: true })
  await expect(final).toBeDisabled()
  for (let index = 0; index < 8; index++) {
    await page.keyboard.press('Tab')
    expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
  expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBe(before)
  await trigger.click()
  await dialog.getByRole('checkbox').check()
  const download = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Erst Backup erstellen', exact: true }).click()
  expect((await download).suggestedFilename()).toMatch(/^riffrechnung-backup-\d{4}-\d{2}-\d{2}-\d{4}\.json$/)
  await expect(dialog).toBeVisible()
  await expect(cancel).toBeFocused()
  await expect(final).toBeDisabled()
  await dialog.getByRole('checkbox').check()
  await final.click()
  await expect(dialog).toHaveCount(0)
  await expect(page.locator('.dashboard-empty')).toBeVisible()
  await expect(page.locator('.dashboard-header h1')).toBeFocused()
  await expect(page.getByText('Der lokale Arbeitsbereich wurde zurückgesetzt.', { exact: true })).toBeVisible()
  expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBeNull()
  await page.reload()
  await expect(page.locator('.dashboard-empty')).toBeVisible()
})

test('Reset kann während des Ausblendens erneut geöffnet werden und fordert eine neue Bestätigung', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await seed(page, serializeBackup(dashboardFixture()))
  await nav(page).getByRole('button', { name: 'Einstellungen', exact: true }).click()
  const trigger = page.getByRole('button', { name: 'Daten zurücksetzen', exact: true })
  await trigger.click()
  const dialog = page.getByRole('alertdialog', { name: 'Alle lokalen Daten endgültig löschen?', exact: true })
  await dialog.getByRole('checkbox').check()
  const state = await page.locator('.danger-zone button').evaluate(async (trigger) => {
    const layer = document.querySelector<HTMLElement>('.modal-layer')!
    const cancel = layer.querySelector<HTMLButtonElement>('[data-dialog-initial-focus]')!
    cancel.click()
    await new Promise(requestAnimationFrame)
    const exit = layer.dataset.motion
    ;(trigger as HTMLButtonElement).click()
    await new Promise(requestAnimationFrame)
    const checkbox = layer.querySelector<HTMLInputElement>('input[type=checkbox]')!
    return {
      exit,
      reopened: layer.dataset.motion,
      fresh: !checkbox.checked,
      focused: document.activeElement === cancel,
    }
  })
  expect(state).toEqual({ exit: 'exit', reopened: 'enter', fresh: true, focused: true })
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(trigger).toBeFocused()
})

for (const width of [1440, 390])
  for (const theme of ['light', 'dark'] as const) {
    test(`Monthly list and native dropdowns: ${width}px ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 960 })
      const state = createDemoState(dashboardNow)
      state.settings.theme = theme
      await seed(page, serializeBackup(state))
      await nav(page).getByRole('button', { name: 'Rechnungen', exact: true }).click()
      const rows = page.locator('.invoice-data-row')
      const headers = page.locator('.invoice-month-heading button')
      await expect(rows).toHaveCount(selectedInvoices(state).length)
      await expect(headers.first()).toHaveAttribute('aria-expanded', 'true')
      const firstMonth = selectedInvoices(state).filter((invoice) => invoice.invoiceDate.slice(0, 7) === '2026-09')
      await expect(headers.first()).toContainText(euro.format(sumCents(firstMonth.map(invoiceTotalCents)) / 100))
      await headers.first().press('Enter')
      await expect(headers.first()).toHaveAttribute('aria-expanded', 'false')
      const year = page.getByRole('combobox', { name: 'Jahr', exact: true })
      await year.selectOption('2025')
      await year.selectOption('all')
      await expect(headers.first()).toHaveAttribute('aria-expanded', 'false')
      await page.getByRole('button', { name: 'Alle Monate öffnen', exact: true }).click()
      await expect(rows).toHaveCount(selectedInvoices(state).length)
      const scroll = page.getByRole('region', { name: 'Rechnungsliste nach Monaten', exact: true })
      await scroll.evaluate((node) => {
        node.scrollTop = 60
      })
      expect(
        await headers.first().evaluate((node) => {
          const header = node.closest('th')!
          const tableHeader = node.closest('table')!.querySelector('thead th')!
          return Math.abs(header.getBoundingClientRect().top - tableHeader.getBoundingClientRect().bottom) < 3
        }),
      ).toBe(true)
      await page.getByRole('searchbox', { name: 'Rechnungen durchsuchen' }).fill('Nguyen')
      const chips = page.getByRole('group', { name: 'Statusfilter', exact: true })
      const all = chips.getByRole('button', { name: /^Alle / })
      const count = Number((await all.textContent())!.match(/\d+$/)![0])
      await expect(rows).toHaveCount(count)
      await chips.getByRole('button', { name: /^Entwurf / }).click()
      const draftCount = Number(
        (await chips.getByRole('button', { name: /^Entwurf / }).textContent())!.match(/\d+$/)![0],
      )
      await expect(rows).toHaveCount(draftCount)
      await expect(chips.getByRole('button', { name: /^Entwurf / })).toHaveAttribute('aria-pressed', 'true')
      await year.selectOption('2025')
      await expect(rows).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Nichts gefunden', exact: true })).toBeVisible()
      await page.getByRole('button', { name: 'Filter zurücksetzen', exact: true }).click()
      for (const [name, select] of [['year', year]] as const) {
        await select.focus()
        expect(await select.evaluate((node) => getComputedStyle(node).transform)).toBe('none')
        expect(await select.evaluate((node) => getComputedStyle(node).colorScheme)).toBe(theme)
        await select.press('Space')
        await page.screenshot({ path: testInfo.outputPath(`dropdown-${name}-${width}-${theme}.png`) })
        await page.keyboard.press('Escape')
        await select.press('ArrowDown')
        await select.press('Escape')
        await select.selectOption('all')
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      await page.screenshot({ path: testInfo.outputPath(`monthly-${width}-${theme}.png`), fullPage: true })
      await page.getByRole('button', { name: 'Neue Rechnung', exact: true }).click()
      const editor = page.getByRole('dialog', { name: 'Neue Rechnung', exact: true })
      await editor.getByRole('group', { name: 'Lernende', exact: true }).locator('label').first().click()
      for (const select of await editor.getByRole('combobox').all()) {
        await select.focus()
        expect(await select.evaluate((node) => getComputedStyle(node).transform)).toBe('none')
        expect(await select.evaluate((node) => getComputedStyle(node).colorScheme)).toBe(theme)
      }
    })
  }

test('Rechnungsfilter, Listenposition und Rückgabefokus bleiben beim Bearbeiten und Ansichtswechsel erhalten', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await seed(page, serializeBackup(createDemoState(dashboardNow)))
  const navigation = nav(page)
  await navigation.getByRole('button', { name: 'Rechnungen', exact: true }).click()
  const search = page.getByRole('searchbox', { name: 'Rechnungen durchsuchen', exact: true })
  await search.fill('Gitarrenunterricht')
  const year = page.getByRole('combobox', { name: 'Jahr', exact: true })
  await year.selectOption('2026')
  const filters = page.getByRole('group', { name: 'Statusfilter' })
  const draftStatus = filters.getByRole('button', { name: /^Entwurf / })
  await draftStatus.click()
  const openDraft = page.getByRole('button', { name: 'Entwurf', exact: true }).first()
  await openDraft.press('Enter')
  const detail = page.getByRole('complementary', { name: 'Details zu Entwurf', exact: true })
  const edit = detail.getByRole('button', { name: 'Bearbeiten', exact: true })
  await edit.press('Enter')
  const editor = page.getByRole('dialog', { name: 'Entwurf bearbeiten', exact: true })
  await editor.getByRole('button', { name: 'Als Entwurf speichern', exact: true }).click()
  await expect(editor).toHaveCount(0)
  await expect(search).toHaveValue('Gitarrenunterricht')
  await expect(draftStatus).toHaveAttribute('aria-pressed', 'true')
  await detail.getByRole('button', { name: 'Detailansicht schließen', exact: true }).press('Enter')
  await expect(openDraft).toBeFocused()

  await filters.getByRole('button', { name: /^Alle / }).click()
  const list = page.getByRole('region', { name: 'Rechnungsliste nach Monaten' })
  await list.evaluate((node) => {
    node.scrollTop = 300
  })
  await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBe(300)
  await navigation.getByRole('button', { name: 'Personen', exact: true }).click()
  await navigation.getByRole('button', { name: 'Rechnungen', exact: true }).click()
  await expect(search).toHaveValue('Gitarrenunterricht')
  await expect(year).toHaveValue('2026')
  await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBe(300)
})
