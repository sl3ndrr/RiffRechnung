import { documentDraft, documentFamily } from './documentFixtures'
import { prepareInvoicePeriod } from '../src/lib/commands'
import { previewInvoicePeriod } from '../src/lib/invoicePeriod'
import { invoiceTotalCents } from '../src/lib/money'

import { seedState, sharedLock } from './storageHarness'
import test from 'node:test'
import assert from 'node:assert/strict'
import type { AppState, InvoiceDraft } from '../src/types'
import { emptyState } from '../src/lib/defaults'
import {
  prepareInvoiceCopy,
  prepareNewInvoice,
  saveGuardianState,
  saveInvoiceState,
  saveSettingsState,
  saveStudentState,
} from '../src/lib/commands'
import { changeInvoiceStatus, invoiceDraftErrors, saveInvoiceDraft } from '../src/lib/invoiceActions'
import { copyItemsWithFreshIds } from '../src/lib/identities'
import { inspectImport, inspectImportBytes } from '../src/lib/importState'
import { mailboxError } from '../src/lib/mailbox'
import { requireSuccess } from '../src/lib/result'
import { applyStandardRateInput, parseStandardRate } from '../src/lib/settings'
import {
  applyItemNumberInput,
  adjustQuantity,
  itemNumberInput,
  MAX_PRICE,
  parsePaymentTermInput,
  validId,
} from '../src/lib/values'
import {
  StorageSession,
  loadState,
  parseBackup,
  serializeBackup,
  STORAGE_KEY,
  validateBackupState,
} from '../src/lib/storage'
import { createLessonItem } from '../src/lib/invoiceDrafts'
import { invoiceTotal } from '../src/lib/money'
import { nextInvoiceAllocation } from '../src/lib/invoiceNumbering'

const at = '2026-09-06T12:00:00.000Z'

function family(count = 1): AppState {
  let state = emptyState()
  state.updatedAt = at
  state = requireSuccess(
    saveSettingsState(state, {
      ...state.settings,
      issuer: {
        ...state.settings.issuer,
        name: 'Synthetisches Teststudio',
        street: 'Testweg 1',
        postalCode: '12345',
        city: 'Teststadt',
        email: 'studio+test@example.org',
      },
      accountHolder: 'Teststudio',
      iban: 'DE02120300000000202051',
    }),
  )
  for (let index = 0; index < count; index++)
    state = requireSuccess(
      saveGuardianState(state, {
        id: `g${index}`,
        name: `Testperson ${index}`,
        email: `test${index}@example.org`,
        phone: '',
        address: { street: 'Testweg 1', postalCode: '12345', city: 'Teststadt' },
        createdAt: at,
        updatedAt: at,
      }),
    )
  return requireSuccess(
    saveStudentState(state, {
      id: 's0',
      name: 'Testkind',
      billingCode: '',
      guardianIds: state.guardians.map((guardian) => guardian.id),
      active: true,
      createdAt: at,
      updatedAt: at,
    }),
  )
}

function draft(state: AppState): InvoiceDraft {
  return {
    invoiceDate: '2026-08-15',
    dueDate: '2026-08-29',
    period: 'August 2026',
    recipients: ['g0'].map((id) => ({ type: 'guardian' as const, id })),
    studentIds: ['s0'],
    recipientStrategy: 'joint',
    items: [createLessonItem('s0', '2026-08-05', state.settings, 'original-item')],
    freeText: 'Hinweis\nZweite Zeile',
  }
}

async function withStorage(run: (entries: Map<string, string>) => void | Promise<void>): Promise<void> {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const entries = new Map<string, string>()
  const storage: Storage = {
    get length() {
      return entries.size
    },
    clear: () => entries.clear(),
    getItem: (key) => entries.get(key) ?? null,
    key: (index) => [...entries.keys()][index] ?? null,
    removeItem: (key) => entries.delete(key),
    setItem: (key, value) => {
      entries.set(key, value)
    },
  }
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })
  try {
    await run(entries)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
}

function roundTrip(state: AppState): AppState {
  validateBackupState(state)
  const imported = parseBackup(serializeBackup(state))
  assert.deepEqual(imported, state, 'kein neuer Zeitstempel und keine passive Normalisierung')
  assert.deepEqual(parseBackup(JSON.stringify(imported)), state)
  seedState(imported)
  const loaded = loadState()
  if (loaded.status !== 'ready') assert.fail(loaded.error)
  assert.deepEqual(loaded.state, state)
  return loaded.state
}

test('P02: unvollständiger Entwurf bleibt nach Erzeugen, Export–Import und Reload gültig', async () =>
  withStorage(() => {
    const initial = emptyState()
    const prepared = requireSuccess(prepareNewInvoice(initial))
    assert.deepEqual(invoiceDraftErrors(initial, prepared), [])
    const saved = requireSuccess(saveInvoiceState(initial, prepared, false, at))
    assert.equal(saved.invoices.length, 1)
    assert.equal(saved.invoices[0].number, null)
    assert.deepEqual(saved.invoices[0].items, [])
    assert.deepEqual(
      saved.invoices[0].recipients.map((ref) => ref.id),
      [],
    )
    assert.deepEqual(saved.counters, {})
    roundTrip(saved)
    assert.throws(() => changeInvoiceStatus(saved, saved.invoices[0].id, 'sent', at), /Finalisieren nicht möglich/)
    assert.deepEqual(initial.invoices, [])
  }))

test('P02: Personen, Kinder und Einstellungen liefern echte Ergebniszustände oder strukturierte Fehler', async () =>
  withStorage(() => {
    let state = roundTrip(family())
    const original = structuredClone(state)
    const invalid = saveGuardianState(state, { ...state.guardians[0], email: 'a@example.org?bcc=b@example.org' })
    assert.equal(invalid.ok, false)
    if (invalid.ok) assert.fail('Ungültige E-Mail gespeichert')
    assert.equal(invalid.errors[0].path, 'guardians[0].email')
    assert.equal(invalid.errors[0].code, 'INVALID_STATE')
    assert.deepEqual(state, original)
    assert.equal(saveStudentState(state, { ...state.students[0], guardianIds: ['missing'] }).ok, false)
    state = roundTrip(
      requireSuccess(saveStudentState(state, { ...state.students[0], name: 'Umbenannt', billingCode: 'z' })),
    )
    assert.equal(state.students[0].billingCode, 'a')
    const another = requireSuccess(
      saveStudentState({ ...state, nextStudentCodeIndex: 0 }, { ...state.students[0], id: 's1', billingCode: '' }),
    )
    assert.deepEqual(
      another.students.map((student) => student.billingCode),
      ['a', 'b'],
    )
    roundTrip(another)
    for (const id of ['', ' ', '\n', 'a?b', 'a/b', 'ä', 'x'.repeat(201)])
      assert.equal(saveGuardianState(state, { ...state.guardians[0], id }).ok, false)
  }))

test('P02: Kopierbefehl erhält Inhalte und Originale mit neuen global eindeutigen Positions-IDs', async () =>
  withStorage(() => {
    const initial = family()
    let state = saveInvoiceDraft(initial, draft(initial), true, at)
    const original = structuredClone(state.invoices[0])
    for (let index = 0; index < 3; index++) {
      const copied = requireSuccess(prepareInvoiceCopy(state, original.id, new Date('2026-09-15T12:00:00.000Z')))
      assert.equal(copied.items[0].serviceDate, '2026-09-05')
      assert.equal(copied.freeText, original.freeText)
      assert.equal(invoiceTotal(copied), invoiceTotal(original))
      state = roundTrip(requireSuccess(saveInvoiceState(state, copied, false, at)))
    }
    const ids = state.invoices.flatMap((invoice) => invoice.items.map((item) => item.id))
    assert.equal(new Set(ids).size, 4)
    assert.ok(ids.every(validId))
    assert.deepEqual(state.invoices[0], original)
    assert.deepEqual(state.counters, { '2026:a': 2 })
    assert.equal(state.invoices.filter((invoice) => invoice.number).length, 1)
  }))

test('P02: Kopieren entfernt keine historischen Referenzen oder Positionen', () => {
  const initial = family()
  const state = saveInvoiceDraft(initial, draft(initial), true, at)
  state.students = []
  state.guardians = []
  const before = structuredClone(state)
  const copy = prepareInvoiceCopy(state, state.invoices[0].id)
  assert.equal(copy.ok, false)
  if (!copy.ok) assert.match(copy.errors[0].message, /keine Position oder Referenz wurde entfernt/)
  assert.deepEqual(state, before)
  assert.deepEqual(parseBackup(serializeBackup(state)), state)
})

test('P02: gemeinsame ID-Funktion erkennt Generatorfehler und Kollisionen auch für spätere Teilung', () => {
  const items = draft(family()).items
  const queue = ['original-item', 'already-used', 'fresh-item']
  const copies = copyItemsWithFreshIds(items, new Set(['already-used']), () => queue.shift()!)
  assert.equal(copies[0].id, 'fresh-item')
  assert.deepEqual({ ...copies[0], id: items[0].id }, items[0])
  assert.throws(() => copyItemsWithFreshIds(items, new Set(), () => 'original-item'), /keine eindeutige Identität/)
  assert.throws(() => copyItemsWithFreshIds(items, new Set(), () => ''), /ungültige Identität/)
  assert.throws(() => createLessonItem('s0', '2026-09-01', family().settings, ''), /gültige Positions/)
})

test('P02: ungültige Formularzahlen überschreiben weder Preise noch Mengen', async () =>
  withStorage(() => {
    const state = family()
    const item = draft(state).items[0]
    for (const raw of [
      '',
      ' ',
      '-',
      '-1',
      'NaN',
      'Infinity',
      '1e309',
      '0x10',
      '1.',
      '1,',
      '9'.repeat(400),
      '0.' + '0'.repeat(400) + '1',
    ]) {
      assert.equal(parseStandardRate(raw), null)
      assert.equal(itemNumberInput(raw, 'unitPrice'), null)
      assert.equal(applyItemNumberInput(item, 'unitPrice', raw), item)
      assert.equal(applyStandardRateInput(state.settings, 'privateRate', raw), state.settings)
    }
    for (const raw of ['0', '0.001', '100', '1.005', '99.999', '', '-0.01', 'NaN'])
      assert.equal(applyItemNumberInput(item, 'quantity', raw), item)
    assert.equal(adjustQuantity(0.01, -1), 0.01)
    assert.equal(adjustQuantity(99.99, 1), 99.99)
    assert.equal(adjustQuantity(0.75, 1), 1)
    assert.equal(adjustQuantity(0.75, -1), 0.5)
    for (const quantity of [0.01, 0.25, 1.5, 99.99]) {
      const candidate = draft(state)
      candidate.items[0] = applyItemNumberInput(candidate.items[0], 'quantity', String(quantity))
      candidate.items[0] = applyItemNumberInput(candidate.items[0], 'unitPrice', '0,005')
      const saved = roundTrip(requireSuccess(saveInvoiceState(state, candidate, false, at)))
      assert.equal(saved.invoices[0].items[0].quantity, quantity)
      assert.equal(saved.invoices[0].items[0].unitPrice, 0.005, 'keine vorgezogene Geldmigration')
    }
    for (const raw of ['', '-1', '1.5', 'NaN', 'Infinity']) assert.equal(parsePaymentTermInput(raw), null)
    assert.equal(parsePaymentTermInput('0'), 0)
  }))

test('P02: Preis-, Mengen-, Datums- und Referenzfehler werden in Befehlen und Import gleich abgewiesen', () => {
  const state = family()
  for (const value of [-1, NaN, Infinity, -Infinity, '', null, undefined, MAX_PRICE * 2]) {
    assert.equal(saveSettingsState(state, { ...state.settings, privateRate: value as number }).ok, false)
    const candidate = draft(state)
    candidate.items[0].unitPrice = value as number
    assert.equal(saveInvoiceState(state, candidate, false, at).ok, false)
    const data = saveInvoiceDraft(state, draft(state), false, at)
    data.invoices[0].items[0].unitPrice = value as number
    assert.throws(() => validateBackupState(data))
    assert.equal(inspectImport(JSON.stringify(data)).ok, false)
  }
  for (const field of ['invoiceDate', 'dueDate'] as const) {
    const candidate = { ...draft(state), [field]: '2026-02-30' }
    assert.equal(saveInvoiceState(state, candidate, false, at).ok, false)
  }
  const candidate = draft(state)
  candidate.items[0].unitPrice = MAX_PRICE
  candidate.items[0].quantity = 99.99
  assert.equal(saveInvoiceState(state, candidate, false, at).ok, false, 'Gesamtbetrag darf nicht überlaufen')
  for (const mutate of [
    (value: InvoiceDraft) => {
      value.items[0].studentId = 'missing'
    },
    (value: InvoiceDraft) => {
      value.recipients = ['missing'].map((id) => ({ type: 'guardian' as const, id }))
    },
    (value: InvoiceDraft) => {
      value.studentIds = []
    },
    (value: InvoiceDraft) => {
      value.items[0].id = 'bad id'
    },
    (value: InvoiceDraft) => {
      value.items.push(structuredClone(value.items[0]))
    },
  ]) {
    const value = draft(state)
    mutate(value)
    assert.equal(saveInvoiceState(state, value, false, at).ok, false)
  }
})

test('P02: Mailbox-Regel erhält gültige Sonderzeichen und weist ungültige Adressen zurück', () => {
  const valid = [
    "o'hara+unterricht@example.org",
    'a?b&c#d@example.org',
    'a!$%*+-/=?^_`{|}~@sub.example.org',
    'first.last@example.org',
  ]
  for (const recipient of valid) {
    assert.equal(mailboxError(recipient), null)
    const state = family()
    assert.equal(saveGuardianState(state, { ...state.guardians[0], email: recipient }).ok, true)
    const imported = { ...state, guardians: [{ ...state.guardians[0], email: recipient }] }
    assert.equal(inspectImport(JSON.stringify(imported)).ok, true)
  }
  for (const recipient of [
    'a@example.org?bcc=b@example.org',
    'a@example.org&cc=b@example.org',
    'a@example.org#x',
    'a@example.org\r\nbcc:b@example.org',
    'a\n@example.org',
    'a@example.org,b@example.org',
    'a@example.org;b@example.org',
    'Name <a@example.org>',
    'a..b@example.org',
    '.a@example.org',
    ' a@example.org',
    'a@-example.org',
    'a@localhost',
    'ä@example.org',
  ]) {
    assert.ok(mailboxError(recipient), recipient)
    const state = family()
    assert.equal(saveGuardianState(state, { ...state.guardians[0], email: recipient }).ok, false)
    assert.equal(
      inspectImport(JSON.stringify({ ...state, guardians: [{ ...state.guardians[0], email: recipient }] })).ok,
      false,
    )
  }
})

test('P02: fehlerhafte importierte Mailboxen werden einzeln gemeldet und Originalwerte bleiben erhalten', () => {
  const state = family()
  const raw = JSON.stringify({
    ...state,
    guardians: [{ ...state.guardians[0], email: 'bad@example.org?bcc=x@example.org' }],
  })
  const invalid = inspectImport(raw)
  assert.equal(invalid.ok, false)
  if (!invalid.ok) assert.match(invalid.errors[0].message, /guardians\[0\]\.email/)
  const badBytes = inspectImportBytes(Uint8Array.from([0xff, 0xfe]))
  assert.equal(badBytes.ok, false)
  if (!badBytes.ok) assert.equal(badBytes.errors[0].code, 'INVALID_ENCODING')
  const issued = saveInvoiceDraft(state, draft(state), true, at)
  assert.deepEqual(
    requireSuccess(inspectImport(serializeBackup(issued))).state.documentVersions,
    issued.documentVersions,
  )
})

test('P03: Import prüft den aktuellen Zielzustand erneut und erhält Nummernreservierungen', async () =>
  withStorage(async () => {
    const initial = family()
    const saved = saveInvoiceDraft(initial, draft(initial), true, at)
    saved.voidedInvoiceNumbers.push({
      number: '2026-a-0002',
      sequence: 2,
      year: 2026,
      invoiceDate: '2026-08-15',
      deletedAt: at,
      amount: 30,
      recipient: 'Test',
      reason: 'deleted',
    })
    const preview = requireSuccess(inspectImport(serializeBackup(saved)))
    const session = new StorageSession({ lock: sharedLock() })
    const imported = await session.restore(preview.rawData)
    assert.equal(nextInvoiceAllocation(imported, '2026-08-15', ['s0']).number, '2026-0003-a')
    await assert.rejects(session.restore(serializeBackup(emptyState())), /Finalisierte/)
    preview.state = emptyState()
    assert.deepEqual(
      await session.restore(preview.rawData),
      saved,
      'Vorschau ersetzt nicht die erneut geprüften Eingangsbytes',
    )
    assert.deepEqual(loadState().status === 'ready', true)
  }))

test('P02: ältere, beschädigte und unbekannte neuere lokale Daten können auch erzwungen nicht überschrieben werden', async () =>
  withStorage(async (entries) => {
    for (const raw of [
      JSON.stringify({ ...family(), schemaVersion: 15 }),
      '{bad json',
      '{"schemaVersion":99}',
      JSON.stringify({ ...family(), settings: { ...family().settings, privateRate: -1 } }),
    ]) {
      entries.set(STORAGE_KEY, raw)
      assert.equal(loadState().status, 'recovery')
      const session = new StorageSession({ lock: sharedLock() })
      await assert.rejects(session.change(() => emptyState()))
      assert.equal(entries.get(STORAGE_KEY), raw)
    }
  }))

test('Neuer Zeitraum folgt dem Leistungsmonat, erhält Lücken und kopiert Duo-Preise, Freitext und Empfänger', () => {
  const family = documentFamily()
  const draft = documentDraft()
  draft.invoiceDate = '2026-11-02'
  draft.dueDate = '2026-11-16'
  draft.recipients = [
    { type: 'guardian', id: 'g-a' },
    { type: 'guardian', id: 'g-b' },
  ]
  draft.studentIds = ['s-a', 's-b']
  draft.items = [
    { ...draft.items[0], serviceDate: '2026-09-07', lessonType: 'duo', quantity: 0.75, unitPrice: 10.1 },
    { ...draft.items[0], id: 'lesson-b', serviceDate: '2026-09-21', lessonType: 'duo', unitPrice: 1.005 },
    { ...draft.items[0], id: 'lesson-c', serviceDate: '2026-09-21', studentId: 's-b' },
    { ...draft.items[0], id: 'lesson-d', serviceDate: '2026-09-08' },
  ]
  const issued = saveInvoiceDraft(family, draft, true, at)
  issued.settings.privateRate = 99
  issued.settings.duoRate = 99
  const before = structuredClone(issued)
  const template = requireSuccess(prepareInvoicePeriod(issued, issued.invoices[0].id, new Date(2026, 10, 15)))
  const october = previewInvoicePeriod(template)
  assert.equal(october.month, '2026-10')
  assert.equal(october.draft.invoiceDate, '2026-11-15')
  assert.equal(october.draft.dueDate, '2026-11-29')
  assert.deepEqual(
    october.draft.items.map((item) => item.serviceDate),
    ['2026-10-05', '2026-10-19', '2026-10-19', '2026-10-13'],
  )
  assert.deepEqual(
    october.draft.items.map((item) => [item.unitPrice, item.quantity, item.studentId, item.lessonType]),
    draft.items.map((item) => [item.unitPrice, item.quantity, item.studentId, item.lessonType]),
  )
  assert.deepEqual(october.draft.recipients, draft.recipients)
  assert.equal(october.draft.freeText, draft.freeText)
  assert.equal(october.draft.id, undefined)
  assert.equal(october.draft.correction, undefined)
  assert.equal(new Set(october.draft.items.map((item) => item.id)).size, 4)
  assert.ok(october.draft.items.every((item) => !draft.items.some((source) => source.id === item.id)))
  previewInvoicePeriod(template, '2027-02')
  assert.deepEqual(previewInvoicePeriod(template, '2026-10'), october)
  assert.deepEqual(issued, before)
  const saved = requireSuccess(saveInvoiceState(issued, october.draft, false, at, true))
  assert.equal(saved.invoices.at(-1)?.number, null)
  assert.deepEqual(saved.documentVersions, before.documentVersions)
  assert.deepEqual(saved.counters, before.counters)
  assert.deepEqual(saved.payments, before.payments)
  assert.equal(invoiceTotalCents(saved.invoices.at(-1)!), invoiceTotalCents(before.invoices[0]))
})

test('Vier zu fünf Wochen bieten eine passende Zeile an; fünf zu vier verlangen eine ausdrückliche Entscheidung', () => {
  const lesson = documentDraft().items[0]
  const family = documentFamily()
  const prepared = (dates: string[], mixed = false) => {
    const issued = saveInvoiceDraft(
      family,
      {
        ...documentDraft(),
        items: dates.map((serviceDate, index) => ({
          ...lesson,
          id: 'lesson-' + index,
          serviceDate,
          unitPrice: mixed && index === 3 ? 35 : 30,
        })),
      },
      true,
      at,
    )
    return { issued, template: requireSuccess(prepareInvoicePeriod(issued, issued.invoices[0].id)) }
  }
  const july = ['2026-07-06', '2026-07-13', '2026-07-20', '2026-07-27']
  const august = previewInvoicePeriod(prepared(july).template)
  assert.deepEqual(
    august.draft.items.map((item) => item.serviceDate),
    ['2026-08-03', '2026-08-10', '2026-08-17', '2026-08-24'],
  )
  assert.deepEqual(
    august.extras.map(({ date, suggested, choices }) => [date, suggested, choices.length]),
    [['2026-08-31', true, 1]],
  )
  const mixed = previewInvoicePeriod(prepared(july, true).template)
  assert.equal(mixed.extras[0].suggested, false)
  assert.deepEqual(
    mixed.extras[0].choices.map((item) => item.unitPrice),
    [30, 35],
  )
  const vacation = previewInvoicePeriod(prepared(july.filter((_, index) => index !== 1)).template)
  assert.equal(vacation.extras[0].suggested, false)
  assert.deepEqual(
    vacation.draft.items.map((item) => item.serviceDate),
    ['2026-08-03', '2026-08-17', '2026-08-24'],
  )

  const { issued, template } = prepared(['2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23', '2026-11-30'])
  const december = previewInvoicePeriod(template)
  assert.equal(december.month, '2026-12')
  assert.deepEqual(
    december.draft.items.map((item) => item.serviceDate),
    ['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28', ''],
  )
  assert.deepEqual(december.checks, [
    { itemId: december.draft.items[4].id, sourceDate: '2026-11-30', targetMonth: '2026-12' },
  ])
  for (const finalize of [true, false]) {
    assert.equal(saveInvoiceState(issued, december.draft, finalize, at, true).ok, false)
  }
  december.draft.items.pop()
  assert.ok(saveInvoiceState(issued, december.draft, false, at, true).ok)
})

test('Mehrmonatsvorlage behält Abstände über den Jahreswechsel, Pauschalen und Stückpositionen bleiben einmalig', () => {
  const lesson = documentDraft().items[0]
  const draft = documentDraft()
  draft.items = [
    { ...lesson, id: 'lesson', serviceDate: '2026-10-05' },
    { ...lesson, id: 'fee', serviceDate: '2026-10-31', unit: 'Pauschale' },
    { ...lesson, id: 'unit', serviceDate: '2026-12-31', unit: 'Stück' },
    { ...lesson, id: 'undated', serviceDate: '' },
  ]
  const initial = saveInvoiceDraft(documentFamily(), draft, false, at)
  const template = requireSuccess(prepareInvoicePeriod(initial, initial.invoices[0].id))
  assert.equal(template.defaultMonth, '2027-01')
  const period = previewInvoicePeriod(template)
  assert.deepEqual(
    period.draft.items.map((item) => item.serviceDate),
    ['2027-01-04', '2027-01-31', '2027-03-31', ''],
  )
  assert.equal(period.checks.length, 1)
  assert.equal(period.checks[0].sourceDate, '')
  const leap = previewInvoicePeriod(template, '2028-02')
  assert.deepEqual(
    leap.draft.items.map((item) => item.serviceDate),
    ['2028-02-07', '2028-02-29', '2028-04-30', ''],
  )
})
