import { AlertTriangle, Download, Upload } from 'lucide-react'
import type { StorageRecoveryState } from '../lib/storage'

interface StorageRecoveryProps {
  recovery: StorageRecoveryState
  onExport: () => void
  onPrevious: () => void
  onImport: (file: File) => void
}

export function StorageRecovery({ recovery, onExport, onImport, onPrevious }: StorageRecoveryProps) {
  return (
    <main className="recovery-page">
      <section className="surface recovery-card" role="alert" aria-labelledby="recovery-title">
        <span className="recovery-card__icon">
          <AlertTriangle aria-hidden="true" />
        </span>
        <h1 id="recovery-title">Lokale Daten benötigen Wiederherstellung</h1>
        <p>{recovery.error}</p>
        {recovery.readOnly ? (
          <p>
            Exportiere die Rohdaten und öffne den Bestand mit einer passenden Version von RiffRechnung. Der lokale
            Bestand ist schreibgeschützt.
          </p>
        ) : (
          <p>
            Sichere zuerst die Rohdaten. Prüfe danach einen vorherigen lokalen Stand oder ein JSON-Backup und bestätige
            die Wiederherstellung.
          </p>
        )}
        <div className="recovery-actions">
          <button
            className="button button--tonal"
            type="button"
            onClick={onExport}
            disabled={recovery.rawData === null}
          >
            <Download aria-hidden="true" /> Beschädigte Rohdaten exportieren
          </button>
          {!recovery.readOnly && (
            <>
              <button className="button button--tonal" type="button" onClick={onPrevious}>
                Vorherigen lokalen Stand prüfen
              </button>
              <label className="button button--primary file-button">
                <Upload aria-hidden="true" /> JSON-Backup wiederherstellen
                <input
                  type="file"
                  accept="application/json,.json"
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    event.target.value = ''
                    if (file) onImport(file)
                  }}
                />
              </label>
            </>
          )}
        </div>
      </section>
    </main>
  )
}
