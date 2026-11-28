import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { InvoicePrint } from '../src/components/InvoicePrint'
import { documentAt, documentDraft, documentFamily, editable } from './documentFixtures'
import { saveInvoiceDraft } from '../src/lib/invoiceActions'
import { prepareInvoiceCopy } from '../src/lib/commands'
import { createCorrectionDraft, selectInvoice } from '../src/lib/documents'
import { requireSuccess } from '../src/lib/result'
import { assertOriginalsPreserved } from '../src/lib/safety'
import { canonical } from '../src/lib/envelope'
import { serializeBackup } from '../src/lib/storage'
import { validateBackupState } from '../src/lib/validation'
import { invoiceSetupErrors } from '../src/lib/invoiceSetup'
import type { AppState } from '../src/types'

function print(state: AppState): string {
  return renderToStaticMarkup(
    createElement(InvoicePrint, {
      invoice: selectInvoice(state, state.invoices[0]),
      guardians: state.guardians,
      students: state.students,
      settings: state.settings,
    }),
  )
}

/** Independent comparison of all protected values, including nested JSON evidence. */
test('P01: unter, bei und über 250 Euro ohne Anschriften derselbe Abschluss; genau eine Privatzeile', () => {
  for (const price of [249.99, 250, 250.01]) {
    const state = documentFamily()
    state.settings.issuer.street = ''
    state.settings.issuer.postalCode = ''
    state.settings.issuer.city = ''
    state.guardians.forEach((guardian) => {
      guardian.address = { street: '', postalCode: '', city: '' }
    })
    const draft = {
      ...documentDraft(),
      items: documentDraft().items.map((item) => ({ ...item, quantity: 1, unitPrice: price })),
    }
    for (const finalize of [false, true]) {
      const result = saveInvoiceDraft(state, draft, finalize, documentAt)
      validateBackupState(result)
      const output = print(result)
      assert.equal(output.split('Privatrechnung').length - 1, 1)
      assert.match(
        output,
        /<section class="invoice-summary"><p class="invoice-total-row">.*?<\/p><p class="invoice-private-row">Privatrechnung<\/p>/,
      )
      assert.doesNotMatch(output, /Steuernummer|Steuerbefreiung|Kleinbetragsrechnung|Steuerliche Angaben/)
      if (finalize) assert.equal(result.documentVersions[0].amounts.totalCents, Math.round(price * 100))
    }
  }
})

test('P01: beide gemeinsamen Empfängeranschriften, GiroCode-Daten und Namen bleiben erhalten', () => {
  const issued = saveInvoiceDraft(
    documentFamily(),
    { ...documentDraft(), recipients: ['g-a', 'g-b'].map((id) => ({ type: 'guardian' as const, id })) },
    true,
    documentAt,
  )
  const output = print(issued)
  for (const text of ['Empfaenger A', 'Empfaenger B', 'Testweg 2', 'Testweg 3', 'DE02 1203 0000 0000 2020 51'])
    assert.ok(output.includes(text), text)
  const incomplete = structuredClone(issued.settings)
  incomplete.issuer.name = ''
  incomplete.iban = ''
  assert.ok(invoiceSetupErrors(incomplete).some((error) => error.field === 'settings.issuer.name'))
  assert.ok(invoiceSetupErrors(incomplete).some((error) => error.field === 'settings.iban'))
})

test('P01: Kopie und Korrektur führen keine Steuerfelder wieder ein; Originalschutz bleibt streng', () => {
  const source = saveInvoiceDraft(documentFamily(), documentDraft(), true, documentAt)
  const version = source.documentVersions[0]
  // Resolve the retained, non-tax snapshot evidence through the existing administration path.
  source.invoiceAdministration[0].resolutions.push({ at: documentAt, reason: 'Historische Differenz geprüft' })
  const copy = requireSuccess(prepareInvoiceCopy(source, source.invoices[0].id))
  const saved = saveInvoiceDraft(source, copy, false, documentAt)
  const corrected = createCorrectionDraft(saved, source.invoices[0].id, 'Preisberichtigung', documentAt)
  const correction = corrected.invoices.find((invoice) => invoice.correction)!
  const finalized = saveInvoiceDraft(corrected, editable(correction), true, documentAt)
  assertOriginalsPreserved(source, finalized)
  assert.equal(canonical(finalized.documentVersions[0]), canonical(version))
  assert.doesNotMatch(
    serializeBackup(finalized),
    /"(?:invoiceProfile|taxIdentifier|invoiceKind|taxPresentation|taxOutput)"\s*:/,
  )
})
