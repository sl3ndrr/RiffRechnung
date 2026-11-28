import test from 'node:test'
import assert from 'node:assert/strict'
import { saveInvoiceDraft } from '../src/lib/invoiceActions'
import { inspectImport } from '../src/lib/importState'
import { serializeBackup } from '../src/lib/storage'
import { validateBackupState } from '../src/lib/validation'
import { documentAt, documentDraft, documentFamily } from './documentFixtures'

const issued = () => saveInvoiceDraft(documentFamily(), documentDraft(), true, documentAt)

test('P09: aktuelle Schemas und neue Exporte weisen entfernte Textfelder zurück', () => {
  const state = issued()
  for (const mutate of [
    (s: typeof state) => Reflect.set(s.settings, 'defaultLegalText', ''),
    (s: typeof state) => Reflect.set(s.invoices[0], 'introText', ''),
    (s: typeof state) => Reflect.set(s.invoices[0], 'legalText', ''),
    (s: typeof state) => Reflect.set(s.invoices[0].snapshot!, 'legalText', ''),
    (s: typeof state) => Reflect.set(s.documentVersions[0], 'outputLegalText', ''),
    (s: typeof state) => {
      s.documentVersions[0].conflicts.push({ path: 'snapshot.legalText', message: 'Alttext', values: ['"Alttext"'] })
    },
  ]) {
    const changed = structuredClone(state)
    mutate(changed)
    assert.throws(() => validateBackupState(changed))
    assert.throws(() => serializeBackup(changed))
  }
  const invalid = issued()
  invalid.invoices[0].items[0].unitPrice = -1
  assert.equal(inspectImport(JSON.stringify(invalid)).ok, false)
})
