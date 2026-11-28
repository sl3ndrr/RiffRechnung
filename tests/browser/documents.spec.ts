import { testOrigin } from './testOrigin'
import { invoiceNote, confirmBackupImport } from './navigation'
import { historicalOutputFixture } from '../documentFixtures'
import { test, expect, type Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import type { AppState } from '../../src/types'
import { documentDraft, documentFamily, documentAt } from '../documentFixtures'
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
async function invoices(page: Page) {
  await page
    .getByRole('button', { name: /^Rechnungen(?:\s*\d+)?$/ })
    .first()
    .click()
}
async function pdfText(
  page: Page,
  state: AppState,
  invoiceId: string,
): Promise<{ text: string; pdf: Buffer; payload: string }> {
  const rendering = await page.context().newPage()
  try {
    await rendering.goto('/')
    await rendering.evaluate(
      async ({ state, invoiceId }) => {
        const path = '/tests/browser/documentPrintHarness.tsx'
        const { mountDocument } = await import(path)
        mountDocument(state, invoiceId)
        await document.fonts.ready
      },
      { state, invoiceId },
    )
    await expect.poll(() => rendering.evaluate(() => document.documentElement.dataset.documentReady)).toBe(invoiceId)
    const pdf = await rendering.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true })
    const text = execFileSync('pdftotext', ['-layout', '-', '-'], { input: pdf, encoding: 'utf8' })
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF')
    const payload = await rendering.evaluate(() => document.documentElement.dataset.giroPayload ?? '')
    return { text, pdf, payload }
  } finally {
    await rendering.close()
  }
}

test('AP3 Browser/PDF: Adressloser Entwurf und 250-Euro-Beleg bleiben nach Stammdatenänderung druckgleich', async ({
  page,
}) => {
  const state = documentFamily()
  state.guardians[0].address = { street: '', postalCode: '', city: '' }
  const base = documentDraft()
  const draft = { ...base, items: base.items.map((item) => ({ ...item, quantity: 1, unitPrice: 250 })) }
  const saved = saveInvoiceDraft(state, draft, false, documentAt)
  await seed(page, saved)
  const draftPrint = await pdfText(page, saved, saved.invoices[0].id)
  expect(draftPrint.text).toContain('ENTWURF')
  expect(draftPrint.text).toContain('Empfaenger A')
  expect(draftPrint.text).not.toContain('Adresse fehlt')
  const issued = saveInvoiceDraft(saved, { ...draft, id: saved.invoices[0].id }, true, documentAt)
  const first = await pdfText(page, issued, issued.invoices[0].id)
  const after = structuredClone(issued)
  after.guardians[0].name = 'Anderer Name'
  after.guardians[0].address = { street: 'Neuer Weg 9', postalCode: '99999', city: 'Anderswo' }
  const second = await pdfText(page, after, after.invoices[0].id)
  expect(second.text).toBe(first.text)
  expect(second.text).not.toContain('Neuer Weg 9')
  await seed(page, issued)
  await invoices(page)
  await page.getByRole('button', { name: issued.invoices[0].number!, exact: true }).click()
  await page.getByRole('button', { name: 'Korrigieren', exact: true }).click()
  await page.getByLabel('Korrekturgrund', { exact: true }).fill('Synthetische Preisberichtigung')
  await page.getByRole('button', { name: 'Korrekturentwurf erzeugen', exact: true }).click()
  const correction = page.getByRole('dialog', { name: 'Korrekturentwurf bearbeiten' })
  await correction.getByLabel(/Einzelpreis/).fill('250,01')
  await expect(correction.getByRole('button', { name: 'Finalisieren', exact: true })).toBeEnabled()
  await correction.getByRole('button', { name: 'Finalisieren', exact: true }).click()
  await expect(correction).not.toBeVisible()
})

test('P04 Browser/PDF: finalisieren, Personen löschen, Original drucken, korrigieren, neu zuordnen und reload', async ({
  page,
}, testInfo) => {
  await seed(page, saveInvoiceDraft(documentFamily(), documentDraft(), false, documentAt))
  await invoices(page)
  await page.getByRole('button', { name: 'Entwurf', exact: true }).click()
  await page.getByRole('button', { name: 'Finalisieren', exact: true }).click()
  await expect(page.locator('.invoice-detail h2')).toHaveText('2026-0001-a')
  const originalState = await stateOf(page)
  const original = originalState.invoices[0]
  const first = await pdfText(page, originalState, original.id)
  expect(first.text).toContain('Empfaenger A')
  expect(first.text).toContain('7,58')
  await testInfo.attach('original.pdf', { body: first.pdf, contentType: 'application/pdf' })
  await page.getByRole('button', { name: 'Personen', exact: true }).first().click()
  await page.getByRole('button', { name: 'Testkind A löschen', exact: true }).click()
  await page.getByRole('button', { name: 'Lernende Person löschen', exact: true }).click()
  await page.getByRole('button', { name: 'Empfaenger A löschen', exact: true }).click()
  await page.getByRole('button', { name: 'Kontakt löschen', exact: true }).click()
  await invoices(page)
  await page.getByRole('button', { name: original.number!, exact: true }).click()
  await page.evaluate(() =>
    window.addEventListener(
      'beforeprint',
      () => {
        document.documentElement.dataset.nativePrintStarted = 'yes'
      },
      { once: true },
    ),
  )
  await page.getByRole('button', { name: 'PDF / Drucken', exact: true }).click()
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.nativePrintStarted)).toBe('yes')
  const afterDelete = await pdfText(page, await stateOf(page), original.id)
  expect(afterDelete.text).toBe(first.text)
  await page.getByRole('button', { name: 'Korrigieren', exact: true }).click()
  await page.getByLabel('Korrekturgrund', { exact: true }).fill('Gelöschte Stammdaten ausdrücklich durch B ersetzen')
  await page.getByRole('button', { name: 'Korrekturentwurf erzeugen', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Korrekturentwurf bearbeiten' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Finalisieren', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Als Entwurf speichern', exact: true }).click()
  await page.reload()
  await invoices(page)
  await page.getByRole('button', { name: 'Entwurf', exact: true }).click()
  await page.locator('.invoice-detail').getByRole('button', { name: 'Bearbeiten', exact: true }).click()
  await dialog.getByLabel(/Lernende Person neu zuordnen/).selectOption('s-b')
  await dialog.getByLabel(/Gelöschte empfangende Person/).selectOption('g-b')
  await dialog.getByLabel(/Einzelpreis/).fill('20')
  await dialog.getByLabel('Datum', { exact: true }).fill('2026-09-02')
  await (await invoiceNote(dialog)).fill('Korrigierter Hinweis')
  await expect(dialog.getByRole('button', { name: 'Finalisieren', exact: true })).toBeEnabled()
  await dialog.getByRole('button', { name: 'Finalisieren', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await page.reload()
  const correctedState = await stateOf(page)
  expect(correctedState.documentVersions[0]).toEqual(originalState.documentVersions[0])
  expect(correctedState.documentVersions).toHaveLength(2)
  const corrected = correctedState.invoices[1]
  const correctedPdf = await pdfText(page, correctedState, corrected.id)
  expect(correctedPdf.text).toContain('Empfaenger B')
  expect(correctedPdf.text).toContain('Korrigierter Hinweis')
  expect(correctedPdf.text).toContain('15,00')
  expect(correctedPdf.text).toContain('02.09.')
  expect(correctedPdf.text).not.toContain('Empfaenger A')
  expect((await pdfText(page, correctedState, original.id)).text).toBe(first.text)
  await testInfo.attach('korrektur.pdf', { body: correctedPdf.pdf, contentType: 'application/pdf' })
})

test('P04 Browser: Zahlungen manuell zuordnen, archivieren und vollständiges Backup nach Import neu laden', async ({
  page,
  context,
}) => {
  await seed(page, saveInvoiceDraft(documentFamily(), documentDraft(), true, documentAt))
  await invoices(page)
  await page.getByRole('button', { name: '2026-0001-a', exact: true }).click()
  await page.getByLabel('Tatsächlicher Zahlungstag', { exact: true }).fill('2026-09-10')
  await page.getByRole('button', { name: 'Vollzahlung erfassen', exact: true }).click()
  await expect.poll(async () => (await stateOf(page)).payments.length).toBe(1)
  await page.getByRole('button', { name: 'Korrigieren', exact: true }).click()
  await page.getByLabel('Korrekturgrund', { exact: true }).fill('Textkorrektur nach Zahlung')
  await page.getByRole('button', { name: 'Korrekturentwurf erzeugen', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Korrekturentwurf bearbeiten' })
  await (await invoiceNote(dialog)).fill('Präzisierte Einleitung')
  await dialog.getByLabel('Rechnungsdatum', { exact: true }).fill('2027-01-02')
  await dialog.getByRole('button', { name: 'Finalisieren', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  const replacement = (await stateOf(page)).documentVersions[1]
  await page.locator('.invoice-detail').getByText('Details', { exact: true }).click()
  await page.getByRole('combobox', { name: 'Zahlung zuordnen', exact: true }).selectOption(replacement.id)
  await page
    .getByLabel('Zuordnungsgrund', { exact: true })
    .fill('Erfasste Zahlung auf den korrigierten Beleg übertragen')
  await page.getByRole('button', { name: 'Zuordnung speichern', exact: true }).click()
  await expect.poll(async () => (await stateOf(page)).payments[0].allocations.at(-1)?.versionId).toBe(replacement.id)
  await page.locator('.invoice-detail__footer').getByRole('button', { name: 'Archivieren', exact: true }).click()
  await page.getByLabel('Archivierte anzeigen', { exact: true }).check()
  const before = await stateOf(page)
  expect(before.payments).toHaveLength(1)
  expect(before.payments[0].allocations).toHaveLength(2)
  expect(before.invoiceAdministration[1].archived).toBe(true)
  await page.getByRole('button', { name: 'Einstellungen', exact: true }).click()
  const downloading = page.waitForEvent('download')
  await page
    .getByRole('button', { name: /JSON.*exportieren|Backup exportieren|JSON-Backup/i })
    .first()
    .click()
  const download = await downloading
  const buffer = await readFile((await download.path())!)
  expect(parseBackup(buffer.toString())).toEqual(before)
  // Fresh origin storage in a separate browser context, synthetic backup only.
  const destination = await context.browser()!.newContext({ baseURL: testOrigin })
  try {
    const next = await destination.newPage()
    await next.goto('/')
    await next.getByRole('button', { name: 'Einstellungen', exact: true }).click()
    await next
      .locator('#backup input[type=file]')
      .setInputFiles({ name: 'synthetische-versionen.json', mimeType: 'application/json', buffer })
    await confirmBackupImport(next)
    await expect(next.getByText(/Wiederherstellung lokal gespeichert/)).toBeVisible()
    await next.reload()
    expect(await stateOf(next)).toEqual(before)
  } finally {
    await destination.close()
  }
})

test('AP1 Browser/PDF: gemeinsame Rechnung ohne Aufteilung, Export und Import', async ({ page }, testInfo) => {
  const state = documentFamily()
  state.invoices = [
    {
      ...saveInvoiceDraft(
        state,
        { ...documentDraft(), recipients: ['g-a', 'g-b'].map((id) => ({ type: 'guardian' as const, id })) },
        false,
        documentAt,
      ).invoices[0],
    },
  ]
  await seed(page, state)
  await invoices(page)
  await page.getByRole('button', { name: 'Entwurf', exact: true }).click()
  await page.locator('.invoice-detail').getByRole('button', { name: 'Bearbeiten', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Entwurf bearbeiten' })
  await expect(dialog.getByText('Nach Empfänger:innen aufteilen')).toHaveCount(0)
  await expect(dialog.getByText('Positionen auf Empfänger aufteilen')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Finalisieren', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await page.reload()
  const finalized = await stateOf(page)
  expect(finalized.invoices).toHaveLength(1)
  expect(finalized.documentVersions).toHaveLength(1)
  expect(finalized.invoices[0].snapshot!.recipients.map((person) => person.id)).toEqual(['g-a', 'g-b'])
  expect(finalized.invoices[0].number).not.toBeNull()
  const pdf = await pdfText(page, finalized, finalized.invoices[0].id)
  expect(pdf.text).toContain('Empfaenger A')
  expect(pdf.text).toContain('Empfaenger B')
  await testInfo.attach('gemeinsame-rechnung.pdf', { body: pdf.pdf, contentType: 'application/pdf' })
  await page.getByRole('button', { name: 'Einstellungen', exact: true }).click()
  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: 'JSON exportieren', exact: true }).click()
  const buffer = await readFile((await (await downloading).path())!)
  try {
    expect(parseBackup(buffer.toString())).toEqual(finalized)
  } catch (error) {
    await testInfo.attach('failed-synthetic-backup.json', { body: buffer, contentType: 'application/json' })
    throw new Error(
      `Exportdatei mit ${buffer.length} Byte konnte nicht geprüft werden: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
  const destination = await page.context().browser()!.newContext({ baseURL: testOrigin })
  try {
    const imported = await destination.newPage()
    await imported.goto('/')
    await imported.getByRole('button', { name: 'Einstellungen', exact: true }).click()
    await imported
      .locator('#backup input[type=file]')
      .setInputFiles({ name: 'gemeinsam.json', mimeType: 'application/json', buffer })
    await confirmBackupImport(imported)
    await expect(imported.getByText(/Wiederherstellung lokal gespeichert/)).toBeVisible()
    await imported.reload()
    expect(await stateOf(imported)).toEqual(finalized)
  } finally {
    await destination.close()
  }
})

test('P05 Browser: Editor, Liste, EPC und PDF zeigen denselben Centbetrag', async ({ page }, testInfo) => {
  const state = saveInvoiceDraft(documentFamily(), documentDraft(), false, documentAt)
  await seed(page, state)
  await invoices(page)
  await page.getByRole('button', { name: 'Entwurf', exact: true }).click()
  await expect(page.locator('.position-summary')).toContainText('7,58')
  await page.locator('.invoice-detail').getByRole('button', { name: 'Bearbeiten', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Entwurf bearbeiten' })
  await expect(editor.locator('.modal-total')).toContainText('7,58')
  await editor.getByRole('button', { name: 'Finalisieren', exact: true }).click()
  await expect(editor).not.toBeVisible()
  await page.reload()
  await invoices(page)
  await page.getByRole('button', { name: '2026-0001-a', exact: true }).click()
  await expect(page.locator('.invoice-detail__amount')).toContainText('7,58')
  const saved = await stateOf(page)
  const epc = await page.evaluate(async (state) => {
    const docsPath = '/src/lib/documents.ts'
    const paymentPath = '/src/lib/paymentData.ts',
      moneyPath = '/src/lib/money.ts'
    const { buildEpcPayload } = await import(paymentPath)
    const { invoiceTotal } = await import(moneyPath)
    const { selectInvoice } = await import(docsPath)
    const invoice = selectInvoice(state, state.invoices[0])
    return buildEpcPayload(invoice, state.settings, invoiceTotal(invoice))
  }, saved)
  expect(epc.split('\n')[7]).toBe('EUR7.58')
  const pdf = await pdfText(page, saved, saved.invoices[0].id)
  expect(pdf.text).toContain('7,58')
  await testInfo.attach('dezimal-7-58.pdf', { body: pdf.pdf, contentType: 'application/pdf' })
})

test('P05 Browser/PDF: gesicherter Halbcentbetrag bleibt nach Import und Reload exakt', async ({ page }, testInfo) => {
  const issued = saveInvoiceDraft(documentFamily(), documentDraft(), true, documentAt)
  expect(issued.documentVersions[0].amounts.totalCents).toBe(758)
  await seed(page, issued)
  await page.reload()
  const restored = await stateOf(page)
  expect(restored.documentVersions).toEqual(issued.documentVersions)
  const pdf = await pdfText(page, restored, restored.invoices[0].id)
  expect(pdf.text).toContain('7,58')
  expect(pdf.text).not.toContain('7,57')
  await testInfo.attach('gesichert-7-58.pdf', { body: pdf.pdf, contentType: 'application/pdf' })
})

test('AP5 Browser/PDF: Selbstzahlerin und Minderjähriger mit zwei Empfängern von Anlage bis Import/Reload', async ({
  page,
  context,
}, testInfo) => {
  const state = documentFamily()
  state.guardians = []
  state.students = []
  state.nextStudentCodeIndex = 0
  await seed(page, state)
  await page.getByRole('button', { name: 'Personen', exact: true }).first().click()
  for (const name of ['Alex Beispiel', 'Robin Beispiel']) {
    await page.getByRole('button', { name: 'Erziehungsberechtigte Person', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Erziehungsberechtigte Person anlegen' })
    await dialog.getByLabel('Name *').fill(name)
    await expect(dialog.getByLabel('Vorname *')).toHaveCount(0)
    await expect(dialog.getByText('IBAN / Zahlungsinfo (optional)')).toHaveCount(0)
    await expect(dialog.getByText('Interne Notiz')).toHaveCount(0)
    await dialog.getByText('Kontakt & Anschrift', { exact: true }).click()
    await dialog.getByLabel('E-Mail').fill(name.startsWith('Alex') ? 'alex@example.org' : 'robin@example.org')
    await dialog.getByLabel('Straße & Hausnummer').fill('Beispielweg 3')
    await dialog.getByLabel('PLZ').fill('12345')
    await dialog.getByLabel('Ort').fill('Teststadt')
    await dialog.getByRole('button', { name: 'Speichern' }).click()
    await expect(dialog).not.toBeVisible()
  }
  await page.getByRole('button', { name: 'Lernende Person anlegen', exact: true }).click()
  const adult = page.getByRole('dialog', { name: 'Lernende Person anlegen' })
  await adult.getByLabel('Name *').fill('Eva Selbst')
  await adult.getByText('Zahlt selbst', { exact: true }).click()
  await expect(adult.getByRole('radio', { name: 'Zahlt selbst' })).toBeChecked()
  await adult.getByText('Kontakt & Anschrift', { exact: true }).click()
  await adult.getByLabel('E-Mail').fill('eva@example.org')
  await adult.getByLabel('Straße & Hausnummer').fill('Erwachsenenweg 8')
  await adult.getByLabel('PLZ').fill('12345')
  await adult.getByLabel('Ort').fill('Teststadt')
  await adult.getByRole('button', { name: 'Speichern' }).click()
  await expect(adult).not.toBeVisible()
  await page.getByRole('button', { name: 'Lernende Person anlegen', exact: true }).click()
  const minor = page.getByRole('dialog', { name: 'Lernende Person anlegen' })
  await minor.getByLabel('Name *').fill('Mika Beispiel')
  await minor
    .getByRole('group', { name: 'Erziehungsberechtigte *' })
    .locator('label')
    .filter({ hasText: 'Alex Beispiel' })
    .click()
  await minor
    .getByRole('group', { name: 'Erziehungsberechtigte *' })
    .locator('label')
    .filter({ hasText: 'Robin Beispiel' })
    .click()
  await expect(minor.getByRole('checkbox', { name: /Alex Beispiel/ })).toBeChecked()
  await expect(minor.getByRole('checkbox', { name: /Robin Beispiel/ })).toBeChecked()
  await minor.getByRole('button', { name: 'Speichern' }).click()
  await expect(minor).not.toBeVisible()
  let saved = await stateOf(page)
  expect(saved.students).toHaveLength(2)
  expect(saved.guardians).toHaveLength(2)
  expect(saved.students.find((student) => student.name === 'Eva Selbst')?.guardianIds).toEqual([])

  await invoices(page)
  for (const [learner, expectedRecipients, address] of [
    ['Eva Selbst', ['Eva Selbst'], 'Erwachsenenweg 8'],
    ['Mika Beispiel', ['Alex Beispiel', 'Robin Beispiel'], 'Beispielweg 3'],
  ] as const) {
    await page.getByRole('button', { name: 'Neue Rechnung', exact: true }).click()
    const editor = page.getByRole('dialog', { name: 'Neue Rechnung' })
    await editor.getByRole('group', { name: 'Lernende' }).locator('label').filter({ hasText: learner }).click()
    await expect(
      editor.getByRole('group', { name: 'Lernende' }).getByRole('checkbox', { name: new RegExp(learner) }),
    ).toBeChecked()
    const audience = editor.getByRole('group', { name: 'Rechnungsempfänger' })
    for (const name of expectedRecipients)
      await expect(audience.getByRole('checkbox', { name: new RegExp(name) })).toBeChecked()
    if (learner === 'Eva Selbst') await expect(audience.getByRole('checkbox', { name: /Alex Beispiel/ })).toHaveCount(0)
    await editor.getByRole('button', { name: 'Als Entwurf speichern' }).click()
    await expect(editor).not.toBeVisible()
    await page.locator('.invoice-detail').getByRole('button', { name: 'Bearbeiten' }).click()
    const draftEditor = page.getByRole('dialog', { name: 'Entwurf bearbeiten' })
    await draftEditor.getByRole('button', { name: 'Finalisieren' }).click()
    await expect(draftEditor).not.toBeVisible()
    saved = await stateOf(page)
    const invoice = saved.invoices.at(-1)!
    expect(invoice.snapshot?.recipients?.map((recipient) => recipient.name)).toEqual(expectedRecipients)
    await page.getByLabel('Tatsächlicher Zahlungstag', { exact: true }).fill('2026-09-20')
    const expectedPayments = saved.payments.length + 1
    await page.getByRole('button', { name: 'Vollzahlung erfassen' }).click()
    await expect.poll(async () => (await stateOf(page)).payments.length).toBe(expectedPayments)
    saved = await stateOf(page)
    const pdf = await pdfText(page, saved, invoice.id)
    for (const name of expectedRecipients) expect(pdf.text).toContain(name)
    expect(pdf.text.replace(/\s+/g, ' ')).toContain('Hiermit stelle ich die folgenden Leistungen in Rechnung.')
    expect(pdf.text).toContain(address)
    await writeFile(testInfo.outputPath(`ap5-${learner.replace(' ', '-')}.pdf`), pdf.pdf)
    await testInfo.attach(`ap5-${learner.replace(' ', '-')}.pdf`, { body: pdf.pdf, contentType: 'application/pdf' })
  }
  expect(saved.payments).toHaveLength(2)
  const before = saved
  await page.getByRole('button', { name: 'Einstellungen', exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'JSON exportieren', exact: true }).click()
  const buffer = await readFile((await (await download).path())!)
  expect(parseBackup(buffer.toString())).toEqual(before)
  const destination = await context.browser()!.newContext({ baseURL: testOrigin })
  try {
    const imported = await destination.newPage()
    await imported.goto('/')
    await imported.getByRole('button', { name: 'Einstellungen', exact: true }).click()
    await imported
      .locator('#backup input[type=file]')
      .setInputFiles({ name: 'ap5-synthetisch.json', mimeType: 'application/json', buffer })
    await confirmBackupImport(imported)
    await expect(imported.getByText(/Wiederherstellung lokal gespeichert/)).toBeVisible()
    await imported.reload()
    expect(await stateOf(imported)).toEqual(before)
  } finally {
    await destination.close()
  }
})

test('P07 Browser/PDF: Gesicherte Ausgabe und GiroCode bleiben nach Wiederherstellung und Stammdatenänderung gleich', async ({
  page,
}, testInfo) => {
  const issued = saveInvoiceDraft(
    documentFamily(),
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
  const old = historicalOutputFixture(issued),
    invoiceId = old.invoices[0].id
  const before = await pdfText(page, old, invoiceId)
  await page.goto('/')
  await page.getByRole('button', { name: 'Einstellungen', exact: true }).first().click()
  await page.locator('#backup input[type=file]').setInputFiles({
    name: 'gesicherte-ausgabe.json',
    mimeType: 'application/json',
    buffer: Buffer.from(serializeBackup(old)),
  })
  expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBeNull()
  await confirmBackupImport(page)
  await expect(page.getByText(/Wiederherstellung lokal gespeichert/)).toBeVisible()
  await page.reload()
  const migrated = await stateOf(page)
  expect(migrated).toEqual(old)
  await invoices(page)
  await page.getByRole('button', { name: migrated.invoices[0].number!, exact: true }).click()
  await expect(page.locator('.invoice-detail__amount')).toContainText('9,00')
  await expect(page.locator('.invoice-detail')).toContainText('Empfaenger A')
  await expect(page.locator('.invoice-detail')).toContainText('Empfaenger B')
  await page.evaluate(async () => {
    const path = '/src/lib/storage.ts'
    const { StorageSession } = await import(path)
    await new StorageSession().change((state: AppState) => ({
      ...state,
      guardians: state.guardians.map((person) => ({
        ...person,
        name: 'HEUTIGER EMPFÄNGER',
        address: { street: 'HEUTIGE ANSCHRIFT', postalCode: '', city: '' },
      })),
      students: state.students.map((person) => ({ ...person, name: 'HEUTIGER LEISTUNGSNAME' })),
      settings: { ...state.settings, accountHolder: 'HEUTIGES KONTO', bic: 'MARKDEF1100', bankName: 'HEUTIGE BANK' },
    }))
  })
  await page.reload()
  const changed = await stateOf(page),
    after = await pdfText(page, changed, invoiceId)
  expect(changed.documentVersions).toEqual(migrated.documentVersions)
  expect(changed.invoices).toEqual(migrated.invoices)
  expect(after.text).toBe(before.text)
  expect(after.payload).toBe(before.payload)
  expect(after.payload.split('\n')[4]).toBe('')
  expect(after.payload.split('\n')[7]).toBe('EUR9.00')
  expect(after.text).toContain('Testweg 2')
  expect(after.text).toContain('Testweg 3')
  expect(after.text).toContain('9,00')
  expect(after.text).not.toContain('Zwischensumme') // Legacy item sum differs from the frozen total.
  expect(after.text).not.toMatch(/HEUTIG|Abweichender Roh/)
  await testInfo.attach('p07-gesicherter-beleg.pdf', { body: after.pdf, contentType: 'application/pdf' })
})
