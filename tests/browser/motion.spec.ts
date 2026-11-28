import { test, expect, type Locator, type Page } from '@playwright/test'
import { serializeBackup } from '../../src/lib/storage'
import { undoFixture } from '../undoFixtures'
import { navigateToInvoices } from './navigation'

test.use({ reducedMotion: 'no-preference', colorScheme: 'light' })

type MotionWindow = Window & {
  motionEvents: string[]
  dialogMotion?: Array<{ name: string; duration: string }>
  toastReflows?: Array<{ id: string; duration: number | undefined; frames: string[] }>
}

async function seed(page: Page, reduced = false) {
  const state = undoFixture()
  state.settings.reducedMotion = reduced
  state.settings.theme = 'light'
  await page.goto('/')
  await page.evaluate(async (raw) => {
    const path = '/src/lib/storage.ts'
    const { StorageSession } = await import(path)
    await new StorageSession().restore(raw)
  }, serializeBackup(state))
  await page.reload()
  await page.evaluate(() => {
    const motion = window as unknown as MotionWindow
    motion.motionEvents = []
    document.addEventListener('animationstart', (event) => motion.motionEvents.push(event.animationName))
  })
}

async function durations(element: Locator, pseudo: string | null = null) {
  return element.evaluate((node, pseudo) => {
    const style = getComputedStyle(node, pseudo)
    const ms = (values: string) =>
      values.split(',').map((value) => parseFloat(value) * (value.trim().endsWith('ms') ? 1 : 1000))
    return {
      animations: ms(style.animationDuration),
      transitions: ms(style.transitionDuration),
      delays: ms(style.animationDelay),
    }
  }, pseudo)
}

async function expectReleased(page: Page) {
  await expect(page.locator('.modal-layer')).toHaveCount(0)
  await expect(page.locator('#root')).not.toHaveAttribute('inert')
  await expect(page.locator('body')).not.toHaveClass(/modal-open/)
}

test('3.AP6: Dialog und Bestätigung animieren, behalten Fokusfalle und geben Fokus zurück', async ({ page }) => {
  await seed(page)
  await navigateToInvoices(page)
  const trigger = page.getByRole('button', { name: 'Neue Rechnung', exact: true })
  await trigger.focus()
  await page.evaluate(() => {
    const motion = window as unknown as MotionWindow
    motion.dialogMotion = []
    let observed: string | undefined
    const observer = new MutationObserver(() => {
      const layer = document.querySelector<HTMLElement>('.modal-layer')
      if (!layer || layer.dataset.motion === observed) return
      observed = layer.dataset.motion
      const style = getComputedStyle(layer)
      motion.dialogMotion!.push({ name: style.animationName, duration: style.animationDuration })
      if (observed === 'exit') observer.disconnect()
    })
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-motion'],
    })
  })
  await trigger.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Neue Rechnung', exact: true })
  await expect(dialog).toHaveCount(1)
  expect((await durations(dialog)).animations[0]).toBe(220)
  await expect(dialog.getByRole('heading', { name: 'Neue Rechnung', exact: true })).toBeFocused()
  await dialog.getByRole('button', { name: 'Finalisieren', exact: true }).focus()
  await page.keyboard.press('Tab')
  await expect(dialog.getByRole('button', { name: 'Dialog schließen', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expectReleased(page)
  await expect(trigger).toBeFocused()
  expect(await page.evaluate(() => (window as unknown as MotionWindow).dialogMotion)).toEqual([
    { name: 'motion-fade-in', duration: '0.22s' },
    { name: 'motion-fade-out', duration: '0.22s' },
  ])

  await page.locator('.sidebar').getByRole('button', { name: 'Einstellungen', exact: true }).click()
  const issuer = page.getByLabel('Name / Geschäftsbezeichnung', { exact: true })
  await issuer.fill('Noch nicht gespeichert')
  const navigation = page.locator('.sidebar').getByRole('button', { name: 'Personen', exact: true })
  await navigation.focus()
  await navigation.press('Enter')
  const confirm = page.getByRole('alertdialog', { name: 'Ungespeicherte Einstellungen verwerfen?' })
  await expect(confirm).toHaveCount(1)
  await expect(confirm.getByRole('button', { name: 'Weiter bearbeiten', exact: true })).toBeFocused()
  await confirm.getByRole('button', { name: 'Weiter bearbeiten', exact: true }).click()
  await expectReleased(page)
  await expect(navigation).toBeFocused()
  await expect(issuer).toHaveValue('Noch nicht gespeichert')
})

test('3.AP6: Meldungen blockieren keine Dialogaktionen; Schließen bleibt bedienbar', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await seed(page)
  await page.locator('.sidebar').getByRole('button', { name: 'Einstellungen', exact: true }).click()
  for (let index = 0; index < 3; index++)
    await page.getByRole('button', { name: 'JSON exportieren', exact: true }).click()
  await navigateToInvoices(page)
  await page.getByRole('button', { name: 'Neue Rechnung', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Neue Rechnung', exact: true })
  await dialog
    .getByRole('group', { name: 'Lernende', exact: true })
    .locator('label')
    .filter({ hasText: 'Kind s1' })
    .click()
  await expect(page.locator('.toast')).toHaveCount(3)
  const save = dialog.getByRole('button', { name: 'Als Entwurf speichern', exact: true })
  await expect
    .poll(() =>
      save.evaluate((button) => {
        const rect = button.getBoundingClientRect()
        return (
          document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest('button') === button
        )
      }),
    )
    .toBe(true)
  // A toast's close button remains part of the modal's focus trap and hit area.
  await page.getByRole('button', { name: 'Meldung schließen', exact: true }).first().click()
  await expect(page.locator('.toast')).toHaveCount(2)
  await save.click()
  await expectReleased(page)
  await expect(page.locator('.toast').filter({ hasText: 'Entwurf gespeichert.' })).toBeVisible()
})

test('3.AP6: ausgefallenes animationend entfernt Dialog und Toast über den Timeout', async ({ page }) => {
  await seed(page)
  await navigateToInvoices(page)
  await page.getByRole('button', { name: 'Neue Rechnung', exact: true }).click()
  // Cancel each exit at animationstart: no animationend can reach the hook.
  await page.evaluate(() =>
    document.addEventListener('animationstart', (event) => {
      if (!event.animationName.endsWith('-out') || !(event.target instanceof HTMLElement)) return
      for (const animation of event.target.getAnimations()) animation.cancel()
    }),
  )
  await page.keyboard.press('Escape')
  await expectReleased(page)
  await page.getByRole('button', { name: 'Neue Rechnung', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expectReleased(page)

  await page.locator('.sidebar').getByRole('button', { name: 'Einstellungen', exact: true }).click()
  await page.getByRole('button', { name: 'JSON exportieren', exact: true }).click()
  await expect(page.locator('.toast')).toBeVisible()
  expect((await durations(page.locator('.toast'))).animations[0]).toBe(220)
  await page.getByRole('button', { name: 'Meldung schließen', exact: true }).click()
  await expect(page.locator('.toast')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as MotionWindow).motionEvents)).toContain('motion-rise-out')
})

test('Navigation kennzeichnet die aktive Seite und behält sichtbaren Tastaturfokus', async ({ page }) => {
  await seed(page)
  const navigation = page.getByRole('navigation', { name: 'Hauptnavigation' })
  const invoices = navigation.getByRole('button', { name: 'Rechnungen', exact: true })
  await invoices.focus()
  await expect(invoices).toBeFocused()
  await invoices.press('Enter')
  await expect(navigation.locator('[aria-current="page"]')).toHaveAccessibleName('Rechnungen')
  await expect(page.getByRole('heading', { name: 'Rechnungen', exact: true })).toBeVisible()
})

test('Toast-Reflow animiert nur die überlebenden Slots und hält ihre Meldungen fest', async ({ page }) => {
  await seed(page)
  await page.getByRole('navigation').getByRole('button', { name: 'Einstellungen', exact: true }).click()
  const exportBackup = page.getByRole('button', { name: 'JSON exportieren', exact: true })
  for (let i = 0; i < 3; i++) await exportBackup.click()
  const slots = page.locator('.toast-slot')
  await expect(slots).toHaveCount(3)
  const ids = await slots.evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset.toastId))
  await page.evaluate(() => {
    const motion = window as unknown as MotionWindow
    motion.toastReflows = []
    const animate = Element.prototype.animate
    Element.prototype.animate = function (...args: Parameters<Element['animate']>) {
      const animation = animate.apply(this, args)
      if (this instanceof HTMLElement && this.dataset.toastId && animation.effect instanceof KeyframeEffect) {
        const duration = animation.effect.getTiming().duration
        motion.toastReflows!.push({
          id: this.dataset.toastId,
          duration: typeof duration === 'number' ? duration : undefined,
          frames: animation.effect.getKeyframes().map(({ transform }) => String(transform)),
        })
      }
      return animation
    }
  })
  await slots
    .last()
    .getByRole('button', { name: 'Meldung schließen' })
    .evaluate((button) => (button as HTMLButtonElement).click())
  await expect(slots).toHaveCount(2)
  expect(await slots.evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset.toastId))).toEqual(
    ids.slice(0, 2),
  )
  const reflows = () => page.evaluate(() => (window as unknown as MotionWindow).toastReflows!)
  await expect.poll(async () => (await reflows()).map(({ id }) => id)).toEqual(ids.slice(0, 2))
  for (const { duration, frames } of await reflows()) {
    expect(duration).toBe(140)
    expect(frames[0]).toMatch(/^translateY\(-?[\d.]+px\)$/)
    expect(frames[1]).toMatch(/^translateY\(0(px)?\)$/)
  }
  await expect.poll(() => slots.first().evaluate((slot) => slot.getAnimations().length)).toBe(0)
})

test('Fremde Exit-Ereignisse schließen das Modal nicht und dynamisches Reduce gibt es sofort frei', async ({
  page,
}) => {
  for (const source of ['system', 'saved']) {
    await seed(page)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await navigateToInvoices(page)
    const trigger = page.getByRole('button', { name: 'Neue Rechnung', exact: true })
    await trigger.click()
    const layer = page.locator('.modal-layer')
    const retained = await layer.evaluate(async (node) => {
      node.querySelector<HTMLButtonElement>('button[aria-label="Dialog schließen"]')!.click()
      await new Promise(requestAnimationFrame)
      const event = { bubbles: true, animationName: 'motion-fade-out' }
      node.querySelector('.modal')!.dispatchEvent(new AnimationEvent('animationend', event))
      node.dispatchEvent(new AnimationEvent('animationend', { ...event, pseudoElement: '::before' }))
      node.dispatchEvent(new AnimationEvent('animationend', { ...event, animationName: 'motion-panel-out' }))
      await Promise.resolve()
      return node.isConnected && (node as HTMLElement).dataset.motion === 'exit'
    })
    expect(retained).toBe(true)
    if (source === 'system') await page.emulateMedia({ reducedMotion: 'reduce' })
    else await page.evaluate(() => document.documentElement.classList.add('reduce-motion'))
    await expectReleased(page)
    await expect(trigger).toBeFocused()
  }
})

test('Kompaktes Fenster verwendet dieselbe tastaturbedienbare Hauptnavigation', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 810 })
  await seed(page)
  const navigation = page.getByRole('navigation', { name: 'Hauptnavigation' })
  await expect(navigation.getByRole('button')).toHaveCount(4)
  const invoices = navigation.getByRole('button', { name: 'Rechnungen', exact: true })
  await invoices.press('Enter')
  await expect(invoices).toBeFocused()
  await expect(invoices).toHaveAttribute('aria-current', 'page')
  await expect(page.getByRole('heading', { name: 'Rechnungen', exact: true })).toBeVisible()
})

test('3.AP6: Undo-Fortschritt und Pause bleiben während aktiver Toast-Animation erhalten', async ({ page }) => {
  await seed(page)
  await navigateToInvoices(page)
  await page.locator('.invoice-list-table').getByRole('button', { name: 'Entwurf', exact: true }).click()
  await page.locator('.invoice-detail__footer').getByRole('button', { name: 'Löschen', exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Entwurf löschen', exact: true }).click()
  await expectReleased(page)
  const toast = page.locator('.toast').filter({ hasText: 'Entwurf gelöscht. Rückgängig möglich.' })
  const progress = toast.locator('.toast__progress')
  await expect(progress).toBeVisible()
  await expect(progress).toHaveCSS('animation-duration', '10s')
  await toast.hover()
  await expect(progress).toHaveCSS('animation-play-state', 'paused')
  await page.mouse.move(0, 0)
  await expect(progress).toHaveCSS('animation-play-state', 'running')
  await toast.getByRole('button', { name: 'Löschen von Entwurf rückgängig machen', exact: true }).click()
  await expect(toast).toHaveCount(0)
  await expect(page.locator('.invoice-list-table').getByRole('button', { name: 'Entwurf', exact: true })).toBeVisible()
})

for (const preference of ['setting', 'media'] as const) {
  test(`3.AP6: ${preference} reduziert die CSS-Rückmeldung und Dialogbewegung auf 0 ms`, async ({ page }) => {
    if (preference === 'media') await page.emulateMedia({ reducedMotion: 'reduce' })
    await seed(page, preference === 'setting')
    if (preference === 'setting') await expect(page.locator('html')).toHaveClass(/reduce-motion/)
    await page.locator('.topbar').getByRole('radio', { name: 'Dunkel', exact: true }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(page.locator('.save-indicator')).not.toHaveClass(/is-saving/)
    await navigateToInvoices(page)
    await page.getByRole('button', { name: 'Neue Rechnung', exact: true }).click()
    for (const selector of [
      '.modal-layer',
      '.modal',
      '.theme-switch__thumb',
      '.sidebar nav button',
      '#main-content',
      '.button',
    ]) {
      const values = await durations(page.locator(selector).first())
      for (const ms of [...values.animations, ...values.transitions, ...values.delays]) expect(ms).toBe(0)
    }
    await page.keyboard.press('Escape')
    await expectReleased(page)
    await page.locator('.sidebar').getByRole('button', { name: 'Einstellungen', exact: true }).click()
    const thumb = await durations(page.locator('.switch-row > i').first(), '::after')
    for (const ms of thumb.transitions) expect(ms).toBe(0)
    await page.getByRole('button', { name: 'JSON exportieren', exact: true }).click()
    const toast = await durations(page.locator('.toast'))
    for (const ms of toast.animations) expect(ms).toBe(0)
    await page.getByRole('button', { name: 'Meldung schließen', exact: true }).click()
    await expect(page.locator('.toast')).toHaveCount(0)
  })
}

test('3.AP6: Druck und print-root bleiben ohne Motion und ohne transparenten Startzustand', async ({ page }) => {
  await seed(page)
  await navigateToInvoices(page)
  await page.locator('.invoice-list-table').getByRole('button', { name: 'Entwurf', exact: true }).click()
  await page.evaluate(() => {
    window.print = () => {}
  })
  await page.getByRole('button', { name: 'PDF / Drucken', exact: true }).click()
  await expect(page.locator('.invoice-paper')).toHaveCount(1)
  await page.evaluate(() => {
    // Exercise the print override even when ordinary UI classes are present.
    const sample = document.createElement('div')
    sample.className = 'motion-fade print-motion-sample'
    sample.style.setProperty('--stagger-index', '5')
    const style = document.createElement('style')
    style.textContent = `.print-motion-sample, .print-motion-sample::after {
      content: ''; transform: scale(.5); translate: 8px; rotate: 4deg; scale: .8; opacity: 0; clip-path: inset(10%);
    }`
    document.head.append(style)
    document.querySelector('.print-root')!.append(sample)
  })
  for (const selector of ['.invoice-paper', '.invoice-paper h1', '.print-motion-sample']) {
    const values = await durations(page.locator(selector).first())
    expect(values.animations).toEqual([0])
    expect(values.transitions).toEqual([0])
    await expect(page.locator(selector).first()).toHaveCSS('opacity', '1')
  }
  const transforms = await page.locator('.print-motion-sample').evaluate((node) =>
    [null, '::before', '::after'].map((pseudo) => {
      const { transform, translate, rotate, scale } = getComputedStyle(node, pseudo)
      return [transform, translate, rotate, scale]
    }),
  )
  expect(transforms).toEqual(Array.from({ length: 3 }, () => Array(4).fill('none')))
  await expect(page.locator('.print-motion-sample')).toHaveCSS('clip-path', 'none')
  await page.emulateMedia({ media: 'print' })
  const styles = await page.locator('body *').evaluateAll((nodes) =>
    nodes.flatMap((node) =>
      [null, '::before', '::after'].map((pseudo) => {
        const style = getComputedStyle(node, pseudo)
        return [style.animationName, style.animationDuration, style.transitionDuration]
      }),
    ),
  )
  for (const [name, animation, transition] of styles) {
    expect(name).toBe('none')
    expect(animation).toBe('0s')
    expect(transition).toBe('0s')
  }
  await expect(page.locator('.print-motion-sample')).toHaveCSS('opacity', '1')
})

test('Theme: schnelle Klicks während ausstehender Speicherung enden konsistent', async ({ page }) => {
  await seed(page)
  await expect(page.getByRole('radiogroup', { name: 'Farbschema', exact: true })).toBeVisible()
  await page.evaluate(() => {
    document.querySelector<HTMLInputElement>('.theme-switch input[value="dark"]')!.click()
    document.querySelector<HTMLInputElement>('.theme-switch input[value="system"]')!.click()
  })
  await expect(page.locator('.theme-switch')).toHaveAttribute('data-mode', 'system')
  const stored = () =>
    page.evaluate(async () => {
      const path = '/src/lib/storage.ts'
      const { StorageSession } = await import(path)
      return new StorageSession().state.settings.theme
    })
  await expect.poll(stored).toBe('system')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.locator('.topbar').getByRole('radio', { name: 'Dunkel', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.locator('.topbar').getByRole('radio', { name: 'Hell', exact: true }).click()
  await expect.poll(stored).toBe('light')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect(page.locator('.topbar').getByRole('radio', { name: 'Hell', exact: true })).toBeChecked()
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
})

test('Theme: fehlgeschlagener Commit setzt DOM und Auswahl ohne Fade zurück', async ({ page }) => {
  await seed(page)
  await page.evaluate(async () => {
    const path = '/src/lib/storage.ts'
    const { StorageSession } = await import(path)
    StorageSession.prototype.change = async () => {
      await new Promise((resolve) => setTimeout(resolve, 80))
      throw new Error('Theme-Test: Speichern fehlgeschlagen')
    }
  })
  await page.locator('.topbar').getByRole('radio', { name: 'Dunkel', exact: true }).click()
  await expect(page.locator('.toast')).toContainText('Theme-Test: Speichern fehlgeschlagen')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect(page.locator('.topbar').getByRole('radio', { name: 'Hell', exact: true })).toBeChecked()
  const state = await page.evaluate(async () => {
    const path = '/src/lib/storage.ts'
    const { StorageSession } = await import(path)
    return new StorageSession().state.settings.theme
  })
  expect(state).toBe('light')
})
