import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CalendarDays, Copy, Edit3, Printer, Send, Trash2 } from 'lucide-react'
import { DocumentHistory, InvoiceCorrection, type DocumentHistoryActions } from '../components/DocumentHistory'
import { StatusChip } from '../components/StatusChip'
import { isActiveClaim, versionFor } from '../lib/documents'
import {
  outputItemTotal,
  billingPeriodFromItems,
  effectiveStatus,
  guardianName,
  statusLabel,
  studentName,
} from '../lib/invoiceOutput'
import { invoiceTotal, invoiceTotalCents } from '../lib/money'
import { FINALIZED_INVOICE_BLOCKED, isFinalizedInvoice } from '../lib/safety'
import { euro, formatDate, formatDateLong } from '../lib/utils'
import type { AppState, Invoice, InvoiceStatus } from '../types'

export function InvoiceDetail({
  invoice,
  visible,
  state,
  onClose,
  onEdit,
  onDuplicate,
  onNextPeriod,
  onDelete,
  onSetStatus,
  onPrint,
  onSelect,
  onCorrection,
  onAllocatePayment,
  onResolveConflicts,
}: DocumentHistoryActions & {
  invoice: Invoice
  visible: boolean
  state: AppState
  onSelect: (id: string) => void
  onClose: () => void
  onEdit: () => void
  onDuplicate: () => void
  onNextPeriod: () => void
  onDelete: () => void
  onSetStatus: (status: InvoiceStatus, paymentDay?: string) => void
  onPrint: () => void
}) {
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const status = effectiveStatus(invoice)
  const version = versionFor(state, invoice)
  const unresolved = Boolean(
    version?.conflicts.length &&
      !state.invoiceAdministration.find((entry) => entry.versionId === version.id)?.resolutions.length,
  )
  const relatedPayments = version
    ? state.payments.filter((entry) =>
        state.documentVersions.some(
          (document) => document.id === entry.sourceVersionId && document.originalId === version.originalId,
        ),
      )
    : []
  const isActive = isActiveClaim(state, invoice)
  const unassignedPayments =
    isActive && relatedPayments.some((entry) => entry.allocations.at(-1)?.versionId !== version?.id)
  const period = invoice.versionId ? invoice.period : billingPeriodFromItems(invoice.items, invoice.invoiceDate)
  const assigned = relatedPayments.filter((entry) => entry.allocations.at(-1)?.versionId === version?.id)
  const totalCents = invoiceTotalCents(invoice)
  const payment = assigned.length === 1 && assigned[0].amountCents === totalCents ? assigned[0] : undefined
  const outstanding = invoice.openAmountCents ?? 0
  const canReuse =
    relatedPayments.length === 1 &&
    relatedPayments[0].allocations.at(-1)?.versionId === null &&
    relatedPayments[0].amountCents === totalCents
  const canCapture = isActive && outstanding > 0 && (!unassignedPayments || canReuse)
  const paymentAction = payment
    ? 'Zahlungstag korrigieren'
    : assigned.length
      ? 'Restzahlung erfassen'
      : 'Vollzahlung erfassen'
  const confirmedDay = payment?.paymentDayStatus === 'confirmed' ? (payment.paidAt ?? '') : ''
  const [paymentDay, setPaymentDay] = useState(confirmedDay)

  useEffect(() => {
    setPaymentDay(confirmedDay)
  }, [confirmedDay, payment?.id])

  useLayoutEffect(() => {
    if (visible) closeButtonRef.current?.focus({ preventScroll: true })
  }, [invoice.id, visible])

  return (
    <aside className="surface invoice-detail" aria-label={`Details zu ${invoice.number ?? 'Entwurf'}`}>
      <header className="invoice-detail__header">
        <div>
          <h2 className="numeric">{invoice.number ?? 'Entwurf'}</h2>
          <p>{guardianName(invoice, state.guardians, state.students)}</p>
        </div>
        <button
          ref={closeButtonRef}
          className="icon-button"
          type="button"
          onClick={onClose}
          aria-label="Detailansicht schließen"
        >
          ×
        </button>
      </header>
      <div className="invoice-detail__amount">
        <strong className="numeric">{euro.format(invoiceTotal(invoice))}</strong>
        <StatusChip status={status}>{statusLabel[status]}</StatusChip>
      </div>
      <div className="detail-actions">
        <button
          className="button button--primary invoice-next-period"
          type="button"
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true })
            onNextPeriod()
          }}
        >
          Für nächsten Zeitraum
        </button>
        <button className="button button--tonal" type="button" onClick={onPrint}>
          <Printer aria-hidden="true" /> PDF / Drucken
        </button>
        {isFinalizedInvoice(invoice) ? (
          <InvoiceCorrection
            key={invoice.id}
            state={state}
            invoice={invoice}
            onSelect={onSelect}
            onCorrection={onCorrection}
          />
        ) : (
          <>
            <button className="button button--tonal" type="button" onClick={() => onSetStatus('sent')}>
              <Send aria-hidden="true" /> Finalisieren
            </button>
            <button
              className="button button--text"
              type="button"
              onClick={(event) => {
                event.currentTarget.focus({ preventScroll: true })
                onEdit()
              }}
            >
              <Edit3 aria-hidden="true" /> Bearbeiten
            </button>
          </>
        )}
      </div>
      {isFinalizedInvoice(invoice) && (
        <div className="status-editor">
          <span className="status-editor__label" id={`invoice-status-${invoice.id}`}>
            Forderungsstatus
          </span>
          <div className="status-editor__choices" role="group" aria-labelledby={`invoice-status-${invoice.id}`}>
            <button
              className="button button--tonal"
              type="button"
              aria-pressed={status === 'sent' || status === 'overdue'}
              onClick={() => onSetStatus('sent')}
            >
              Versendet / offen
            </button>
          </div>
          {(canCapture || payment) && (
            <div className="payment-day-editor">
              <label htmlFor={`payment-day-${invoice.id}`}>Tatsächlicher Zahlungstag</label>
              <input
                id={`payment-day-${invoice.id}`}
                type="date"
                value={paymentDay}
                onChange={(event) => setPaymentDay(event.target.value)}
              />
              {payment?.paymentDayStatus === 'unknown' && (
                <p className="field-hint" role="status">
                  Zahlungsdatum unbekannt
                  {payment.legacyPaymentDay ? ` · bisheriger unbestätigter Wert: ${payment.legacyPaymentDay}` : ''}.
                  Erfasst am {payment.recordedAt}.
                </p>
              )}
              <button
                className="button button--tonal"
                type="button"
                disabled={!paymentDay}
                onClick={() => onSetStatus('paid', paymentDay)}
              >
                {paymentAction}
              </button>
            </div>
          )}
          {canCapture && assigned.length > 0 && (
            <p className="field-hint numeric">Offener Restbetrag {euro.format(outstanding / 100)}</p>
          )}
          {status === 'paid' && !payment && assigned.length > 0 && (
            <p className="field-hint">Zahlungseingänge stehen unter „Details“.</p>
          )}
        </div>
      )}

      <dl className="detail-list">
        <div>
          <dt>
            <CalendarDays aria-hidden="true" /> Leistungszeitraum
          </dt>
          <dd>{period}</dd>
        </div>
        <div>
          <dt>Rechnungsdatum</dt>
          <dd>{formatDateLong(invoice.invoiceDate)}</dd>
        </div>
        <div>
          <dt>Fällig am</dt>
          <dd>{formatDateLong(invoice.dueDate)}</dd>
        </div>
        <div>
          <dt>Unterricht für</dt>
          <dd>{studentName(invoice, state.students)}</dd>
        </div>
        <div>
          <dt>Positionen</dt>
          <dd>{invoice.items.length}</dd>
        </div>
      </dl>

      {unresolved && (
        <p className="notice" role="alert">
          Historische Abweichungen müssen vor der Finalisierung einer Korrektur geklärt werden. Die Angaben und
          „Ergebnis der Klärung“ stehen unter „Details“.
        </p>
      )}
      {unassignedPayments && (
        <p className="notice" role="status">
          Bestehende Zahlungen sind diesem Beleg nicht zugeordnet. Prüfe die Zahlungszuordnung unter „Details“, bevor du
          eine weitere Zahlung erfasst.
        </p>
      )}
      {version && (
        <details key={invoice.id} open={unresolved}>
          <summary>Details</summary>
          <DocumentHistory
            state={state}
            invoice={invoice}
            onSelect={onSelect}
            onAllocatePayment={onAllocatePayment}
            onResolveConflicts={onResolveConflicts}
          />
        </details>
      )}
      {invoice.status === 'draft' && invoice.correction && (
        <p>
          Korrekturentwurf. Das Original und seine Nummer bleiben erhalten. Fehlende Personen bitte im Editor
          ausdrücklich neu zuordnen.
        </p>
      )}
      {isFinalizedInvoice(invoice) && (
        <p className="field-hint" role="status">
          {FINALIZED_INVOICE_BLOCKED}
        </p>
      )}

      {invoice.status === 'draft' && (
        <section className="position-summary">
          <h3>Positionen</h3>
          {invoice.items.map((item) => (
            <div key={item.id}>
              <span>
                {item.description}
                <small>
                  {formatDate(item.serviceDate)} · {item.quantity.toLocaleString('de-DE')} {item.unit}
                </small>
              </span>
              <strong className="numeric">{euro.format(outputItemTotal(invoice, item))}</strong>
            </div>
          ))}
        </section>
      )}

      <footer className="invoice-detail__footer">
        <button className="button button--text" onClick={onDuplicate}>
          <Copy aria-hidden="true" /> Duplizieren
        </button>
        <button className="button button--text button--danger-text" onClick={onDelete}>
          <Trash2 aria-hidden="true" />{' '}
          {isFinalizedInvoice(invoice)
            ? state.invoiceAdministration.find((admin) => admin.versionId === invoice.versionId)?.archived
              ? 'Aus Archiv holen'
              : 'Archivieren'
            : 'Löschen'}
        </button>
      </footer>
    </aside>
  )
}
