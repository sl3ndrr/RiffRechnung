import { invoiceNote } from './navigation'
import { test, expect, type Locator, type Page } from '@playwright/test'
import { documentAt, documentDraft, documentFamily } from '../documentFixtures'
import { saveInvoiceDraft } from '../../src/lib/invoiceActions'
import { serializeBackup, STORAGE_KEY } from '../../src/lib/storage'
import type { AppState } from '../../src/types'
import { readFileSync } from 'node:fs'
import { dashboardFixture, dashboardNow } from '../dashboardFixtures'

const { version } = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }

for (const width of [320, 390, 1280]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`3.AP3 Accessibility: Dashboard bei ${width}px in ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      await page.clock.setFixedTime(dashboardNow)
      const state = dashboardFixture()
      state.settings.theme = theme
      await seed(page, state)
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Guten Morgen, Anna')
      const navigation = page.locator('.sidebar nav')
      await expect(navigation.getByRole('button')).toHaveCount(4)
      await expect(navigation.getByRole('button', { name: 'Dashboard', exact: true })).toHaveAttribute(
        'aria-current',
        'page',
      )
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      if (width <= 820) {
        const fit = await navigation.getByRole('button').evaluateAll((buttons) =>
          buttons.every((button) => {
            const rect = button.getBoundingClientRect(),
              label = button.querySelector('span')!.getBoundingClientRect()
            return (
              rect.width >= 44 &&
              rect.height >= 44 &&
              label.left >= rect.left &&
              label.right <= rect.right &&
              rect.right <= window.innerWidth
            )
          }),
        )
        expect(fit).toBe(true)
      }
      const colors = await page
        .locator(
          '.dashboard-page h1, .dashboard-page h2, .dashboard-stat__value, .dashboard-stat p, .dashboard-open-row span, .dashboard-open-row strong, .dashboard-open-row small, .dashboard-chart__value, .dashboard-chip, .dashboard-average, .dashboard-chart-year, .dashboard-chart-note, .dashboard-drafts',
        )
        .evaluateAll((elements) =>
          elements.map((element) => {
            let ancestor: Element | null = element
            let background = 'rgba(0, 0, 0, 0)'
            while (ancestor && (background === 'rgba(0, 0, 0, 0)' || background === 'transparent')) {
              background = getComputedStyle(ancestor).backgroundColor
              ancestor = ancestor.parentElement
            }
            return [getComputedStyle(element).color, background]
          }),
        )
      for (const [foreground, background] of colors)
        expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5)
      const row = page.locator('.dashboard-open-row').first()
      await tabTo(page, row)
      const focus = await row.evaluate((element) => {
        const style = getComputedStyle(element)
        return {
          width: Number.parseFloat(style.outlineWidth),
          style: style.outlineStyle,
          color: style.outlineColor,
          background: getComputedStyle(element.closest('.surface')!).backgroundColor,
        }
      })
      expect(focus.width).toBeGreaterThanOrEqual(3)
      expect(focus.style).not.toBe('none')
      expect(contrast(focus.color, focus.background)).toBeGreaterThanOrEqual(3)
      await row.scrollIntoViewIfNeeded()
      await testInfo.attach(`dashboard-${width}-${theme}.png`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
      const year = page.getByRole('combobox', { name: 'Diagrammjahr', exact: true })
      await tabTo(page, year)
      await year.selectOption('2025')
      const table = page.getByRole('table', { name: /Zahlungseingang pro Monat 2025/ })
      await expect(table.locator('tbody tr')).toHaveCount(12)
      await expect(table.getByRole('row', { name: /Dezember/ })).toContainText('50,00')
      const chart = page.getByRole('group', { name: /Monatsdiagramm/ })
      await tabTo(page, chart)
      await page.keyboard.press('ArrowRight')
      if (width < 480) await expect.poll(() => chart.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
      else expect(await chart.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    })
  }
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
  const navigation = page.locator('.sidebar')
  await navigation.getByRole('button', { name: /^Rechnungen(?:\s*\d+)?$/ }).click()
}

async function tabTo(page: Page, target: Locator, maximumTabs = 80) {
  for (
    let index = 0;
    index < maximumTabs && !(await target.evaluate((element) => element === document.activeElement));
    index++
  ) {
    await page.keyboard.press('Tab')
  }
  await expect(target).toBeFocused()
}

async function finishAnimations(page: Page) {
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) {
      try {
        animation.finish()
      } catch {
        /* Endlose Statusanimationen bleiben für den Screenshot unbeachtet. */
      }
    }
  })
}

test('AP8 Accessibility: lange Desktop-Details bleiben im Fenster und Footeraktionen per Tastatur erreichbar', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  const draft = documentDraft()
  const state = saveInvoiceDraft(
    documentFamily(),
    {
      ...draft,
      items: Array.from({ length: 12 }, (_, index) => ({
        ...draft.items[0],
        id: `long-detail-${index}`,
        description: `Unterrichtsposition ${index + 1} mit ausführlicher Beschreibung`,
      })),
    },
    false,
    documentAt,
  )
  await seed(page, state)
  await invoices(page)
  await page.getByRole('button', { name: 'Entwurf', exact: true }).first().click()
  await finishAnimations(page)
  const detail = page.locator('.invoice-detail')
  await detail.scrollIntoViewIfNeeded()
  const bounds = await detail.boundingBox()
  expect(bounds!.y).toBeGreaterThanOrEqual(0)
  // Native scroll offsets round to CSS pixels; an outer border can be fractional.
  expect(Math.floor(bounds!.y + bounds!.height)).toBeLessThanOrEqual(720)
  expect(await detail.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
  const remove = detail.getByRole('button', { name: 'Löschen', exact: true })
  await tabTo(page, remove)
  await expect(remove).toBeInViewport({ ratio: 1 })
  await testInfo.attach('lange-desktop-details.png', { body: await page.screenshot(), contentType: 'image/png' })
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('alertdialog', { name: 'Entwurf löschen?', exact: true })
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(remove).toBeFocused()
})

function contrast(foreground: string, background: string) {
  const rgb = (value: string) => {
    const normalized = value.trim()
    const channels = normalized.startsWith('#')
      ? [normalized.slice(1, 3), normalized.slice(3, 5), normalized.slice(5, 7)].map((channel) =>
          Number.parseInt(channel, 16),
        )
      : normalized
          .match(/\d+(?:\.\d+)?/g)!
          .slice(0, 3)
          .map(Number)
    return channels.map((channel) => {
      const normalized = channel / 255
      return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4
    })
  }
  const luminance = (value: string) => {
    const [red, green, blue] = rgb(value)
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue
  }
  const [a, b] = [luminance(foreground), luminance(background)].sort((left, right) => right - left)
  return (a + 0.05) / (b + 0.05)
}

for (const width of [390, 900, 1280]) {
  test(`P10 Browser: Rechnungsdetails, Status und Rückkehr funktionieren mit Tab, Enter und Escape bei ${width} Pixeln`, async ({
    page,
  }) => {
    const state = saveInvoiceDraft(documentFamily(), documentDraft(), true, documentAt)
    await page.setViewportSize({ width, height: 900 })
    await seed(page, state)
    await invoices(page)
    const opener = page.getByRole('button', { name: '2026-0001-a', exact: true })
    await tabTo(page, opener)
    await page.keyboard.press('Enter')
    await expect(page.locator('.invoice-detail')).toBeVisible()
    await expect(page.locator('.invoice-detail__header .icon-button')).toBeFocused()
    const openStatus = page.getByRole('button', { name: 'Versendet / offen', exact: true })
    await tabTo(page, openStatus)
    await page.keyboard.press('Enter')
    await expect(openStatus).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Escape')
    await expect(page.locator('.invoice-detail')).toHaveCount(0)
    await expect(opener).toBeFocused()
  })
}

test('P10 Browser: verschachtelte Dialoge halten Fokus, Modalität und Scrollsperre', async ({ page }) => {
  const state = saveInvoiceDraft(documentFamily(), documentDraft(), false, documentAt)
  await seed(page, state)
  await invoices(page)
  await page.getByRole('button', { name: 'Entwurf', exact: true }).press('Enter')
  const editButton = page.getByRole('button', { name: 'Bearbeiten', exact: true })
  await editButton.click()
  const editor = page.getByRole('dialog', { name: 'Entwurf bearbeiten' })
  await (await invoiceNote(editor)).fill('Noch nicht gespeichert')
  await page.keyboard.press('Escape')
  const confirmation = page.getByRole('alertdialog', { name: 'Ungespeicherte Rechnungsänderungen verwerfen?' })
  await expect(confirmation).toBeVisible()
  await expect(confirmation.getByRole('button', { name: 'Weiter bearbeiten' })).toBeFocused()
  await expect(confirmation).toHaveAccessibleName('Ungespeicherte Rechnungsänderungen verwerfen?')
  await expect(confirmation).toHaveAccessibleDescription(
    'Die Eingaben wurden noch nicht gespeichert oder finalisiert. „Weiter bearbeiten“ erhält alle Formularwerte. „Verwerfen“ ändert keinen gespeicherten Beleg.',
  )
  const accessibilityTree = await confirmation.ariaSnapshot()
  expect(accessibilityTree).toContain('alertdialog "Ungespeicherte Rechnungsänderungen verwerfen?"')
  expect(accessibilityTree).toContain('button "Weiter bearbeiten"')
  expect(accessibilityTree).toContain('button "Verwerfen"')
  await expect(editor).toHaveAttribute('inert', '')
  await expect(page.locator('#root')).toHaveAttribute('inert', '')
  await expect(page.locator('body')).toHaveClass(/modal-open/)
  await page.keyboard.press('Shift+Tab')
  await expect(confirmation.getByRole('button', { name: 'Dialog schließen' })).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(confirmation.getByRole('button', { name: 'Verwerfen' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(confirmation.getByRole('button', { name: 'Dialog schließen' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(confirmation).toHaveCount(0)
  await expect(editor).toBeVisible()
  await expect(editor).not.toHaveAttribute('inert', '')
  const introduction = await invoiceNote(editor)
  await expect(introduction).toBeFocused()
  await expect(introduction).toHaveValue('Noch nicht gespeichert')
  await expect(page.locator('#root')).toHaveAttribute('inert', '')
  await expect(page.locator('body')).toHaveClass(/modal-open/)
  await page.keyboard.press('Escape')
  await expect(confirmation.getByRole('button', { name: 'Weiter bearbeiten' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(confirmation.getByRole('button', { name: 'Verwerfen', exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(editor).toHaveCount(0)
  await expect(editButton).toBeFocused()
  await expect(page.locator('#root')).not.toHaveAttribute('inert', '')
  await expect(page.locator('body')).not.toHaveClass(/modal-open/)
  await page.reload()
  await invoices(page)
  await page.getByRole('button', { name: 'Entwurf', exact: true }).press('Enter')
  await page.getByRole('button', { name: 'Bearbeiten', exact: true }).click()
  await expect(editor.getByLabel('Freitext / Hinweis', { exact: true })).not.toHaveValue('Noch nicht gespeichert')
})

test('P10 Browser: interne Navigation schützt alle Editorwerte und Verwerfen speichert nichts', async ({ page }) => {
  const state = saveInvoiceDraft(documentFamily(), documentDraft(), false, documentAt)
  await seed(page, state)
  const storedBefore = await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)
  await invoices(page)
  await page.getByRole('button', { name: 'Entwurf', exact: true }).press('Enter')
  await page.getByRole('button', { name: 'Bearbeiten', exact: true }).click()
  const editor = page.getByRole('dialog', { name: 'Entwurf bearbeiten' })
  await (await invoiceNote(editor)).fill('Ungespeicherter Freitext')
  const overview = page.locator('.sidebar nav button').filter({ hasText: 'Personen' })
  await overview.evaluate((element) => (element as HTMLButtonElement).click())
  const confirmation = page.getByRole('alertdialog', { name: 'Ungespeicherte Rechnungsänderungen verwerfen?' })
  await confirmation.getByRole('button', { name: 'Weiter bearbeiten' }).click()
  await expect(editor.getByLabel('Freitext / Hinweis', { exact: true })).toHaveValue('Ungespeicherter Freitext')
  await overview.evaluate((element) => (element as HTMLButtonElement).click())
  await confirmation.getByRole('button', { name: 'Verwerfen' }).click()
  await expect(page.getByRole('heading', { name: 'Personen', exact: true })).toBeVisible()
  expect(await page.evaluate((key) => localStorage.getItem(key), STORAGE_KEY)).toBe(storedBefore)
  await page.reload()
  await invoices(page)
  await page.getByRole('button', { name: 'Entwurf', exact: true }).press('Enter')
  await page.getByRole('button', { name: 'Bearbeiten', exact: true }).click()
  await expect(editor.getByLabel('Freitext / Hinweis', { exact: true })).not.toHaveValue('Ungespeicherter Freitext')
})

test('AP3 Browser: ein Importdialog hält den Fokus, Escape gibt ihn zurück', async ({ page }) => {
  const state = saveInvoiceDraft(documentFamily(), documentDraft(), false, documentAt)
  await seed(page, state)
  await page.getByRole('button', { name: 'Einstellungen', exact: true }).click()
  const trigger = page.locator('#backup input[type=file]')
  await trigger.focus()
  await trigger.setInputFiles({
    name: 'synthetische-sicherung.json',
    mimeType: 'application/json',
    buffer: Buffer.from(serializeBackup(state)),
  })
  const review = page.getByRole('dialog', { name: 'Backup wiederherstellen' })
  await expect(review).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(review.getByRole('heading')).toBeFocused()
  await expect(page.locator('#root')).toHaveAttribute('inert', '')
  await expect(page.locator('body')).toHaveClass(/modal-open/)
  await page.keyboard.press('Shift+Tab')
  await expect(review.getByRole('button', { name: 'Wiederherstellen', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(review.getByRole('button', { name: 'Dialog schließen' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(review).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await expect(page.locator('#root')).not.toHaveAttribute('inert', '')
  await expect(page.locator('body')).not.toHaveClass(/modal-open/)
})

test('Kompakte Hauptnavigation bleibt ohne doppelte Tabstopps erreichbar', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 810 })
  await page.goto('/')
  const navigation = page.getByRole('navigation', { name: 'Hauptnavigation', exact: true })
  await expect(navigation).toHaveCount(1)
  const link = navigation.getByRole('button', { name: 'Rechnungen', exact: true })
  await tabTo(page, link)
  await expect(link).toBeFocused()
  await link.press('Enter')
  await expect(link).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { name: 'Rechnungen', exact: true })).toBeVisible()
  const trigger = page.getByRole('button', { name: 'Neue Rechnung', exact: true })
  await trigger.press('Enter')
  await expect(page.locator('#root')).toHaveAttribute('inert', '')
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await expect(page.locator('#root')).not.toHaveAttribute('inert', '')
})

test('P10 Browser: relevante Textkontraste erreichen in beiden Themes AA', async ({ page }, testInfo) => {
  const state = saveInvoiceDraft(documentFamily(), documentDraft(), false, documentAt)
  await seed(page, state)
  for (const theme of ['light', 'dark'] as const) {
    const group = page.locator('.topbar').getByRole('radiogroup', { name: 'Farbschema' })
    await group.getByRole('radio', { name: theme === 'dark' ? 'Dunkel' : 'Hell', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    const pairs = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement)
      return [
        [style.getPropertyValue('--on-error'), style.getPropertyValue('--error')],
        [style.getPropertyValue('--on-surface-variant'), style.getPropertyValue('--surface-container-low')],
        [style.getPropertyValue('--on-surface-variant'), style.getPropertyValue('--surface')],
        [style.getPropertyValue('--on-primary'), style.getPropertyValue('--primary')],
        [style.getPropertyValue('--on-surface-variant'), style.getPropertyValue('--surface-container')],
      ]
    })
    for (const [foreground, background] of pairs) expect(contrast(foreground, background)).toBeGreaterThanOrEqual(4.5)
    const controlColors = await group.locator('label').evaluateAll((labels) =>
      labels.map((label) => {
        const style = getComputedStyle(label)
        const root = getComputedStyle(document.documentElement)
        return [
          style.color,
          root.getPropertyValue(
            label.classList.contains('is-selected') ? '--primary-container' : '--surface-container-high',
          ),
        ]
      }),
    )
    for (const [foreground, background] of controlColors)
      expect(contrast(foreground, background)).toBeGreaterThanOrEqual(3)
    await finishAnimations(page)
    await page.screenshot({ path: testInfo.outputPath(`kontrast-${theme}-kleine-texte.png`), fullPage: false })
    await invoices(page)
    await page.getByRole('button', { name: 'Entwurf', exact: true }).click()
    await page.getByRole('button', { name: 'Bearbeiten', exact: true }).click()
    const editor = page.getByRole('dialog', { name: 'Entwurf bearbeiten' })
    await (await invoiceNote(editor)).fill(`Kontrastprüfung ${theme}`)
    await page.keyboard.press('Escape')
    const confirmation = page.getByRole('alertdialog', { name: 'Ungespeicherte Rechnungsänderungen verwerfen?' })
    const danger = confirmation.getByRole('button', { name: 'Verwerfen', exact: true })
    const actualPair = await danger.evaluate((element) => {
      const style = getComputedStyle(element)
      return [style.color, style.backgroundColor]
    })
    expect(contrast(actualPair[0], actualPair[1])).toBeGreaterThanOrEqual(4.5)
    await finishAnimations(page)
    await page.screenshot({ path: testInfo.outputPath(`kontrast-${theme}-fehlerdialog.png`), fullPage: false })
    await danger.click()
    await page.getByRole('button', { name: 'Rechnungen', exact: true }).first().click()
  }
})

test('P10 Browser: Datei-, Chip- und Theme-Eingaben markieren das sichtbare Bedienelement', async ({
  page,
}, testInfo) => {
  const outline = async (locator: Locator) =>
    locator.evaluate(
      (element) =>
        getComputedStyle(element).outlineStyle !== 'none' &&
        Number.parseFloat(getComputedStyle(element).outlineWidth) >= 3,
    )
  const state = saveInvoiceDraft(documentFamily(), documentDraft(), false, documentAt)
  await seed(page, state)
  const topbarInput = page.locator('.theme-switch').getByRole('radio', { checked: true })
  await tabTo(page, topbarInput)
  expect(await outline(topbarInput.locator('xpath=..'))).toBe(true)
  await page.keyboard.press('Tab')
  expect(await page.locator('.theme-switch').evaluate((element) => element.contains(document.activeElement))).toBe(
    false,
  )
  await page.getByRole('button', { name: 'Einstellungen', exact: true }).click()
  const themeInput = page.locator('.theme-picker').getByRole('radio', { checked: true })
  await tabTo(page, themeInput)
  const themeControl = themeInput.locator('xpath=..')
  await themeControl.scrollIntoViewIfNeeded()
  expect(await outline(themeControl)).toBe(true)
  await finishAnimations(page)
  await page.screenshot({ path: testInfo.outputPath('fokus-theme.png'), fullPage: false })
  const fileInput = page.locator('#backup input[type=file]')
  await tabTo(page, fileInput)
  const fileControl = fileInput.locator('xpath=..')
  await fileControl.scrollIntoViewIfNeeded()
  expect(await outline(fileControl)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('fokus-datei.png'), fullPage: false })
  await invoices(page)
  await page.getByRole('button', { name: 'Entwurf', exact: true }).click()
  await page.getByRole('button', { name: 'Bearbeiten', exact: true }).click()
  const chipInput = page.locator('.choice-chip input').first()
  await tabTo(page, chipInput)
  expect(await outline(chipInput.locator('xpath=..'))).toBe(true)
  await finishAnimations(page)
  await page.screenshot({ path: testInfo.outputPath('fokus-chip.png'), fullPage: false })
})

test('Bildschirmflächen, Feldgrenzen und Disclosure-Fokus erfüllen die Kontrastgrenzen in beiden Themes', async ({
  page,
}) => {
  await seed(page, dashboardFixture())
  for (const theme of ['light', 'dark'] as const) {
    await page
      .locator('.theme-switch')
      .getByRole('radio', { name: theme === 'light' ? 'Hell' : 'Dunkel' })
      .click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    const primaryNav = page.getByRole('navigation', { name: 'Hauptnavigation' })
    await primaryNav.getByRole('button', { name: 'Rechnungen', exact: true }).click()
    await page.getByRole('button', { name: '2026-0001-a', exact: true }).click()
    await finishAnimations(page)
    for (const selector of [
      '.invoice-list-table thead th',
      '.invoice-detail h2',
      '.invoice-detail__amount .status-chip',
    ]) {
      const pair = await page
        .locator(selector)
        .first()
        .evaluate((element) => {
          const color = getComputedStyle(element).color
          let surface: Element | null = element
          while (surface && getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)') {
            surface = surface.parentElement
          }
          return [color, getComputedStyle(surface!).backgroundColor]
        })
      expect(contrast(pair[0], pair[1])).toBeGreaterThanOrEqual(4.5)
    }
    await primaryNav.getByRole('button', { name: 'Einstellungen', exact: true }).click()
    const disclosure = page.getByRole('button', { name: 'Kontakt & Anschrift', exact: true })
    await tabTo(page, disclosure)
    const focus = await disclosure.evaluate((node) => ({
      color: getComputedStyle(node).outlineColor,
      width: getComputedStyle(node).outlineWidth,
      background: getComputedStyle(node.parentElement!).backgroundColor,
    }))
    expect(focus.width).toBe('3px')
    expect(contrast(focus.color, focus.background)).toBeGreaterThanOrEqual(3)
    if ((await disclosure.getAttribute('aria-expanded')) !== 'true') await disclosure.press('Enter')
    const field = page.getByRole('textbox', { name: 'E-Mail', exact: true })
    const borders = await field.evaluate((node) => [
      getComputedStyle(node).borderColor,
      getComputedStyle(node.closest('.optional-fields')!).backgroundColor,
    ])
    expect(contrast(borders[0], borders[1])).toBeGreaterThanOrEqual(3)
    await disclosure.press('Enter')
    await expect(field).toHaveCount(0)
    await expect(page.getByRole('complementary', { name: /^Details zu/ })).toHaveCount(0)
  }
})

for (const width of [390, 1280]) {
  test(`P02/3.AP3 Browser: Dashboard startet, Navigation, Suche und Statusfilter bleiben bei ${width} Pixeln`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await seed(page, saveInvoiceDraft(documentFamily(), documentDraft(), true, documentAt))
    await expect(page.locator('.dashboard-page')).toBeVisible()
    await invoices(page)
    await expect(page.getByRole('heading', { name: 'Rechnungen', exact: true })).toBeVisible()
    const navigation = page.locator('.sidebar nav')
    await expect(navigation.getByRole('button')).toHaveCount(4)
    await expect(navigation.getByRole('button', { name: 'Rechnungen', exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await navigation.getByRole('button', { name: 'Personen', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Personen', exact: true })).toBeVisible()
    await navigation.getByRole('button', { name: 'Einstellungen', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Einstellungen', exact: true })).toBeVisible()
    await navigation.getByRole('button', { name: 'Rechnungen', exact: true }).click()
    const search = page.getByRole('searchbox', { name: 'Rechnungen durchsuchen' })
    const rows = page.locator('.invoice-list-table .invoice-data-row')
    await search.fill('fehlt-in-allen-rechnungen')
    await expect(rows).toHaveCount(0)
    await search.fill('2026-0001-a')
    await expect(rows).toHaveCount(1)
    await page
      .getByRole('group', { name: 'Statusfilter' })
      .getByRole('button', { name: /^Bezahlt / })
      .click()
    await expect(rows).toHaveCount(0)
    await page
      .getByRole('group', { name: 'Statusfilter' })
      .getByRole('button', { name: /^Alle / })
      .click()
    await page.getByRole('button', { name: '2026-0001-a', exact: true }).click()
    await expect(page.getByRole('button', { name: 'PDF / Drucken', exact: true })).toBeVisible()
    await expect(page.getByLabel('Tatsächlicher Zahlungstag', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /CSV|Text kopieren|Übersicht|Auswertung|Über mich/ })).toHaveCount(0)
    await expect(page.locator('a[href^="mailto:"]')).toHaveCount(0)
  })
}

test('P02 Browser: kompakte Einrichtung, ein isolierter Demo-Einstieg und Info-Link', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.dashboard-page')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Einrichtung', exact: true })).toBeVisible()
  const demo = page.getByRole('button', { name: 'Mit Beispieldaten testen', exact: true })
  await expect(demo).toHaveCount(1)
  await expect(page.getByRole('link', { name: /Info öffnen/ })).toHaveAttribute(
    'href',
    'https://github.com/sl3ndrr/RiffRechnung/blob/main/docs/about.md',
  )
  await expect(page.getByRole('link', { name: /Info öffnen/ })).toHaveText(`Info · Version ${version}`)
  await expect(page.getByRole('link', { name: /Info öffnen/ })).toHaveAttribute(
    'aria-label',
    `Info öffnen (neuer Tab), aktuelle Version ${version}`,
  )
  await demo.click()
  await expect(page.getByRole('button', { name: 'Demo verlassen', exact: true })).toBeVisible()
  await expect(demo).toHaveCount(0)
  await page.getByRole('button', { name: 'Demo verlassen', exact: true }).click()
  await expect(demo).toHaveCount(1)
  await expect(page.getByRole('region', { name: 'Einrichtung', exact: true })).toBeVisible()
})
