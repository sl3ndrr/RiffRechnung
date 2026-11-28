import { InvoiceItemRow } from './InvoiceItemRow'
import { OptionalFields } from '../components/OptionalFields'
import { decimalInputText, draftAmountChange, previewCents } from '../lib/money'
import { reassignCorrectionStudent } from '../lib/documents'
import { toggleDraftStudent } from '../lib/invoiceStudents'
import { applyItemNumberInput, itemNumberInput, adjustQuantity as adjustedQuantity } from '../lib/values'
import { invoiceDraftErrors } from '../lib/invoiceActions'
import { useEffect, useMemo, useState } from 'react'
import { Calendar, CircleDollarSign, Plus, Send } from 'lucide-react'
import type { AppState, Guardian, InvoiceDraft, InvoiceItem, LessonType, RecipientRef, Settings, Student } from '../types'
import { FINALIZED_INVOICE_BLOCKED } from '../lib/safety'
import { Modal } from '../components/Modal'
import { applyLessonType, createLessonItem } from '../lib/invoiceDrafts'
import { billingPeriodFromItems } from '../lib/invoiceOutput'
import { calculateDueDate } from '../lib/calendar'
import { euro } from '../lib/utils'
import { invoiceFinalizationErrors } from '../lib/invoiceRules'
import { guardianIdsFor, recipientCanBillStudent, recipientKey, recipientRefs } from '../lib/recipients'

import { previewInvoicePeriod, type InvoicePeriodPreview, type InvoicePeriodTemplate } from '../lib/invoicePeriod'
import { freshId, uid } from '../lib/identities'
import { ExtraLessonChoice } from './ExtraLessonChoice'

const PERSON_SEARCH_THRESHOLD = 12
const INVOICE_EDITOR_FORM_ID = 'invoice-editor-form'
interface InvoiceEditorProps {
  state: AppState
  open: boolean
  draft: InvoiceDraft
  guardians: Guardian[]
  students: Student[]
  settings: Settings
  editing: boolean
  period?: InvoicePeriodTemplate
  onClose: () => void
  onDirtyChange: (dirty: boolean) => void
  onSave: (draft: InvoiceDraft, finalize: boolean) => void
}

export function InvoiceEditor({ state, open, draft, guardians, students, settings, editing, period, onClose, onDirtyChange, onSave }: InvoiceEditorProps) {
  const [form, setForm] = useState<InvoiceDraft>(draft)
  const [periodPreview, setPeriodPreview] = useState<InvoicePeriodPreview | null>(null)
  const [targetMonth, setTargetMonth] = useState('')
  const [periodError, setPeriodError] = useState('')
  const [extraDatesAdded, setExtraDatesAdded] = useState<string[]>([])
  const [numberInputs, setNumberInputs] = useState<Record<string, Partial<Record<'quantity' | 'unitPrice', string>>>>({})
  const [errors, setErrors] = useState<string[]>([])
  const [personSearch, setPersonSearch] = useState('')
  const [selectionNotice, setSelectionNotice] = useState('')
  const validNumbers = !form.items.some((item) => (['quantity', 'unitPrice'] as const).some((field) => itemNumberInput(numberInputs[item.id]?.[field] ?? decimalInputText(item[field]), field) === null))

  useEffect(() => {
    setPeriodPreview(period ? previewInvoicePeriod(period) : null)
    setTargetMonth(period?.defaultMonth ?? '')
    setExtraDatesAdded([])
    setPeriodError('')
    setForm(structuredClone(draft))
    setNumberInputs({})
    setErrors([])
    setSelectionNotice('')
    setPersonSearch('')
  }, [draft, open, period])

  const linkedGuardianIds = useMemo(() => new Set(form.studentIds.flatMap((id) => students.find((student) => student.id === id)?.guardianIds ?? [])), [form.studentIds, students])
  const selectedRecipients = recipientRefs(form)
  const eligibleGuardians = form.studentIds.length ? guardians.filter((guardian) => form.correction
    ? linkedGuardianIds.has(guardian.id) || selectedRecipients.some((ref) => ref.type === 'guardian' && ref.id === guardian.id)
    : selectedRecipients.some((ref) => ref.type === 'guardian' && ref.id === guardian.id) || form.studentIds.every((id) => students.find((student) => student.id === id)?.guardianIds.includes(guardian.id))) : guardians
  const eligibleSelfPayers = students.filter((student) => form.studentIds.includes(student.id) && (student.selfPayer || selectedRecipients.some((ref) => ref.type === 'student' && ref.id === student.id)))
  const offeredStudents = students.filter((student) => student.active || form.studentIds.includes(student.id))
  const showPersonSearch = offeredStudents.length + eligibleGuardians.length > PERSON_SEARCH_THRESHOLD
  const matchesSearch = (name: string) => !showPersonSearch || name.toLocaleLowerCase().includes(personSearch.trim().toLocaleLowerCase())
  const recipientSelected = (type: RecipientRef['type'], id: string) => selectedRecipients.some((ref) => ref.type === type && ref.id === id)
  const cents = previewCents(form)
  const total = cents === null ? null : cents / 100
  const change = draftAmountChange(draft)
  const calculatedPeriod = billingPeriodFromItems(form.items, form.invoiceDate)
  const dirty = !validNumbers || JSON.stringify(form) !== JSON.stringify(periodPreview?.draft ?? draft)
  const pendingMonthChange = periodPreview !== null && targetMonth !== periodPreview.month
  const openDateChecks = periodPreview?.checks.filter((check) => {
    const item = form.items.find((entry) => entry.id === check.itemId)
    return item && (!item.serviceDate || (check.targetMonth && !item.serviceDate.startsWith(`${check.targetMonth}-`)))
  }) ?? []
  const periodBlocked = Boolean(periodPreview && (pendingMonthChange || openDateChecks.length || form.items.some((item) => !item.serviceDate)))
  const applyTargetMonth = (month: string) => {
    if (!period || !month) return
    try {
      const next = previewInvoicePeriod(period, month)
      setPeriodPreview(next)
      setForm(next.draft)
      setNumberInputs({})
      setExtraDatesAdded([])
      setSelectionNotice('')
      setErrors([])
      setPeriodError('')
    } catch {
      setPeriodError('Der Zielmonat liegt außerhalb des verfügbaren Kalenderbereichs.')
    }
  }
  const addExtraLesson = (item: InvoiceItem, serviceDate: string) => {
    const occupied = new Set([...state.invoices.flatMap((invoice) => invoice.items), ...form.items].map((entry) => entry.id))
    const id = freshId('item', occupied, uid)
    setForm((current) => ({ ...current, items: [...current.items, { ...item, id, serviceDate }] }))
    setExtraDatesAdded((current) => [...current, serviceDate])
  }
  const correctionBlockers = form.correction ? invoiceFinalizationErrors(state, form) : []

  useEffect(() => { onDirtyChange(open && dirty) }, [dirty, onDirtyChange, open])
  useEffect(() => () => onDirtyChange(false), [onDirtyChange])

  const selectStudent = (student: Student) => {
    if (!form.correction) {
      const next = toggleDraftStudent(form, student, students, settings, draft.studentIds)
      const recipientName = (ref: RecipientRef) => (ref.type === 'guardian' ? guardians : students).find((person) => person.id === ref.id)?.name ?? ref.id
      const removed = form.recipients.filter((ref) => !next.recipients.some((entry) => recipientKey(entry) === recipientKey(ref)))
      const added = next.recipients.filter((ref) => !form.recipients.some((entry) => recipientKey(entry) === recipientKey(ref)))
      setSelectionNotice([
        next.items.some((item, index) => item.studentId !== form.items[index]?.studentId) && form.items.length ? 'Positionen wurden der Ersatzperson zugeordnet; alle Positionsangaben bleiben erhalten.' : '',
        removed.length ? `Nicht mehr zulässige Rechnungsempfänger entfernt: ${removed.map(recipientName).join(', ')}.` : '',
        added.length ? `Rechnungsempfänger ergänzt: ${added.map(recipientName).join(', ')}.` : '',
      ].filter(Boolean).join(' '))
      setForm(next)
      return
    }
    setForm((current) => {
      const isSelected = current.studentIds.includes(student.id)
      const studentIds = isSelected ? current.studentIds.filter((id) => id !== student.id || Boolean(current.correction && current.items.some((item) => item.studentId === id))) : [...current.studentIds, student.id]
      const recipients = (() => {
        const selected = current.recipients
        const next = isSelected ? selected.filter((ref) => studentIds.some((id) => {
          const learner = students.find((entry) => entry.id === id)
          return learner && recipientCanBillStudent(ref, learner)
        })) : [...selected, ...(student.selfPayer ? [{ type: 'student' as const, id: student.id }] : student.guardianIds.map((id) => ({ type: 'guardian' as const, id })))]
        return [...new Map(next.map((ref) => [recipientKey(ref), ref])).values()]
      })()
      const items = current.items.length ? current.items : [createLessonItem(student.id, current.invoiceDate, settings)]
      return { ...current, studentIds, recipients, items }
    })
  }

  const toggleRecipient = (ref: RecipientRef) => setForm((current) => {
    const refs = recipientRefs(current)
    const next = refs.some((entry) => recipientKey(entry) === recipientKey(ref)) ? refs.filter((entry) => recipientKey(entry) !== recipientKey(ref)) : [...refs, ref]
    return { ...current, recipients: next }
  })

  const updateItem = (id: string, key: string, value: string | number) => {
    setForm((current) => ({ ...current, items: current.items.map((item) => item.id === id ? { ...item, [key]: value } : item) }))
  }

  const updateNumber = (id: string, field: 'quantity' | 'unitPrice', raw: string) => {
    setNumberInputs((current) => ({ ...current, [id]: { ...current[id], [field]: raw } }))
    setForm((current) => ({ ...current, items: current.items.map((item) => item.id === id ? applyItemNumberInput(item, field, raw) : item) }))
  }

  const adjustQuantity = (id: string, direction: 1 | -1) => {
    const item = form.items.find((entry) => entry.id === id)
    if (item) updateNumber(id, 'quantity', String(adjustedQuantity(item.quantity, direction)))
  }

  const updateLessonType = (id: string, lessonType: LessonType) => {
    setNumberInputs((current) => ({ ...current, [id]: { ...current[id], unitPrice: undefined } }))
    setForm((current) => ({
      ...current,
      items: current.items.map((item) => item.id === id ? applyLessonType(item, lessonType, settings) : item),
    }))
  }

  const updateInvoiceDate = (invoiceDate: string) => {
    setForm((current) => ({
      ...current,
      invoiceDate,
      dueDate: calculateDueDate(invoiceDate, settings.paymentTermDays),
    }))
  }

  const addItem = () => {
    const studentId = form.studentIds[0]
    if (!studentId) {
      setErrors(['Wähle zuerst mindestens eine lernende Person aus.'])
      return
    }
    setForm((current) => {
      const items = [...current.items, createLessonItem(studentId, current.invoiceDate, settings)]
      return { ...current, items }
    })
  }

  const submit = (finalize: boolean) => {
    const issued = form.id && state.invoices.some((invoice) => invoice.id === form.id && Boolean(invoice.number))
    if (periodBlocked) return
    const nextErrors = issued ? [FINALIZED_INVOICE_BLOCKED] : invoiceDraftErrors(state, form, finalize)
    if (!form.correction && form.items.some((item) => !form.studentIds.includes(item.studentId))) nextErrors.push('Bitte die erhaltenen Positionen einer ausgewählten lernenden Person zuordnen, bevor du speicherst oder finalisierst.')
    if (!validNumbers) nextErrors.push('Bitte die Preise und Mengen vervollständigen. Ungültige Zwischenwerte werden nicht gespeichert.')
    setErrors(nextErrors)
    if (!nextErrors.length) {
      onSave(form, finalize)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={form.correction ? 'Korrekturentwurf bearbeiten' : editing ? 'Entwurf bearbeiten' : period ? 'Für nächsten Zeitraum' : 'Neue Rechnung'}
      eyebrow="Rechnungseditor"
      size="large"
      initialFocus="title"
      footer={
        <>
          <div className="modal-total"><span>Gesamt</span><strong>{total === null ? 'Ungültiger Betrag' : euro.format(total)}</strong></div>
          <button className="button button--text" type="button" onClick={onClose}>Abbrechen</button>
          <button className="button button--tonal" type="submit" form={INVOICE_EDITOR_FORM_ID} disabled={periodBlocked}>Als Entwurf speichern</button>
          <button className="button button--primary" type="button" disabled={periodBlocked || correctionBlockers.length > 0} onClick={() => submit(true)}><Send aria-hidden="true" /> Finalisieren</button>
        </>
      }
    >
      <form className="invoice-form" id={INVOICE_EDITOR_FORM_ID} onSubmit={(event) => { event.preventDefault(); submit(false) }}>
        {editing && !state.invoices.find((invoice) => invoice.id === draft.id)?.calculation && change.changed && <p role="status" className="notice">Dezimalberechnung prüfen: bisher {euro.format(change.before / 100)}, jetzt {change.after === null ? 'ungültiger Betrag' : euro.format(change.after / 100)}. Positionsbeträge werden einzeln kaufmännisch auf Cent gerundet. Speichern oder Finalisieren übernimmt die hier angezeigten neuen Beträge; Originalbelege bleiben erhalten.</p>}
        {errors.length > 0 && <div className="form-errors" role="alert"><strong>Bitte noch prüfen:</strong><ul>{errors.map((error) => <li key={error}>{error}</li>)}</ul></div>}
        {correctionBlockers.length > 0 && <div className="form-errors" role="status"><strong>Für den Abschluss der Korrektur:</strong><ul>{correctionBlockers.map((error) => <li key={error}>{error}</li>)}</ul></div>}

        {periodPreview && <section className="form-section period-preview" aria-labelledby="period-preview-title">
          <h3 id="period-preview-title">Unterrichtstermine prüfen</h3>
          <label className="field period-target">
            Zielmonat
            <input type="month" value={targetMonth} onChange={(event) => {
              const month = event.target.value
              setTargetMonth(month)
              setPeriodError('')
              if (month && !dirty && month !== periodPreview.month) applyTargetMonth(month)
            }} />
          </label>
          {pendingMonthChange && <div className="notice" role="status">
            <p>{targetMonth ? 'Für den neuen Zielmonat wird die Vorschau aus der ursprünglichen Rechnung aufgebaut. Dabei gehen Änderungen an diesem Entwurf verloren.' : 'Wähle einen Zielmonat oder behalte den bisherigen Monat.'}</p>
            <div className="button-row">
              <button type="button" className="button button--tonal" onClick={() => { setTargetMonth(periodPreview.month); setPeriodError('') }}>Bearbeitung behalten</button>
              {!!targetMonth && <button type="button" className="button button--tonal" onClick={() => applyTargetMonth(targetMonth)}>Monat ändern und Bearbeitung verwerfen</button>}
            </div>
          </div>}
          {periodError && <p className="field-error" role="alert">{periodError}</p>}
          {openDateChecks.length > 0 && <p className="field-hint field-hint--warning" role="status">Klärung nötig für {openDateChecks.length} {openDateChecks.length === 1 ? 'Position' : 'Positionen'}. Speichern und Finalisieren werden danach verfügbar.</p>}
          {periodPreview.extras.filter(({ date }) => !extraDatesAdded.includes(date)).map((extra) =>
            <ExtraLessonChoice key={extra.date} extra={extra} students={students} onAdd={addExtraLesson} />,
          )}
        </section>}

        {form.correction && <section className="form-section" aria-label="Korrektur und Neuzuordnung">
          <p>Originalbeleg und reservierte Nummer bleiben erhalten. Jede Position wird übernommen. Finalisierung erst nach gültiger Zuordnung.</p>
          <label className="field"><span>Korrekturgrund</span><textarea value={form.correction.reason} onChange={(event) => setForm({ ...form, correction: { ...form.correction!, reason: event.target.value } })} /></label>
          {form.studentIds.map((id) => <label className="field" key={id}><span>Lernende Person neu zuordnen: {students.find((student) => student.id === id)?.name ?? `Gelöschte Person (${id})`}</span><select value={id} onChange={(event) => setForm((current) => reassignCorrectionStudent(current, id, event.target.value))}>{!students.some((student) => student.id === id) && <option value={id}>Zuordnung erforderlich</option>}{students.map((student) => <option key={student.id} value={student.id}>{student.name}</option>)}</select></label>)}
          {guardianIdsFor(form.recipients).filter((id) => !guardians.some((guardian) => guardian.id === id)).map((id) => <label className="field" key={id}><span>Gelöschte empfangende Person ({id}) ersetzen</span><select value={id} onChange={(event) => setForm((current) => { const recipients = current.recipients.map((ref) => ref.type === 'guardian' && ref.id === id ? { ...ref, id: event.target.value } : ref); return { ...current, recipients: [...new Map(recipients.map((ref) => [recipientKey(ref), ref])).values()] } })}><option value={id}>Zuordnung erforderlich</option>{guardians.map((guardian) => <option key={guardian.id} value={guardian.id}>{guardian.name}</option>)}</select></label>)}
        </section>}
        <section className="form-section">
          <div className="form-section__heading"><h3>Für wen?</h3></div>
          {selectionNotice && <p className="field-hint" role="status">{selectionNotice}</p>}
          {!form.correction && form.items.some((item) => !form.studentIds.includes(item.studentId)) && <p className="field-hint field-hint--warning" role="status">Alle Positionen bleiben erhalten. Wähle eine Ersatzperson oder ordne die Positionen unten ausdrücklich einer ausgewählten Person zu. Speichern und Finalisieren sind erst nach gültiger Zuordnung möglich.</p>}
          {showPersonSearch && <label className="field"><span>Personen suchen</span><input type="search" value={personSearch} onChange={(event) => setPersonSearch(event.target.value)} /></label>}
          <fieldset className="chip-fieldset"><legend>Lernende</legend><div className="choice-chips">{offeredStudents.filter((student) => form.studentIds.includes(student.id) || matchesSearch(student.name)).map((student) => <label className={form.studentIds.includes(student.id) ? 'choice-chip is-selected' : 'choice-chip'} key={student.id}><input type="checkbox" checked={form.studentIds.includes(student.id)} onChange={() => selectStudent(student)} /><span className="avatar">{student.name.slice(0, 1)}</span>{student.name}</label>)}</div>{!students.length && <p className="field-hint field-hint--warning">Lege zuerst unter „Personen“ eine lernende Person an.</p>}</fieldset>
          <fieldset className="chip-fieldset"><legend>Rechnungsempfänger</legend><div className="choice-chips">{eligibleGuardians.filter((guardian) => recipientSelected('guardian', guardian.id) || matchesSearch(guardian.name)).map((guardian) => { const ref: RecipientRef = { type: 'guardian', id: guardian.id }; return <label className={selectedRecipients.some((entry) => recipientKey(entry) === recipientKey(ref)) ? 'choice-chip is-selected' : 'choice-chip'} key={recipientKey(ref)}><input type="checkbox" checked={selectedRecipients.some((entry) => recipientKey(entry) === recipientKey(ref))} onChange={() => toggleRecipient(ref)} /><span className="avatar avatar--warm">{guardian.name.slice(0, 1)}</span>{guardian.name}</label> })}{eligibleSelfPayers.filter((student) => recipientSelected('student', student.id) || matchesSearch(student.name)).map((student) => { const ref: RecipientRef = { type: 'student', id: student.id }; return <label className={selectedRecipients.some((entry) => recipientKey(entry) === recipientKey(ref)) ? 'choice-chip is-selected' : 'choice-chip'} key={recipientKey(ref)}><input type="checkbox" checked={selectedRecipients.some((entry) => recipientKey(entry) === recipientKey(ref))} onChange={() => toggleRecipient(ref)} /><span className="avatar">{student.name.slice(0, 1)}</span>{student.name} · {student.selfPayer ? 'zahlt selbst' : 'früher selbstzahlend'}</label> })}</div></fieldset>
          {form.studentIds.length > 1 && selectedRecipients.length > 1 && <p className="field-hint field-hint--warning">Gemeinsame Rechnung: Alle ausgewählten Rechnungsempfänger sehen die Namen und Positionen aller ausgewählten Lernenden. Bitte die Zusammenstellung und Freitexte prüfen.</p>}
        </section>


        <section className="form-section">
          <div className="form-section__heading"><h3>Zeitraum & Fälligkeit</h3></div>
          <div className="form-grid form-grid--3">
            <label className="field"><span>Rechnungsdatum</span><div className="input-with-icon"><Calendar aria-hidden="true" /><input type="date" value={form.invoiceDate} onChange={(event) => updateInvoiceDate(event.target.value)} /></div></label>
            <label className="field field--derived"><span>Fällig am</span><div className="input-with-icon"><Calendar aria-hidden="true" /><input type="date" value={form.dueDate} readOnly /></div><small>{settings.paymentTermDays} Tage nach Rechnungsdatum</small></label>
            <label className="field field--derived"><span>Leistungszeitraum</span><input type="text" value={calculatedPeriod} readOnly /><small>Automatisch aus den Positionsdaten</small></label>
          </div>
        </section>

        <section className="form-section">
          <div className="form-section__heading form-section__heading--action"><h3>Positionen</h3><button className="button button--tonal" type="button" onClick={addItem}><Plus aria-hidden="true" /> Position</button></div>
          <div className="editor-items">
            {form.items.map((item, index) => {
              const check = openDateChecks.find((entry) => entry.itemId === item.id)
              const omit = () => {
                setForm((current) => ({ ...current, items: current.items.filter((entry) => entry.id !== item.id) }))
              }
              return <InvoiceItemRow
                key={item.id}
                item={item}
                index={index}
                students={students}
                studentIds={form.studentIds}
                showUnassigned={!form.correction}
                numberInput={numberInputs[item.id]}
                period={Boolean(periodPreview)}
                check={check}
                onOmit={omit}
                onUpdate={(field, value) => updateItem(item.id, field, value)}
                onNumber={(field, value) => updateNumber(item.id, field, value)}
                onAdjust={(direction) => adjustQuantity(item.id, direction)}
                onLessonType={(lessonType) => updateLessonType(item.id, lessonType)}
              />
            })}
            {!form.items.length && <button className="add-position-placeholder" type="button" onClick={addItem}><CircleDollarSign aria-hidden="true" /><strong>Erste Position ergänzen</strong><span>Datum, Thema, Menge und Preis erfassen</span></button>}
          </div>
        </section>

        <OptionalFields title="Rechnungshinweis" expanded={Boolean(form.freeText.trim())}>
          <label className="field"><span id="invoice-note-label">Freitext / Hinweis</span><textarea aria-labelledby="invoice-note-label" rows={3} value={form.freeText} onChange={(event) => setForm({ ...form, freeText: event.target.value })} /></label>
        </OptionalFields>
      </form>
    </Modal>
  )
}
