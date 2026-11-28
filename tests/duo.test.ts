import test from 'node:test'
import assert from 'node:assert/strict'
import { changeInvoiceStatus, saveInvoiceDraft } from '../src/lib/invoiceActions'
import { createCorrectionDraft, activeInvoices, archiveInvoice } from '../src/lib/documents'
import { deleteInvoiceDraftState } from '../src/lib/commands'
import { requireSuccess } from '../src/lib/result'
import { invoiceTotalCents } from '../src/lib/money'
import { applyLessonType } from '../src/lib/invoiceDrafts'
import { buildEpcPayload } from '../src/lib/paymentData'
import { StorageSession, STORAGE_KEY, PREVIOUS_STORAGE_KEY } from '../src/lib/storage'
import { documentAt, documentDraft, documentFamily, editable } from './documentFixtures'
import { duoDrafts, duoIssued } from './duoFixtures'
import { memoryStorage, seedState, sharedLock } from './storageHarness'

test('P03: gemeinsame Empfänger sind ein Beleg; Duo-Preis bleibt ohne Gruppenverwaltung', () => {
  const state = documentFamily(),
    draft = documentDraft()
  draft.recipients = ['g-a', 'g-b'].map((id) => ({ type: 'guardian' as const, id }))
  draft.items = [applyLessonType(draft.items[0], 'duo', state.settings)]
  const next = saveInvoiceDraft(state, draft, true, documentAt)
  assert.equal(next.invoices.length, 1)
  assert.equal(next.documentVersions.length, 1)
  assert.equal(activeInvoices(next).length, 1)
  assert.equal(next.invoices[0].items[0].unitPrice, state.settings.duoRate)
  assert.deepEqual(
    next.invoices[0].snapshot?.recipients.map((guardian) => guardian.id),
    ['g-a', 'g-b'],
  )
  assert.equal(next.invoices[0].number, '2026-0001-a')
  assert.equal('duoGroups' in next, false)
})

test('P03: Einzelabschluss und Bearbeitung benötigen keinen gültigen Partner oder Gruppenbetrag', () => {
  let state = duoDrafts()
  state.invoices[1].recipients = [].map((id) => ({ type: 'guardian' as const, id }))
  const partner = structuredClone(state.invoices[1])
  state = saveInvoiceDraft(
    state,
    { ...editable(state.invoices[0]), freeText: 'Unabhängig bearbeitet' },
    true,
    documentAt,
  )
  assert.equal(state.documentVersions.length, 1)
  assert.deepEqual(
    state.invoices.find((invoice) => invoice.id === partner.id),
    partner,
  )
  const deleted = requireSuccess(deleteInvoiceDraftState(state, partner.id))
  assert.equal(deleted.invoices.length, 1)
})

test('P03: Zahlung und Korrektur einer unabhängigen Duo-Rechnung ändern keinen anderen Beleg', () => {
  let state = duoIssued()
  const [a, b] = state.invoices,
    originalB = structuredClone(state.documentVersions[1])
  state = changeInvoiceStatus(state, a.id, 'paid', documentAt, '2026-09-25')
  assert.equal(state.payments.length, 1)
  assert.deepEqual(state.documentVersions[1], originalB)
  state = createCorrectionDraft(state, a.id, 'Preis berichtigt', documentAt)
  state = saveInvoiceDraft(state, editable(state.invoices.at(-1)!), true, documentAt)
  state = archiveInvoice(state, b.id)
  assert.deepEqual(state.documentVersions[1], originalB)
  assert.equal(activeInvoices(state).length, 2)
})

test('P03: Quota, Validierungsfehler und veralteter Tab hinterlassen keinen halben Einzelbeleg', async () => {
  for (const failure of [PREVIOUS_STORAGE_KEY, STORAGE_KEY]) {
    const state = duoDrafts(),
      storage = memoryStorage(),
      lock = sharedLock()
    seedState(state, storage)
    const a = new StorageSession({ storage, lock }),
      b = new StorageSession({ storage, lock }),
      before = storage.getItem(STORAGE_KEY)
    storage.fail = failure
    await assert.rejects(a.change((current) => changeInvoiceStatus(current, current.invoices[0].id, 'sent')))
    assert.equal(storage.getItem(STORAGE_KEY), before)
    assert.deepEqual(a.state, state)
    storage.fail = null
    await a.change((current) => changeInvoiceStatus(current, current.invoices[0].id, 'sent'))
    await assert.rejects(
      b.change((current) => changeInvoiceStatus(current, current.invoices[1].id, 'sent')),
      /anderen Tab/,
    )
    assert.equal(a.state.documentVersions.length, 1)
    assert.deepEqual(a.state.invoices[1], state.invoices[1])
  }
})

test('P03: Selbstzahler nutzt Duo-Preis, GiroCode und denselben Personenbuchstaben ohne Gruppe', () => {
  const state = documentFamily(),
    student = state.students[0]
  student.selfPayer = true
  student.guardianIds = []
  const draft = documentDraft()
  draft.recipients = [{ type: 'student', id: student.id }]
  draft.items = [applyLessonType(draft.items[0], 'duo', state.settings)]
  const next = saveInvoiceDraft(state, draft, true, documentAt)
  assert.equal(next.invoices[0].number, '2026-0001-a')
  assert.deepEqual(
    next.invoices[0].snapshot?.recipients?.map((recipient) => recipient.id),
    [student.id],
  )
  assert.equal(next.invoices[0].items[0].unitPrice, state.settings.duoRate)
  assert.match(
    buildEpcPayload(next.invoices[0], state.settings, invoiceTotalCents(next.invoices[0]) / 100),
    /2026-0001-a/,
  )
  assert.equal('duoGroups' in next, false)
})
