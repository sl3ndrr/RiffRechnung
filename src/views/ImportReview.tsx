import { Modal } from '../components/Modal'
import type { ImportPreview } from '../lib/importState'
import type { CommandResult } from '../lib/result'
import { downloadBytes } from '../lib/downloads'

export interface ImportReviewData {
  bytes: Uint8Array
  result: CommandResult<ImportPreview>
  name: string
}

interface ImportReviewProps {
  review: ImportReviewData | null
  onClose: () => void
  onApply?: (preview: ImportPreview) => void
  current: { invoices: number; people: number }
  busy: boolean
}

export function ImportReview({ review, onClose, onApply, current, busy }: ImportReviewProps) {
  const preview = review?.result.ok ? review.result.value : null
  const close = () => { if (!busy) onClose() }
  return (
    <Modal
      open={Boolean(review)}
      onClose={close}
      title="Backup wiederherstellen"
      size="medium"
      initialFocus="title"
      footer={<>
        <button className="button button--text" type="button" onClick={close} disabled={busy}>Abbrechen</button>
        {preview && onApply && <button className="button button--danger" type="button" disabled={busy} onClick={() => onApply(preview)}>Wiederherstellen</button>}
      </>}
    >
      {review && <p>{review.name}</p>}
      {preview && <>
        <p>{preview.state.invoices.length} Rechnungen, {preview.state.students.length + preview.state.guardians.length} Personen</p>
        <p>Ersetzt den aktuellen Stand ({current.invoices} Rechnungen, {current.people} Personen).</p>
        {preview.envelope && <p>Bestand {preview.envelope.datasetId}, Revision {preview.envelope.revision}</p>}
      </>}
      {review && !review.result.ok && <div className="form-errors" role="alert">
        <strong>Keine Übernahme möglich</strong>
        <ul>{review.result.errors.map((error, index) => <li key={index}>{error.message}</li>)}</ul>
        <button className="button button--tonal" type="button" onClick={() => downloadBytes('riffrechnung-originaldaten.bin', review.bytes)}>
          Unveränderte Originaldatei exportieren
        </button>
      </div>}
    </Modal>
  )
}
