import test from 'node:test'
import assert from 'node:assert/strict'
import { documentAt, documentDraft, documentFamily, editable } from './documentFixtures'
import { inspectImport } from '../src/lib/importState'
import { saveGuardianState, saveStudentState } from '../src/lib/commands'
import { saveInvoiceDraft } from '../src/lib/invoiceActions'
import { requireSuccess } from '../src/lib/result'
import { assertOriginalsPreserved } from '../src/lib/safety'
import { validateBackupState } from '../src/lib/validation'
import { StorageSession, serializeBackup } from '../src/lib/storage'
import { memoryStorage, sharedLock } from './storageHarness'
import { canonical } from '../src/lib/envelope'
import type { AppState, RecipientRef } from '../src/types'

const both: RecipientRef[] = [
  { type: 'guardian', id: 'g-a' },
  { type: 'guardian', id: 'g-b' },
]
function issued() {
  return saveInvoiceDraft(documentFamily(), { ...documentDraft(), recipients: both }, true, documentAt)
}
test('P05: beide Anschriften frieren ein, optionale Anschriften und Selbstzahler funktionieren; finale Originale bleiben geschützt', () => {
  let state = issued()
  const original = structuredClone(state)
  assert.deepEqual(
    state.invoices[0].snapshot!.recipients.map((entry) => entry.street),
    ['Testweg 2', 'Testweg 3'],
  )
  state = requireSuccess(
    saveGuardianState(state, {
      ...state.guardians[0],
      name: 'Später geändert',
      address: { street: '', postalCode: '', city: '' },
    }),
  )
  assert.deepEqual(state.documentVersions, original.documentVersions)
  assert.deepEqual(state.invoices, original.invoices)
  assertOriginalsPreserved(original, state)
  for (const mutate of [
    (s: AppState) => {
      s.invoices[0].recipients.pop()
    },
    (s: AppState) => {
      s.invoices[0].snapshot!.recipients[0].street = 'Anders'
    },
    (s: AppState) => {
      s.documentVersions[0].outputSnapshot.recipients[0].name = 'Anders'
    },
    (s: AppState) => {
      s.documentVersions[0].content.freeText = 'Anders'
    },
  ]) {
    const changed = structuredClone(state)
    mutate(changed)
    assert.throws(() => assertOriginalsPreserved(state, changed))
  }
  const missing = documentFamily()
  missing.guardians.forEach((guardian) => {
    guardian.address = { street: '', postalCode: '', city: '' }
  })
  assert.equal(
    saveInvoiceDraft(missing, { ...documentDraft(), recipients: both }, true, documentAt).documentVersions.length,
    1,
  )
  let adult = documentFamily()
  adult = requireSuccess(saveStudentState(adult, { ...adult.students[0], selfPayer: true, guardianIds: [] }))
  adult = saveInvoiceDraft(
    adult,
    { ...documentDraft(), recipients: [{ type: 'student', id: 's-a' }] },
    false,
    documentAt,
  )
  adult = saveInvoiceDraft(adult, editable(adult.invoices[0]), true, documentAt)
  assert.deepEqual(
    adult.invoices[0].snapshot!.recipients.map((entry) => entry.type),
    ['student'],
  )
})

test('P05: typisierte Empfänger dürfen keine fremden Lernendendaten erhalten', () => {
  const state = documentFamily(),
    before = canonical(state)
  state.students[1].guardianIds = ['g-b']
  const draft = { ...documentDraft(), recipients: both, studentIds: ['s-a', 's-b'], items: documentDraft().items }
  for (const finalize of [false, true])
    assert.throws(() => saveInvoiceDraft(state, draft, finalize, documentAt), /jedem ausgewählten Lernenden/)
  assert.notEqual(canonical(state), before)
  const retained = canonical(state)
  assert.throws(() => saveInvoiceDraft(state, draft, true, documentAt))
  assert.equal(canonical(state), retained)
})

test('P05: aktuelle Formate und normale Writes akzeptieren keine entfernten Felder oder Rechnungsprojektionen', () => {
  const state = issued()
  for (const mutate of [
    (s: AppState) => Reflect.set(s.guardians[0], 'iban', 'P05-PAYER-SECRET'),
    (s: AppState) => Reflect.set(s.guardians[0], 'paymentNote', ''),
    (s: AppState) => Reflect.set(s.students[0], 'note', ''),
    (s: AppState) => Reflect.set(s.guardians[0], 'firstName', 'Anna'),
    (s: AppState) => Reflect.set(s.invoices[0], 'guardianIds', ['g-a']),
    (s: AppState) => Reflect.set(s.invoices[0].snapshot!, 'guardians', []),
  ]) {
    const copy = structuredClone(state)
    mutate(copy)
    assert.throws(() => validateBackupState(copy))
    assert.equal(inspectImport(JSON.stringify(copy)).ok, false)
  }
})

test('P05: Wiederherstellung erhält Originalinhalte und sperrt geänderte Kontakte im Snapshot', async () => {
  const state = issued(),
    storage = memoryStorage(),
    session = new StorageSession({ storage, lock: sharedLock() })
  await session.restore(serializeBackup(state))
  const old = structuredClone(state)
  old.invoices[0].freeText = 'Geänderter Rechnungshinweis'
  old.documentVersions[0].content.freeText = old.invoices[0].freeText
  const before = new Map(storage.entries)
  assert.equal(inspectImport(JSON.stringify(old)).ok, true)
  await assert.rejects(session.restore(JSON.stringify(old)), /Finalisierte Belege/)
  assert.deepEqual(storage.entries, before)
  assert.deepEqual(session.state, state)
})
