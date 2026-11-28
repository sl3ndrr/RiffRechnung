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

test('Seitenwechsel überblendet nur den letzten Ausgang und stellt die Liste sofort bereit', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await seed(page, true)
  await expect(navigation(page).getByRole('button', { name: 'Rechnungen', exact: true })).toBeVisible()
  const result = await page.evaluate(async () => {
    const nextPaint = () => new Promise(requestAnimationFrame)
    const nav = (name: string) => document.querySelector<HTMLButtonElement>(`.sidebar button[aria-label="${name}"]`)!
    nav('Rechnungen').click()
    await nextPaint()
    const exiting = document.querySelector<HTMLElement>('[data-page="dashboard"][data-motion="exit"]')!
    const active = document.querySelector<HTMLElement>('[data-page="invoices"]')!
    const delays = [...active.querySelectorAll('[data-entry-index]')].map(
      (row) => getComputedStyle(row.querySelector('.invoice-row-content')!).animationDelay,
    )
    const first = {
      enter: active.getAnimations().length,
      exit: exiting.getAnimations().length,
      inert: exiting.inert,
      hiddenFromAT: exiting.getAttribute('aria-hidden'),
      delays,
    }
    nav('Personen').click()
    await nextPaint()
    const inBetween = Array.from(document.querySelectorAll('.workspace-slot[data-motion="exit"]')).map((slot) =>
      slot.getAttribute('data-page'),
    )
    nav('Rechnungen').click()
    await nextPaint()
    const search = active.querySelector<HTMLInputElement>('input[type=search]')!
    search.focus()
    return {
      first,
      inBetween,
      active: document.querySelector('[aria-current=page]')?.getAttribute('aria-label'),
      focused: document.activeElement === search,
      enteredAgain: active.querySelectorAll('[data-entry-index]').length,
      interruptedEnter: getComputedStyle(active).animationName,
    }
  })
  expect(result.first).toEqual({
    enter: 1,
    exit: 1,
    inert: true,
    hiddenFromAT: 'true',
    delays: ['0s', '0.018s', '0.036s', '0.054s', '0.072s', '0.09s'],
  })
  expect(result.inBetween).toEqual(['invoices'])
  expect(result).toMatchObject({ active: 'Rechnungen', focused: true, enteredAgain: 0, interruptedEnter: 'none' })
  await expect(page.locator('.workspace-slot[data-motion="exit"]')).toHaveCount(0)
})

test('Eine entfernte Position verliert ihre Eingaben sofort und behält kurz ihre Zusammenfassung', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await seed(page)
  await page.getByRole('button', { name: 'Neue Rechnung', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Neue Rechnung', exact: true })
  await dialog.getByRole('group', { name: 'Lernende', exact: true }).getByRole('checkbox').first().press('Space')
  await dialog.getByRole('button', { name: 'Position', exact: true }).click()
  const rows = dialog.locator('[data-item-id]')
  await rows.first().getByLabel('Beschreibung', { exact: true }).fill('Gelöschter Unterricht')
  const result = await rows.first().evaluate(async (row) => {
    const remove = row.querySelector<HTMLButtonElement>('.editor-item__delete')!
    remove.focus()
    remove.click()
    await new Promise(requestAnimationFrame)
    const shell = document.querySelector('.editor-items')!
    const ghost = shell.querySelector<HTMLElement>('.editor-position[data-motion="exit"]')!
    const active = shell.querySelector<HTMLInputElement>('.field--description input')!
    const focused = document.activeElement === active
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(active, 'Nur diese Position')
    active.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: active.value }))
    return {
      count: shell.querySelectorAll('[data-item-id]').length,
      ghost: ghost.textContent,
      ariaHidden: ghost.getAttribute('aria-hidden'),
      ghostControls: ghost.querySelectorAll('button, input, label').length,
      focused,
      effect: ghost.getAnimations().length,
    }
  })
  expect(result).toMatchObject({ count: 1, ariaHidden: 'true', ghostControls: 0, focused: true, effect: 1 })
  expect(result.ghost).toContain('Gelöschter Unterricht')
  await expect(rows.first().getByLabel('Beschreibung', { exact: true })).toHaveValue('Nur diese Position')
  await expect(dialog.locator('.editor-position[data-motion="exit"]')).toHaveCount(0)
  await rows.first().getByRole('button', { name: 'Position 1 löschen' }).press('Enter')
  await expect(dialog.getByRole('button', { name: 'Position', exact: true })).toBeFocused()
})

test('Disclosure schließt für die Tastatur sofort und erhält denselben Eingabeknoten beim Wiederöffnen', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await seed(page)
  await navigation(page).getByRole('button', { name: 'Einstellungen', exact: true }).click()
  const trigger = page.getByRole('button', { name: 'Kontakt & Anschrift' })
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click()
  await page.getByLabel('Telefon', { exact: true }).fill('012345')
  const result = await trigger.evaluate(async (node) => {
    const trigger = node as HTMLButtonElement
    const panel = document.getElementById(trigger.getAttribute('aria-controls')!)!
    const phone = panel.querySelector<HTMLInputElement>('input[type=tel]')!
    phone.focus()
    trigger.click()
    await new Promise(requestAnimationFrame)
    const exit = {
      inert: panel.inert,
      ariaHidden: panel.getAttribute('aria-hidden'),
      focusReturned: document.activeElement === trigger,
      animation: getComputedStyle(panel).animationName,
    }
    trigger.click()
    await new Promise(requestAnimationFrame)
    return { exit, same: phone === panel.querySelector('input[type=tel]'), value: phone.value, inert: panel.inert }
  })
  expect(result).toEqual({
    exit: { inert: true, ariaHidden: 'true', focusReturned: true, animation: 'motion-fade-out' },
    same: true,
    value: '012345',
    inert: false,
  })
  await page.getByLabel('E-Mail', { exact: true }).fill('keine-mail')
  const mail = page.getByLabel('E-Mail', { exact: true })
  await expect(mail).toHaveAttribute('aria-invalid', 'true')
  const hint = await mail.getAttribute('aria-describedby')
  await expect(page.locator(`[id="${hint}"]`)).toBeVisible()
})

test('Das letzte Diagrammjahr gewinnt sofort und Balken behalten ihre endgültige Geometrie', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await seed(page)
  const year = page.getByRole('combobox', { name: 'Diagrammjahr', exact: true })
  const result = await year.evaluate(async (element) => {
    const select = element as HTMLSelectElement
    const cells = [...document.querySelectorAll('.dashboard-chart__month')]
    const change = async (year: string) => {
      select.value = year
      select.dispatchEvent(new Event('change', { bubbles: true }))
      await new Promise(requestAnimationFrame)
    }
    await change('2025')
    const previous = document.querySelector('.dashboard-chart__fill')!.getAnimations()[0]
    await change('2026')
    const fills = [...document.querySelectorAll('.dashboard-chart__fill')]
    const fill = fills[0]
    return {
      caption: document.querySelector('.dashboard-monthly caption')?.textContent,
      stable: cells.every((cell, i) => cell === document.querySelectorAll('.dashboard-chart__month')[i]),
      previous: previous.playState,
      endHeight: getComputedStyle(fill.parentElement!).height,
      duration: fill.getAnimations()[0]?.effect?.getTiming().duration,
      emptyEffects: document.querySelectorAll('.dashboard-chart__month--empty .dashboard-chart__fill').length,
    }
  })
  expect(result).toMatchObject({
    caption: 'Zahlungseingang pro Monat 2026, nur bestätigte Zahlungstage',
    stable: true,
    previous: 'idle',
    duration: 320,
    emptyEffects: 0,
  })
  expect(Number.parseFloat(result.endHeight)).toBeGreaterThan(2)
})

test('Ein echter Kennzahlwechsel zeigt sofort den Endtext und bricht die WAAPI-Überblendung beim Drucken ab', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await seed(page)
  await page.clock.install({ time: new Date('2026-01-31T23:59:30') })
  await page.reload()
  const paid = page.locator('.dashboard-stat--paid .dashboard-stat__value')
  await expect(paid).toHaveText(euro.format(0))
  await page.evaluate(() => {
    const target = document.querySelector('.dashboard-stat--paid .dashboard-stat__value')!
    const observer = new MutationObserver(() => {
      const effect = target.getAnimations().find((animation) => animation.effect instanceof KeyframeEffect)
      if (!effect) return
      effect.pause()
      observer.disconnect()
    })
    observer.observe(target, { childList: true, characterData: true, subtree: true })
  })
  await page.clock.fastForward(60_000)
  await expect(paid).toHaveText(euro.format(10))
  const effect = await paid.evaluate((node) => {
    const running = node.getAnimations()[0]
    const effect = running?.effect as KeyframeEffect
    const duration = effect?.getTiming().duration
    const keyframes = effect?.getKeyframes().map(({ opacity }) => opacity)
    window.dispatchEvent(new Event('beforeprint'))
    const left = node.getAnimations().length
    window.dispatchEvent(new Event('afterprint'))
    return { duration, keyframes, left }
  })
  expect(effect).toEqual({ duration: 220, keyframes: ['0.78', '1'], left: 0 })
})
