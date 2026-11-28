import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { parseBackup } from '../../src/lib/importState'
import { STORAGE_KEY } from '../../src/lib/storageFormat'
import { navigateToInvoices } from './navigation'

test('gebauter Stand zeigt Beispielrechnungen ohne Konsolenfehler', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text())
  })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/')
  await page.getByRole('button', { name: 'Mit Beispieldaten testen', exact: true }).click()
  await navigateToInvoices(page)
  await expect(page.locator('tbody .invoice-detail-link').first()).toBeVisible()
  expect(errors).toEqual([])
})

const detail = (page: Page) => page.locator('.invoice-detail')
const settings = (page: Page) => page.getByRole('button', { name: 'Einstellungen', exact: true })
const readLocal = (page: Page) => page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)

async function address(form: Locator, street: string) {
  await form.getByText('Kontakt & Anschrift', { exact: true }).click()
  await form.getByLabel('Straße & Hausnummer').fill(street)
  await form.getByLabel('PLZ').fill('12345')
  await form.getByLabel('Ort', { exact: true }).fill('Teststadt')
}

async function newInvoice(page: Page, learners: string[]) {
  await page.getByRole('button', { name: 'Neue Rechnung', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Neue Rechnung', exact: true })
  const people = editor.getByRole('group', { name: 'Lernende', exact: true })
  for (const learner of learners) await people.locator('label').filter({ hasText: learner }).click()
  return editor
}

async function finalize(editor: Locator) {
  await editor.getByRole('button', { name: 'Finalisieren', exact: true }).click()
  await expect(editor).not.toBeVisible()
}

async function printA4(page: Page, testInfo: TestInfo, fileName: string) {
  await page.evaluate(() => delete document.documentElement.dataset.smokePrintRequested)
  await detail(page).getByRole('button', { name: 'PDF / Drucken', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-smoke-print-requested', 'true')
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('.print-root').getByRole('img', { name: /EPC-QR-Code/ })).toBeVisible()
  const path = testInfo.outputPath(fileName)
  await page.pdf({ format: 'A4', path, printBackground: true, preferCSSPageSize: true })
  const info = execFileSync('pdfinfo', [path], { encoding: 'utf8' })
  expect(info).toMatch(/^Pages:\s+1\s*$/m)
  expect(info).toMatch(/^Page size:\s+.*\(A4\)/m)
  const text = execFileSync('pdftotext', [path, '-'], { encoding: 'utf8' }).replace(/\s+/g, ' ')
  expect(text).toContain('Privatrechnung')
  expect(text).toContain('DE02 1203 0000 0000 2020 51')
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
  await page.emulateMedia({ media: 'screen' })
  await expect(page.locator('.print-root .invoice-paper')).toHaveCount(0)
  await testInfo.attach(fileName, { path, contentType: 'application/pdf' })
  return text
}

test('gebauter Stand: Personen bis A4, Folgemonat und Rückspielprobe im leeren Profil', async ({
  page,
  browser,
  baseURL,
  reducedMotion,
}, testInfo) => {
  test.setTimeout(90_000)
  const today = new Date('2026-11-25T09:00:00')
  await page.clock.setFixedTime(today)
  await page.addInitScript(() => {
    // The native dialog is outside the browser page. Generate the real PDF from the app's print root.
    window.print = () => {
      document.documentElement.dataset.smokePrintRequested = 'true'
    }
  })
  await page.goto('/')
  expect(await readLocal(page)).toBeNull()

  await test.step('Leeren Arbeitsbereich einrichten und Personen anlegen', async () => {
    await expect(page.getByRole('heading', { name: 'Willkommen bei RiffRechnung' })).toBeVisible()
    await settings(page).click()
    await page.getByLabel('Name / Geschäftsbezeichnung').fill('Teststudio Gitarre')
    await address(page.locator('#profile'), 'Testweg 10')
    await page.getByLabel('Kontoinhaber', { exact: true }).fill('Teststudio')
    await page.getByLabel('IBAN', { exact: true }).fill('DE02120300000000202051')
    await page.getByLabel(/Standard-Zahlungsziel/).fill('12')
    await page.getByRole('button', { name: 'Jetzt speichern', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Lokal gespeichert', exact: true })).toBeDisabled()

    await page.getByRole('button', { name: 'Personen', exact: true }).click()
    for (const [name, street] of [
      ['Alex Test', 'Duoallee 2'],
      ['Robin Test', 'Duoallee 3'],
    ]) {
      await page.getByRole('button', { name: 'Erziehungsberechtigte Person', exact: true }).click()
      const form = page.getByRole('dialog', { name: 'Erziehungsberechtigte Person anlegen' })
      await form.getByLabel('Name *').fill(name)
      await address(form, street)
      await form.getByRole('button', { name: 'Speichern', exact: true }).click()
      await expect(form).not.toBeVisible()
    }

    for (const name of ['Eva Selbst', 'Mika Test', 'Luca Test']) {
      await page.getByRole('button', { name: 'Lernende Person anlegen', exact: true }).click()
      const form = page.getByRole('dialog', { name: 'Lernende Person anlegen' })
      await form.getByLabel('Name *').fill(name)
      if (name === 'Eva Selbst') {
        await form.getByText('Zahlt selbst', { exact: true }).click()
        await address(form, 'Einzelweg 4')
      } else {
        await form
          .getByRole('group', { name: 'Erziehungsberechtigte *' })
          .locator('label')
          .filter({ hasText: 'Alex Test' })
          .click()
        await form
          .getByRole('group', { name: 'Erziehungsberechtigte *' })
          .locator('label')
          .filter({ hasText: 'Robin Test' })
          .click()
      }
      await form.getByRole('button', { name: 'Speichern', exact: true }).click()
      await expect(form).not.toBeVisible()
    }
  })

  await test.step('Solo und Duo finalisieren und über die Belegaktion als A4 ausgeben', async () => {
    await navigateToInvoices(page)
    const solo = await newInvoice(page, ['Eva Selbst'])
    await solo.getByLabel('Rechnungsdatum', { exact: true }).fill('2026-11-09')
    await solo.getByRole('button', { name: 'Position', exact: true }).click()
    for (const [i, day] of ['2026-10-05', '2026-10-19'].entries()) {
      const row = solo.locator('.editor-item').nth(i)
      await row.getByLabel('Datum', { exact: true }).fill(day)
      await row.getByRole('textbox', { name: 'Einzelpreis €', exact: true }).fill('37,50')
    }
    await finalize(solo)
    await expect(detail(page).getByRole('heading', { level: 2 })).toHaveText('2026-0001-a')
    const soloText = await printA4(page, testInfo, 'solo-a4.pdf')
    for (const expected of ['2026-0001-a', 'Eva Selbst', 'Einzelweg 4', '75,00']) expect(soloText).toContain(expected)

    await detail(page).getByLabel('Tatsächlicher Zahlungstag', { exact: true }).fill('2026-11-20')
    await detail(page).getByRole('button', { name: 'Vollzahlung erfassen', exact: true }).click()
    await expect(detail(page).locator('.invoice-detail__amount')).toContainText('Bezahlt')

    const duo = await newInvoice(page, ['Mika Test', 'Luca Test'])
    const recipients = duo.getByRole('group', { name: 'Rechnungsempfänger' })
    for (const recipient of [/Alex Test/, /Robin Test/])
      await expect(recipients.getByRole('checkbox', { name: recipient })).toBeChecked()
    await duo.getByRole('button', { name: 'Position', exact: true }).click()
    for (const [i, learner] of ['Mika Test', 'Luca Test'].entries()) {
      const row = duo.locator('.editor-item').nth(i)
      await row.getByRole('combobox', { name: 'Lernende Person', exact: true }).selectOption({ label: learner })
      await row.getByRole('combobox', { name: 'Art', exact: true }).selectOption('duo')
      await row.getByLabel('Datum', { exact: true }).fill('2026-11-09')
      await row.getByRole('textbox', { name: 'Einzelpreis €', exact: true }).fill('20,25')
    }
    await finalize(duo)
    await expect(detail(page).getByRole('heading', { level: 2 })).toHaveText('2026-0001-b+c')
    const duoText = await printA4(page, testInfo, 'duo-a4.pdf')
    for (const expected of [
      '2026-0001-b+c',
      'Alex Test',
      'Robin Test',
      'Duoallee 2',
      'Duoallee 3',
      'Mika Test',
      'Luca Test',
      '40,50',
      'Duo',
    ])
      expect(duoText).toContain(expected)
  })

  await test.step('Oktoberunterricht für November fortschreiben, korrigieren und neu laden', async () => {
    const before = parseBackup((await readLocal(page))!)
    await page.getByRole('button', { name: '2026-0001-a', exact: true }).click()
    await detail(page).getByRole('button', { name: 'Für nächsten Zeitraum', exact: true }).click()
    const editor = page.getByRole('dialog', { name: 'Für nächsten Zeitraum' })
    await expect(editor.getByLabel('Zielmonat')).toHaveValue('2026-11')
    await expect(editor.getByLabel('Rechnungsdatum', { exact: true })).toHaveValue('2026-11-25')
    await expect(editor.getByLabel(/Fällig am/)).toHaveValue('2026-12-07')
    const rows = editor.locator('.editor-item')
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toContainText('Montag')
    await expect(rows.first().getByLabel('Datum', { exact: true })).toHaveValue('2026-11-02')
    await expect(rows.last().getByLabel('Datum', { exact: true })).toHaveValue('2026-11-16')
    await rows.last().getByLabel('Datum', { exact: true }).fill('2026-11-23')
    await rows.last().getByRole('textbox', { name: 'Einzelpreis €', exact: true }).fill('38,50')
    await editor.getByRole('button', { name: 'Als Entwurf speichern', exact: true }).click()
    await expect(editor).not.toBeVisible()
    await page.reload()
    await navigateToInvoices(page)
    await page.getByRole('button', { name: 'Entwurf', exact: true }).click()
    await expect(detail(page).locator('.invoice-detail__amount')).toContainText('76,00')
    const saved = parseBackup((await readLocal(page))!)
    const draft = saved.invoices.at(-1)!
    expect(draft.number).toBeNull()
    expect(draft.items.map((item) => item.serviceDate)).toEqual(['2026-11-02', '2026-11-23'])
    expect(saved.documentVersions).toEqual(before.documentVersions)
    expect(saved.payments).toEqual(before.payments)
    expect(saved.counters).toEqual(before.counters)
  })

  await test.step('Backup herunterladen, vor Übernahme prüfen und Nummernfolge nach Restore fortsetzen', async () => {
    const before = parseBackup((await readLocal(page))!)
    await settings(page).click()
    const downloading = page.waitForEvent('download')
    await page.getByRole('button', { name: 'JSON exportieren', exact: true }).click()
    const download = await downloading
    const buffer = await readFile(await download.path())
    expect(parseBackup(buffer.toString('utf8'))).toEqual(before)

    const destination = await browser.newContext({ baseURL, reducedMotion })
    try {
      const restored = await destination.newPage()
      await restored.clock.setFixedTime(today)
      await restored.goto('/')
      expect(await readLocal(restored)).toBeNull()
      await settings(restored).click()
      await restored.locator('#backup input[type=file]').setInputFiles({
        name: download.suggestedFilename(),
        mimeType: 'application/json',
        buffer,
      })
      const preview = restored.getByRole('dialog', { name: 'Backup wiederherstellen', exact: true })
      await expect(preview).toContainText('3 Rechnungen, 5 Personen')
      expect(await readLocal(restored)).toBeNull()
      await preview.getByRole('button', { name: 'Wiederherstellen', exact: true }).click()
      await expect(restored.getByText(/Wiederherstellung lokal gespeichert/)).toBeVisible()
      await restored.reload()
      expect(parseBackup((await readLocal(restored))!)).toEqual(before)
      await expect(restored.getByRole('article', { name: 'Offen', exact: true })).toContainText('40,50')
      await expect(restored.getByRole('article', { name: /Zahlungseingang November 2026/ })).toContainText('75,00')

      await navigateToInvoices(restored)
      await restored.getByRole('button', { name: 'Entwurf', exact: true }).click()
      await detail(restored).getByRole('button', { name: 'Bearbeiten', exact: true }).click()
      await finalize(restored.getByRole('dialog', { name: 'Entwurf bearbeiten' }))
      await expect(detail(restored).getByRole('heading', { level: 2 })).toHaveText('2026-0002-a')
      expect(parseBackup((await readLocal(restored))!).documentVersions.slice(0, 2)).toEqual(before.documentVersions)
    } finally {
      await destination.close()
    }
  })
})
