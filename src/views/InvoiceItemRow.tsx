import { Minus, Plus, Trash2 } from 'lucide-react'
import { calendarWeekdayLabel } from '../lib/calendar'
import type { PeriodDateCheck } from '../lib/invoicePeriod'
import { decimalInputText, itemTotal, previewCents } from '../lib/money'
import { MAX_QUANTITY, MIN_QUANTITY, QUANTITY_INCREMENT, itemNumberInput } from '../lib/values'
import { euro, formatDate } from '../lib/utils'
import type { InvoiceItem, LessonType, Student } from '../types'

interface InvoiceItemRowProps {
  item: InvoiceItem
  index: number
  students: Student[]
  studentIds: string[]
  showUnassigned: boolean
  numberInput?: Partial<Record<'quantity' | 'unitPrice', string>>
  period: boolean
  check?: PeriodDateCheck
  onOmit: () => void
  onUpdate: (field: string, value: string) => void
  onNumber: (field: 'quantity' | 'unitPrice', value: string) => void
  onAdjust: (direction: -1 | 1) => void
  onLessonType: (value: LessonType) => void
}

export function InvoiceItemRow({
  item,
  index,
  students,
  studentIds,
  showUnassigned,
  numberInput,
  period,
  check,
  onOmit,
  onUpdate,
  onNumber,
  onAdjust,
  onLessonType,
}: InvoiceItemRowProps) {
  const learner = students.find((student) => student.id === item.studentId)?.name ?? item.studentId
  const dateLabel = 'date-label-' + item.id
  return (
    <div className="editor-item" data-item-id={item.id}>
      <div className="editor-item__header">
        <span className="editor-item__number">
          {learner} · {`Position ${index + 1}`}
        </span>
        <button
          className="icon-button editor-item__delete"
          type="button"
          onClick={onOmit}
          aria-label={`Position ${index + 1} löschen`}
        >
          <Trash2 aria-hidden="true" />
        </button>
      </div>
      {check && (
        <div className="notice period-date-check" role="status">
          <span>
            {check.sourceDate
              ? `Der fünfte ${calendarWeekdayLabel(check.sourceDate)} (${formatDate(check.sourceDate)}) fehlt im Zielmonat. Wähle einen Ersatztermin im Zielmonat.`
              : 'In der Vorlage fehlt das Leistungsdatum. Trage einen Termin für diese Position ein.'}
          </span>
          <button className="button button--tonal" type="button" onClick={onOmit}>
            Position weglassen
          </button>
        </div>
      )}
      <div className="editor-item__core">
        <label className="field field--date">
          <span id={dateLabel}>Datum</span>
          <input
            type="date"
            aria-invalid={check ? true : undefined}
            aria-labelledby={dateLabel}
            value={item.serviceDate}
            onChange={(event) => onUpdate('serviceDate', event.target.value)}
          />
          {item.serviceDate.length === 10 && <small>{calendarWeekdayLabel(item.serviceDate)}</small>}
          {period && item.unit !== 'Std.' && <small>Einmalig übernommen. Datum prüfen.</small>}
        </label>
        <label className="field field--description">
          <span>Beschreibung</span>
          <input
            type="text"
            value={item.description}
            onChange={(event) => onUpdate('description', event.target.value)}
            placeholder="z. B. Akkordwechsel (Solo)"
          />
        </label>
        <div className="field field--quantity">
          <span id={`quantity-label-${item.id}`}>Menge</span>
          <div className="quantity-stepper">
            <button
              type="button"
              onClick={() => onAdjust(-1)}
              disabled={item.quantity <= MIN_QUANTITY}
              aria-label={`Menge für Position ${index + 1} um ${QUANTITY_INCREMENT} verringern`}
            >
              <Minus aria-hidden="true" />
            </button>
            <input
              aria-labelledby={`quantity-label-${item.id}`}
              aria-describedby={`quantity-hint-${item.id}`}
              className="numeric"
              type="text"
              inputMode="decimal"
              aria-invalid={itemNumberInput(numberInput?.quantity ?? String(item.quantity), 'quantity') === null}
              value={numberInput?.quantity ?? String(item.quantity)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                  event.preventDefault()
                  onAdjust(event.key === 'ArrowUp' ? 1 : -1)
                }
              }}
              onChange={(event) => onNumber('quantity', event.target.value)}
            />
            <button
              type="button"
              onClick={() => onAdjust(1)}
              disabled={item.quantity >= MAX_QUANTITY}
              aria-label={`Menge für Position ${index + 1} um ${QUANTITY_INCREMENT} erhöhen`}
            >
              <Plus aria-hidden="true" />
            </button>
          </div>
          <small id={`quantity-hint-${item.id}`}>0,01 bis 99,99</small>
        </div>
        <label className="field field--price">
          <span id={`price-label-${item.id}`}>Einzelpreis</span>
          <div className="input-with-suffix">
            <input
              aria-labelledby={`price-label-${item.id} price-currency-${item.id}`}
              aria-describedby={`price-hint-${item.id}`}
              type="text"
              inputMode="decimal"
              aria-invalid={
                itemNumberInput(numberInput?.unitPrice ?? decimalInputText(item.unitPrice), 'unitPrice') === null
              }
              value={numberInput?.unitPrice ?? decimalInputText(item.unitPrice)}
              onChange={(event) => onNumber('unitPrice', event.target.value)}
            />
            <span id={`price-currency-${item.id}`}>€</span>
          </div>
          <small id={`price-hint-${item.id}`}>
            EUR je Einheit
            {(decimalInputText(item.unitPrice).split('.')[1]?.length ?? 0) > 2 &&
              '; gespeicherte Untercentpräzision bleibt erhalten.'}
          </small>
        </label>
        <div className="editor-item__total">
          <span>Betrag</span>
          <strong>
            {previewCents({ items: [item] }) === null ? 'Ungültiger Betrag' : euro.format(itemTotal(item))}
          </strong>
        </div>
      </div>
      <div className="editor-item__additional">
        <label className="field field--unit">
          <span>Einheit</span>
          <select value={item.unit} onChange={(event) => onUpdate('unit', event.target.value)}>
            <option>Std.</option>
            <option>Pauschale</option>
            <option>Stück</option>
          </select>
        </label>
        <label className="field field--lesson-type">
          <span>Art</span>
          <select value={item.lessonType} onChange={(event) => onLessonType(event.target.value as LessonType)}>
            <option value="solo">Solo</option>
            <option value="duo">Duo</option>
          </select>
        </label>
        {(studentIds.length > 1 || (showUnassigned && !studentIds.includes(item.studentId))) && (
          <label className="field field--student">
            <span>Lernende Person</span>
            <select value={item.studentId} onChange={(event) => onUpdate('studentId', event.target.value)}>
              {!studentIds.includes(item.studentId) && (
                <option value={item.studentId}>
                  Nicht ausgewählt: {students.find((student) => student.id === item.studentId)?.name ?? item.studentId}
                </option>
              )}
              {studentIds.map((id) => (
                <option key={id} value={id}>
                  {students.find((student) => student.id === id)?.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    </div>
  )
}
