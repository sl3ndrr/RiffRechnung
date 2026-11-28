import { useState } from 'react'
import type { InvoiceItem, Student } from '../types'
import type { ExtraLesson } from '../lib/invoicePeriod'
import { calendarWeekdayLabel } from '../lib/calendar'
import { formatDate, euro } from '../lib/utils'

export function ExtraLessonChoice({
  extra,
  students,
  onAdd,
}: {
  extra: ExtraLesson
  students: Student[]
  onAdd: (item: InvoiceItem, date: string) => void
}) {
  const [choice, setChoice] = useState('')
  const selected = extra.choices.length === 1 ? extra.choices[0] : extra.choices.find((item) => item.id === choice)
  const name = (item: InvoiceItem) => students.find((student) => student.id === item.studentId)?.name ?? item.studentId
  const date = `${calendarWeekdayLabel(extra.date)}, ${formatDate(extra.date)}`
  return (
    <div className="period-extra">
      <div>
        <strong>{date}</strong>
        <small>
          {extra.suggested ? 'Vorschlag aus dem wöchentlichen Unterricht' : 'Weiterer möglicher Unterrichtstermin'}
        </small>
      </div>
      {extra.choices.length > 1 ? (
        <label className="field">
          Ausgangsposition für {date}
          <select value={choice} onChange={(event) => setChoice(event.target.value)}>
            <option value="">Position auswählen</option>
            {extra.choices.map((item) => (
              <option key={item.id} value={item.id}>
                {name(item)} · {item.description} · {item.quantity} {item.unit} · {euro.format(item.unitPrice)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <span>{selected && name(selected)}</span>
      )}
      <button
        className="button button--tonal"
        type="button"
        disabled={!selected}
        onClick={() => selected && onAdd(selected, extra.date)}
      >
        Termin ergänzen
      </button>
    </div>
  )
}
