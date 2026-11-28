import { createDemoState } from '../src/lib/defaults'
import test from 'node:test'
import assert from 'node:assert/strict'
import { documentAt, documentDraft, documentFamily, editable } from './documentFixtures'
import { saveInvoiceDraft } from '../src/lib/invoiceActions'
import { saveStudentState } from '../src/lib/commands'
import { createCorrectionDraft } from '../src/lib/documents'
import { inspectImport, parseBackup } from '../src/lib/importState'
import { StorageSession, STORAGE_KEY, serializeBackup } from '../src/lib/storage'
import { memoryStorage, sharedLock } from './storageHarness'
import { requireSuccess } from '../src/lib/result'
import { buildEpcPayload } from '../src/lib/paymentData'
import { formatInvoiceNumber, invoiceStudentCode, nextInvoiceAllocation } from '../src/lib/invoiceNumbering'
import { sortPeople } from '../src/lib/utils'
import type { AppState } from '../src/types'

const allocation = (state: AppState, ids = ['s-a'], year = 2026) => nextInvoiceAllocation(state, `${year}-09-01`, ids)

test('P06: festes Format, getrennte Jahreskreise und zwei Erziehungsberechtigte', () => {
  assert.equal(formatInvoiceNumber(10000, 2026, 'aa+b'), '2026-10000-aa+b')
  for (const invoice of createDemoState(new Date('2026-09-01T12:00:00Z')).invoices) {
    if (invoice.number) assert.match(invoice.number, /^\d{4}-\d{4,}-[a-z]+(?:\+[a-z]+)*$/)
  }
  const state = documentFamily()
  state.counters = { '2026:a': 7, '2026:b': 4, '2026:a+b': 3, '2026:ab': 100 }
  assert.deepEqual(allocation(state, ['s-b', 's-a']), allocation(state, ['s-a', 's-b']))
  const both = [
    { type: 'guardian' as const, id: 'g-a' },
    { type: 'guardian' as const, id: 'g-b' },
  ]
  const single = saveInvoiceDraft(state, { ...documentDraft(), recipients: both }, true, documentAt)
  assert.equal(single.invoices[0].number, '2026-0007-a')
  const combo = saveInvoiceDraft(
    single,
    { ...documentDraft(), studentIds: ['s-b', 's-a'], items: [{ ...documentDraft().items[0], id: 'combo-item' }] },
    true,
    documentAt,
  )
  assert.equal(combo.invoices[1].number, '2026-0003-a+b')
  assert.equal(combo.counters['2026:a'], 8)
  assert.equal(combo.counters['2026:b'], 4)
  assert.equal(combo.counters['2026:a+b'], 4)
  assert.equal(allocation(combo, ['s-a'], 2027).number, '2027-0001-a')
  assert.match(buildEpcPayload(combo.invoices[1], combo.settings, 7.58), /Rechnung 2026-0003-a\+b/)
})

test('P06: mehrstellige Kennungen behalten Vergabereihenfolge unabhängig von Namen, Aktivierung und Sortierung', async () => {
  let state = documentFamily()
  state.students[0].billingCode = 'z'
  state.students[1].billingCode = 'aa'
  state.nextStudentCodeIndex = 27
  const renamed = requireSuccess(
    saveStudentState(state, {
      ...state.students[0],
      name: 'Anderer Name',
      active: false,
      billingCode: 'b',
      guardianIds: ['g-b'],
    }),
  )
  assert.equal(renamed.students[0].billingCode, 'z')
  state = { ...renamed, students: sortPeople(renamed.students).reverse() }
  assert.equal(invoiceStudentCode(state, ['s-b', 's-a']), 'z+aa')
  const long = structuredClone(state)
  const firstCode = 'a'.repeat(20) + 'b',
    secondCode = 'a'.repeat(20) + 'c'
  long.students.find((person) => person.id === 's-a')!.billingCode = firstCode
  long.students.find((person) => person.id === 's-b')!.billingCode = secondCode
  assert.equal(invoiceStudentCode(long, ['s-b', 's-a']), `${firstCode}+${secondCode}`)
  assert.deepEqual(allocation(long, ['s-b', 's-a']), allocation(long, ['s-a', 's-b']))
  const session = new StorageSession({ storage: memoryStorage(), lock: sharedLock() })
  await session.restore(serializeBackup(state))
  assert.equal(invoiceStudentCode(parseBackup(session.export()), ['s-a', 's-b']), 'z+aa')
  assert.equal(allocation(session.state, ['s-b', 's-a']).number, '2026-0001-z+aa')
})

test('P06: niedrigere Zähler, alte und feste Reservierungen sowie Korrekturen kollidieren nicht', () => {
  let state = documentFamily()
  state.voidedInvoiceNumbers = [
    {
      number: '2026-0001-a',
      sequence: 1,
      year: 2026,
      invoiceDate: '2026-09-01',
      deletedAt: documentAt,
      amount: 1,
      recipient: 'Synthetisch',
    },
  ]
  state = saveInvoiceDraft(state, documentDraft(), true, documentAt)
  assert.equal(state.invoices[0].number, '2026-0002-a')
  state = createCorrectionDraft(state, state.invoices[0].id, 'Leistung berichtigt', documentAt)
  state = saveInvoiceDraft(state, editable(state.invoices[1]), true, documentAt)
  assert.equal(state.invoices[1].number, '2026-0003-a')
  state.counters['2026:a'] = 1
  assert.equal(allocation(state).number, '2026-0004-a')
  assert.equal(state.documentVersions[0].content.number, '2026-0002-a')
})

test('P06: Restore bewahrt höhere Folgen und sperrt geänderte Kennungen', async () => {
  const storage = memoryStorage(),
    session = new StorageSession({ storage, lock: sharedLock() })
  const state = documentFamily()
  state.counters['2026:a+b'] = 40
  await session.restore(serializeBackup(state))
  await session.restore(serializeBackup(documentFamily()))
  assert.equal(allocation(session.state, ['s-b', 's-a']).sequence, 40)
  const changed = session.state
  changed.students[0].billingCode = 'z'
  const raw = storage.getItem(STORAGE_KEY)
  await assert.rejects(session.restore(serializeBackup(changed)), /Personenkennung/)
  assert.equal(storage.getItem(STORAGE_KEY), raw)
})

test('P06: fehlgeschlagener Restore erhält bestätigte Bytes und aktuelle Backups lehnen Nummernmuster ab', async () => {
  const raw = serializeBackup(documentFamily()),
    storage = memoryStorage()
  await new StorageSession({ storage, lock: sharedLock() }).restore(raw)
  const before = new Map(storage.entries)
  storage.fail = STORAGE_KEY
  await assert.rejects(new StorageSession({ storage, lock: sharedLock() }).restore(raw))
  assert.deepEqual(storage.entries, before)
  const invalid = documentFamily()
  Reflect.set(invalid.settings, 'numberPattern', '{NNNN}')
  assert.equal(inspectImport(JSON.stringify(invalid)).ok, false)
})

test('P06: gesicherte Originale ohne heutige Stammdaten schützen erkennbare oder unklare Folgen', () => {
  const issued = saveInvoiceDraft(documentFamily(), documentDraft(), true, documentAt)
  const stock = parseBackup(serializeBackup({ ...issued, students: [], counters: {} }))
  assert.equal(stock.invoices[0].number, '2026-0001-a')
  const withPerson = { ...stock, students: documentFamily().students }
  assert.equal(allocation(withPerson).number, '2026-0002-a')
  assert.deepEqual(stock.documentVersions, issued.documentVersions)
})
