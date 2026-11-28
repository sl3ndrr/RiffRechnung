import test from 'node:test'
import assert from 'node:assert/strict'
import { dashboardStats } from '../src/lib/dashboardStats'
import { createCorrectionDraft } from '../src/lib/documents'
import { inspectImport } from '../src/lib/importState'
import { nextInvoiceAllocation } from '../src/lib/invoiceNumbering'
import { requireSuccess } from '../src/lib/result'
import { StorageSession, STORAGE_KEY } from '../src/lib/storage'
import { BACKUP_SCHEMA_VERSION, STORAGE_VERSION } from '../src/lib/storageFormat'
import { dashboardFixture, dashboardNow } from './dashboardFixtures'
import { memoryStorage, sharedLock } from './storageHarness'

test('Eigenes Backup erhält Personen, Belege, Beträge, Nummern, Zahlungen und Einstellungen', async () => {
  const stock = dashboardFixture()
  const source = new StorageSession({ storage: memoryStorage(), lock: sharedLock() })
  const original = createCorrectionDraft(stock, stock.invoices[0].id, 'Leistung berichtigen')
  await source.change(() => original)
  const raw = source.export()
  const destination = memoryStorage()
  const preview = requireSuccess(inspectImport(raw))
  assert.equal(preview.state.schemaVersion, BACKUP_SCHEMA_VERSION)
  assert.equal(preview.envelope?.storageVersion, STORAGE_VERSION)
  assert.deepEqual(preview.state, original)
  assert.equal(destination.length, 0)

  const restoring = new StorageSession({ storage: destination, lock: sharedLock() })
  await restoring.restore(raw)
  const reloaded = new StorageSession({ storage: destination, lock: sharedLock() })
  assert.deepEqual(reloaded.state, original)
  assert.deepEqual(dashboardStats(reloaded.state, dashboardNow), dashboardStats(original, dashboardNow))
  assert.deepEqual(
    nextInvoiceAllocation(reloaded.state, '2026-10-01', ['s-a']),
    nextInvoiceAllocation(original, '2026-10-01', ['s-a']),
  )

  const before = destination.getItem(STORAGE_KEY)
  const tampered = JSON.parse(raw)
  tampered.data.documentVersions[0].amounts.itemCents[0]++
  await assert.rejects(restoring.restore(JSON.stringify(tampered)), /amounts/)
  assert.equal(destination.getItem(STORAGE_KEY), before)
  assert.deepEqual(restoring.state, original)
})
