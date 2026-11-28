import test from 'node:test'
import assert from 'node:assert/strict'
import { documentAt, documentDraft, documentFamily } from './documentFixtures'
import { saveInvoiceDraft } from '../src/lib/invoiceActions'
import { activeInvoices } from '../src/lib/documents'
import { parseBackup, serializeBackup, loadState } from '../src/lib/storage'
import { seedState, memoryStorage } from './storageHarness'
import type { AppState } from '../src/types'

function reload(state: AppState) {
  const imported = parseBackup(serializeBackup(state))
  const storage = memoryStorage()
  seedState(imported, storage)
  const loaded = loadState(storage)
  assert.equal(loaded.status, 'ready')
  if (loaded.status === 'ready') assert.deepEqual(loaded.state, state)
  return imported
}

test('AP1: gemeinsame Rechnung für eine oder mehrere berechtigte Personen bleibt je eine Forderung mit einer Nummer', () => {
  for (const guardianIds of [['g-a'], ['g-a', 'g-b']]) {
    let state = documentFamily()
    const draft = { ...documentDraft(), recipients: guardianIds.map((id) => ({ type: 'guardian' as const, id })) }
    state = saveInvoiceDraft(state, draft, true, documentAt)
    assert.equal(state.invoices.length, 1)
    assert.equal(activeInvoices(state).length, 1)
    assert.equal(state.documentVersions.length, 1)
    assert.equal(state.invoices[0].number, '2026-0001-a')
    assert.equal(state.documentVersions[0].amounts.totalCents, 758)
    assert.deepEqual(
      state.invoices[0].snapshot?.recipients.map((guardian) => guardian.id),
      guardianIds,
    )
    reload(state)
  }
})

test('Ein aktueller Entwurf kann nur als gemeinsame Rechnung gespeichert werden', () => {
  const state = documentFamily()
  const split = { ...documentDraft(), recipientStrategy: 'separate' } as const
  assert.throws(() => saveInvoiceDraft(state, split, false, documentAt), /gemeinsame Empfänger/)
  assert.throws(() => saveInvoiceDraft(state, split, true, documentAt), /gemeinsame Empfänger/)
  assert.equal(state.invoices.length, 0)
})
