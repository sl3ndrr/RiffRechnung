import { calculateDueDate, calendarParts, localToday, shiftCalendarMonths } from './calendar'
import { contactNameError } from './contactName'
import type { AppState, Guardian, InvoiceDraft, Settings, Student, ThemeMode } from '../types'
import { emptyState } from './defaults'
import { createEmptyInvoiceDraft, invoiceDraftFields } from './invoiceDrafts'
import { assertInvoiceEditable, assertReplacementAllowed } from './safety'
import { invoiceDraftErrors, saveInvoiceDraft } from './invoiceActions'
import { copyItemsWithFreshIds } from './identities'
import { commandResult, type CommandResult } from './result'
import { validateBackupState } from './validation'
import { updateSettings } from './settings'
import { invoicePeriodTemplate, type InvoicePeriodTemplate } from './invoicePeriod'
import { studentCodeForIndex } from './invoiceNumbering'
import { uid } from './identities'
import { recipientRefs } from './recipients'

export function saveSettingsState(state: AppState, settings: Settings): CommandResult<AppState> {
  return commandResult(() => {
    validateBackupState(state)
    const next = { ...state, settings: updateSettings(state.settings, structuredClone(settings)) }
    validateBackupState(next)
    return next
  })
}

export function changeThemeState(state: AppState, theme: ThemeMode): CommandResult<AppState> {
  return commandResult(() => {
    validateBackupState(state)
    // A display preference must not validate or normalize an unfinished account.
    const next = { ...state, settings: { ...state.settings, theme } }
    validateBackupState(next)
    return next
  })
}

export function saveGuardianState(state: AppState, guardian: Guardian): CommandResult<AppState> {
  return commandResult(() => {
    validateBackupState(state)
    const existing = state.guardians.find((entry) => entry.id === guardian.id)
    const saved = structuredClone(guardian)
    const error = existing?.name === saved.name ? null : contactNameError(saved.name, 'Name')
    if (error) throw new Error(error)
    const next = {
      ...state,
      guardians: existing
        ? state.guardians.map((entry) => (entry.id === saved.id ? saved : entry))
        : [...state.guardians, saved],
    }
    validateBackupState(next)
    return next
  })
}

export function saveStudentState(state: AppState, student: Student): CommandResult<AppState> {
  return commandResult(() => {
    validateBackupState(state)
    const existing = state.students.find((entry) => entry.id === student.id)
    const used = new Set(state.students.map((entry) => entry.billingCode))
    let cursor = state.nextStudentCodeIndex
    while (used.has(studentCodeForIndex(cursor))) cursor++
    const saved = { ...structuredClone(student), billingCode: existing?.billingCode ?? studentCodeForIndex(cursor) }
    if (!saved.selfPayer) Reflect.deleteProperty(saved, 'selfPayer')
    if (saved.selfPayer ? saved.guardianIds.length > 0 : saved.guardianIds.length === 0)
      throw new Error(
        'Eine lernende Person zahlt selbst oder hat mindestens eine erziehungsberechtigte Person; beides gleichzeitig ist nicht zulässig.',
      )
    const next = {
      ...state,
      students: existing
        ? state.students.map((entry) => (entry.id === saved.id ? saved : entry))
        : [...state.students, saved],
      nextStudentCodeIndex: existing ? state.nextStudentCodeIndex : cursor + 1,
    }
    validateBackupState(next)
    return next
  })
}

export function prepareNewInvoice(state: AppState): CommandResult<InvoiceDraft> {
  return commandResult(() => {
    validateBackupState(state)
    return createEmptyInvoiceDraft(state.settings)
  })
}

function copyInvoiceTemplate(
  state: AppState,
  invoiceId: string,
  targetDate: Date,
  createId: (prefix: string) => string,
) {
  validateBackupState(state)
  const invoice = state.invoices.find((entry) => entry.id === invoiceId)
  if (!invoice) throw new Error('Die zu kopierende Rechnung ist nicht mehr vorhanden.')
  if (
    recipientRefs(invoice).some(
      (ref) => !state[ref.type === 'guardian' ? 'guardians' : 'students'].some((person) => person.id === ref.id),
    ) ||
    invoice.studentIds.some((id) => !state.students.some((student) => student.id === id))
  ) {
    throw new Error(
      'Kopieren gesperrt: Historische Rechnungsempfänger oder Lernende fehlen in den aktuellen Stammdaten. Die Zuordnung muss ausdrücklich geklärt werden; keine Position oder Referenz wurde entfernt.',
    )
  }
  const invoiceDate = localToday(targetDate)
  const draft: InvoiceDraft = {
    ...invoiceDraftFields(invoice),
    invoiceDate,
    dueDate: calculateDueDate(invoiceDate, state.settings.paymentTermDays),
    items: copyItemsWithFreshIds(
      invoice.items,
      new Set(state.invoices.flatMap((entry) => entry.items.map((item) => item.id))),
      createId,
    ),
  }
  const errors = invoiceDraftErrors(state, draft)
  if (errors.length) throw new Error(errors.join(' '))
  return { draft, sourceDate: invoice.invoiceDate }
}

export function prepareInvoiceCopy(
  state: AppState,
  invoiceId: string,
  targetDate = new Date(),
  createId = uid,
): CommandResult<InvoiceDraft> {
  return commandResult(() => {
    const { draft, sourceDate } = copyInvoiceTemplate(state, invoiceId, targetDate, createId)
    const [sourceYear, sourceMonth] = calendarParts(sourceDate)
    const [targetYear, targetMonth] = calendarParts(draft.invoiceDate)
    const delta = (targetYear - sourceYear) * 12 + targetMonth - sourceMonth
    draft.items = draft.items.map((item) =>
      item.serviceDate ? { ...item, serviceDate: shiftCalendarMonths(item.serviceDate, delta) } : item,
    )
    return draft
  })
}

export function prepareInvoicePeriod(
  state: AppState,
  invoiceId: string,
  today = new Date(),
  createId = uid,
): CommandResult<InvoicePeriodTemplate> {
  return commandResult(() => {
    const { draft, sourceDate } = copyInvoiceTemplate(state, invoiceId, today, createId)
    return invoicePeriodTemplate(draft, sourceDate)
  })
}

export function saveInvoiceState(
  state: AppState,
  draft: InvoiceDraft,
  finalize: boolean,
  at?: string,
  requireServiceDates = false,
): CommandResult<AppState> {
  return commandResult(() => {
    if (requireServiceDates && draft.items.some((item) => !item.serviceDate))
      throw new Error('Bitte offene Leistungsdaten klären oder die betreffenden Positionen weglassen.')
    return saveInvoiceDraft(state, draft, finalize, at)
  })
}

export function deleteGuardianState(state: AppState, id: string): CommandResult<AppState> {
  return commandResult(() => {
    validateBackupState(state)
    const next = {
      ...state,
      guardians: state.guardians.filter((guardian) => guardian.id !== id),
      students: state.students.map((student) => ({
        ...student,
        guardianIds: student.guardianIds.filter((value) => value !== id),
      })),
      invoices: state.invoices.map((invoice) =>
        invoice.status === 'draft' && !invoice.correction
          ? { ...invoice, recipients: invoice.recipients.filter((ref) => ref.type !== 'guardian' || ref.id !== id) }
          : invoice,
      ),
    }
    validateBackupState(next)
    return next
  })
}

export function deleteStudentState(state: AppState, id: string): CommandResult<AppState> {
  return commandResult(() => {
    validateBackupState(state)
    const next = {
      ...state,
      students: state.students.filter((student) => student.id !== id),
      invoices: state.invoices.map((invoice) =>
        invoice.status === 'draft' && !invoice.correction
          ? {
              ...invoice,
              studentIds: invoice.studentIds.filter((value) => value !== id),
              items: invoice.items.filter((item) => item.studentId !== id),
              recipients: invoice.recipients.filter((ref) => ref.type !== 'student' || ref.id !== id),
            }
          : invoice,
      ),
    }
    validateBackupState(next)
    return next
  })
}

export function recordActivity(state: AppState, event: AppState['audit'][number]): AppState {
  return { ...state, updatedAt: event.at, audit: [event, ...state.audit].slice(0, 200) }
}

export function deleteInvoiceDraftState(state: AppState, invoiceId: string): CommandResult<AppState> {
  return commandResult(() => {
    validateBackupState(state)
    const invoice = state.invoices.find((entry) => entry.id === invoiceId)
    if (!invoice) throw new Error('Der Entwurf ist nicht mehr vorhanden. Bitte neu laden.')
    assertInvoiceEditable(invoice)
    const next = { ...state, invoices: state.invoices.filter((entry) => entry.id !== invoiceId) }
    validateBackupState(next)
    return next
  })
}

export function resetUnissuedState(state: AppState): CommandResult<AppState> {
  return commandResult(() => {
    validateBackupState(state)
    assertReplacementAllowed(state)
    const next = emptyState()
    validateBackupState(next)
    return next
  })
}
