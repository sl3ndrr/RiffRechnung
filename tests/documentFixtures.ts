import type { AppState, Invoice, InvoiceDraft } from '../src/types'
import { emptyState } from '../src/lib/defaults'
import { saveGuardianState, saveStudentState } from '../src/lib/commands'
import { requireSuccess } from '../src/lib/result'

export const documentAt = '2026-09-07T12:00:00.000Z'
export function documentFamily(): AppState {
  let state = emptyState()
  state.updatedAt = documentAt
  state.settings = {
    ...state.settings,
    issuer: {
      name: 'Synthetisches Studio',
      street: 'Testweg 1',
      postalCode: '12345',
      city: 'Teststadt',
      phone: '',
      email: 'studio@example.org',
    },
    accountHolder: 'Studio',
    iban: 'DE02120300000000202051',
  }
  for (const id of ['a', 'b'])
    state = requireSuccess(
      saveGuardianState(state, {
        id: `g-${id}`,
        name: `Empfaenger ${id.toUpperCase()}`,
        email: `${id}@example.org`,
        phone: '',
        address: { street: `Testweg ${id === 'a' ? 2 : 3}`, postalCode: '12345', city: 'Teststadt' },
        createdAt: documentAt,
        updatedAt: documentAt,
      }),
    )
  for (const id of ['a', 'b'])
    state = requireSuccess(
      saveStudentState(state, {
        id: `s-${id}`,
        name: `Testkind ${id.toUpperCase()}`,
        billingCode: '',
        guardianIds: ['g-a', 'g-b'],
        active: true,
        createdAt: documentAt,
        updatedAt: documentAt,
      }),
    )
  return state
}
export function documentDraft(): InvoiceDraft {
  return {
    invoiceDate: '2026-09-01',
    dueDate: '2026-09-15',
    period: 'September 2026',
    recipients: ['g-a'].map((id) => ({ type: 'guardian' as const, id })),
    studentIds: ['s-a'],
    recipientStrategy: 'joint',
    items: [
      {
        id: 'original-position',
        studentId: 's-a',
        serviceDate: '2026-08-15',
        lessonType: 'solo',
        description: 'Originaler Unterricht',
        quantity: 0.75,
        unit: 'Std.',
        unitPrice: 10.1,
      },
    ],
    freeText: 'Originaler Hinweis',
  }
}
export function editable(invoice: Invoice): InvoiceDraft {
  return {
    id: invoice.id,
    correction: invoice.correction,
    invoiceDate: invoice.invoiceDate,
    dueDate: invoice.dueDate,
    period: invoice.period,
    recipients: structuredClone(invoice.recipients),
    studentIds: [...invoice.studentIds],
    recipientStrategy: invoice.recipientStrategy,
    items: structuredClone(invoice.items),
    freeText: invoice.freeText,
  }
}

/** Synthetic output discrepancy, independent of any import conversion. */
export function historicalOutputFixture(state: AppState): AppState {
  const old = structuredClone(state)
  const invoice = old.invoices[0],
    version = old.documentVersions[0]
  version.provenance = 'oldest-available'
  invoice.snapshot!.recipients[0].name = 'Abweichender Roh-Empfänger'
  invoice.snapshot!.iban = 'DE89370400440532013000'
  invoice.snapshot!.students[0].name = 'Abweichender Roh-Leistungsname'

  version.conflicts = [
    {
      path: 'period',
      message: 'Historischer Zeitraumkonflikt',
      values: [JSON.stringify('Abweichender gespeicherter Zeitraum'), JSON.stringify(version.outputPeriod)],
    },
    {
      path: 'snapshot',
      message: 'Historische Empfänger-, Konto- und Leistungsdaten',
      values: [JSON.stringify(invoice.snapshot), JSON.stringify(version.outputSnapshot)],
    },
    { path: 'amounts', message: 'Register und Ausgabe weichen ab', values: ['900', '757'] },
  ]
  const register = {
    number: invoice.number!,
    sequence: invoice.sequence,
    year: Number(invoice.invoiceDate.slice(0, 4)),
    invoiceDate: invoice.invoiceDate,
    deletedAt: documentAt,
    amount: 9,
    recipient: 'Abweichender Registerempfänger',
    reason: 'reopened' as const,
  }
  old.voidedInvoiceNumbers = [register]
  version.registerEntries = [structuredClone(register)]
  version.amounts = {
    itemCents: [757],
    legacyCalculatedTotalCents: 757,
    totalCents: 900,
    source: 'number-register',
    calculation: 'legacy-v1',
  }
  const event = {
    id: 'p07-historical-snapshot',
    at: documentAt,
    label: 'Vorhandener historischer Nachweis',
    entityType: 'invoice' as const,
    entityId: invoice.id,
    snapshotCorrection: {
      oldValue: structuredClone(invoice.snapshot!),
      newValue: structuredClone(version.outputSnapshot),
    },
  }
  old.historicalSnapshotCorrections = [event]
  version.snapshotHistory = [structuredClone(event)]
  return old
}
