import type { AppState } from '../types'
import { createDemoState, emptyState } from './defaults'
import { inspectImport, type ImportPreview } from './importState'
import { requireSuccess } from './result'
import { validateBackupState } from './validation'
import { assertOriginalsPreserved } from './safety'
import { canonical, descendsFrom, fingerprint, reference, type StorageEnvelope } from './envelope'
import { StorageConflict } from './storageConflict'
import {
  BACKUP_SCHEMA_VERSION,
  STORAGE_VERSION,
  STORAGE_KEY,
  PREVIOUS_STORAGE_KEY,
  LAST_BACKUP_AT_KEY,
  THEME_HINT_KEY,
  STATE_WRITE_LOCK,
} from './storageFormat'

export { validateBackupState } from './validation'
export { parseBackup } from './importState'
export { StorageConflict } from './storageConflict'
export { STORAGE_KEY, PREVIOUS_STORAGE_KEY, STATE_WRITE_LOCK } from './storageFormat'

export interface StorageRecoveryState {
  status: 'recovery'
  rawData: string | null
  error: string
  readOnly: boolean
}
export type StateLoadResult =
  | { status: 'ready'; state: AppState; envelope: StorageEnvelope | null; rawData: string | null }
  | StorageRecoveryState
export type WriteLock = <T>(action: () => Promise<T>) => Promise<T>

function newerFormat(raw: string | null): boolean {
  if (raw === null) return false
  try {
    const root = JSON.parse(raw.replace(/^\uFEFF/u, ''))
    return (
      root?.storageVersion > STORAGE_VERSION ||
      root?.schemaVersion > BACKUP_SCHEMA_VERSION ||
      root?.data?.schemaVersion > BACKUP_SCHEMA_VERSION
    )
  } catch {
    return false
  }
}

export function loadState(storage: Storage = localStorage): StateLoadResult {
  let rawData: string | null = null
  try {
    rawData = storage.getItem(STORAGE_KEY)
    if (rawData === null) return { status: 'ready', state: emptyState(), envelope: null, rawData }
    const { state, envelope } = requireSuccess(inspectImport(rawData))
    if (!envelope) throw new Error('Der lokale Speicherumschlag fehlt.')
    return { status: 'ready', state, envelope, rawData }
  } catch (error) {
    const readOnly = newerFormat(rawData)
    return {
      status: 'recovery',
      rawData,
      readOnly,
      error: readOnly
        ? 'Dieser Bestand stammt aus einer neueren Version von RiffRechnung.'
        : error instanceof Error
          ? error.message
          : 'Der lokale Speicher ist nicht verfügbar.',
    }
  }
}

const browserLock: WriteLock = (action) => {
  if (typeof navigator === 'undefined' || !navigator.locks)
    return Promise.reject(
      new Error(
        'Sicheres Speichern benötigt Web Locks. Dieser Browser bleibt schreibgeschützt; JSON-Export ist möglich.',
      ),
    )
  return navigator.locks.request(STATE_WRITE_LOCK, action)
}

/** Each setItem is atomic. Restore any earlier changes if a later key fails. */
function writeStorageBatch(storage: Storage, updates: Map<string, string | null>): void {
  const original = new Map([...updates.keys()].map((key) => [key, storage.getItem(key)]))
  const changed: string[] = []
  const writeKey = (key: string, raw: string | null) => {
    if (raw === null) storage.removeItem(key)
    else storage.setItem(key, raw)
  }
  try {
    for (const [key, raw] of updates) {
      if (original.get(key) === raw) continue
      writeKey(key, raw)
      changed.push(key)
    }
  } catch (error) {
    for (const key of changed.reverse()) writeKey(key, original.get(key)!)
    throw error
  }
}

interface SessionOptions {
  mode?: 'real' | 'demo'
  storage?: Storage
  lock?: WriteLock
}

export class StorageSession {
  readonly mode: 'real' | 'demo'
  readonly initial: StateLoadResult
  private storage?: Storage
  private lock: WriteLock
  private queue: Promise<unknown> = Promise.resolve()
  private token: string | null = null
  private current: AppState
  private envelope: StorageEnvelope | null = null
  private recovery: StorageRecoveryState | null = null

  constructor(options: SessionOptions = {}) {
    this.mode = options.mode ?? 'real'
    this.lock = options.lock ?? browserLock
    if (this.mode === 'demo') {
      this.current = createDemoState()
      this.initial = { status: 'ready', state: this.current, envelope: null, rawData: null }
      return
    }
    try {
      this.storage = options.storage ?? localStorage
      this.initial = loadState(this.storage)
    } catch (error) {
      this.initial = {
        status: 'recovery',
        rawData: null,
        readOnly: false,
        error: error instanceof Error ? error.message : 'Lokaler Speicher nicht verfügbar.',
      }
    }
    this.token = this.initial.rawData
    this.current = this.initial.status === 'ready' ? this.initial.state : emptyState()
    this.envelope = this.initial.status === 'ready' ? this.initial.envelope : null
    this.recovery = this.initial.status === 'recovery' ? this.initial : null
  }

  get state(): AppState {
    return structuredClone(this.current)
  }
  get revision(): StorageEnvelope | null {
    return this.envelope ? structuredClone(this.envelope) : null
  }
  async idle(): Promise<void> {
    await this.queue
  }

  private run<T>(action: () => Promise<T>): Promise<T> {
    const task = this.queue.then(() => (this.mode === 'demo' ? action() : this.lock(action)))
    this.queue = task.catch(() => undefined)
    return task
  }

  checkCurrent = (): void => {
    if (this.mode === 'demo') return
    if (!this.storage) throw new Error('Lokaler Speicher nicht verfügbar.')
    if (this.storage.getItem(STORAGE_KEY) !== this.token)
      throw new StorageConflict(
        'Der Inhalt wurde in einem anderen Tab geändert. Bitte aktuellen Stand neu laden; dieser Tab überschreibt ihn nicht.',
      )
  }

  private async write(
    next: AppState,
    operation: StorageEnvelope['operation'],
    preview?: ImportPreview,
    previous?: { envelope: StorageEnvelope; raw: string },
  ): Promise<AppState> {
    validateBackupState(next)
    if (this.mode === 'demo') {
      this.current = structuredClone(next)
      return this.state
    }
    this.checkCurrent()
    if (!this.storage) throw new Error('Lokaler Speicher nicht verfügbar.')

    const source = preview?.envelope ?? null
    const preceding = previous?.envelope ?? null
    const base = preceding ?? source
    const revision = Math.max(preceding?.revision ?? 0, source?.revision ?? 0) + 1
    if (!Number.isSafeInteger(revision))
      throw new Error('Revisionszähler ausgeschöpft. Der Bestand bleibt unverändert.')
    const lineage = preceding && source && (await descendsFrom(source, preceding)) ? source : base
    const envelope: StorageEnvelope = {
      app: 'riffrechnung',
      storageVersion: STORAGE_VERSION,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      datasetId: base?.datasetId ?? crypto.randomUUID(),
      commitId: crypto.randomUUID(),
      revision,
      savedAt: new Date().toISOString(),
      operation,
      ancestors: lineage ? [...lineage.ancestors, await reference(lineage)] : [],
      source: preview
        ? {
            datasetId: source?.datasetId ?? null,
            revision: source?.revision ?? null,
            fingerprint: await fingerprint(preview.rawData),
          }
        : null,
      data: structuredClone(next),
    }
    const raw = JSON.stringify(envelope)
    this.checkCurrent()
    writeStorageBatch(
      this.storage,
      new Map([
        [PREVIOUS_STORAGE_KEY, previous?.raw ?? null],
        [STORAGE_KEY, raw],
      ]),
    )
    this.token = raw
    this.envelope = envelope
    this.current = envelope.data
    this.recovery = null
    return this.state
  }

  private validatedPrevious(): { envelope: StorageEnvelope; raw: string } | undefined {
    if (this.envelope && this.token !== null) return { envelope: this.envelope, raw: this.token }
    if (!this.recovery) return undefined
    const raw = this.previousRaw()
    if (raw === null) return undefined
    const result = inspectImport(raw)
    if (result.ok && result.value.envelope) return { envelope: result.value.envelope, raw }
  }

  change(producer: (current: AppState) => AppState, operation: 'edit' | 'reset' = 'edit'): Promise<AppState> {
    return this.run(async () => {
      this.checkCurrent()
      if (this.recovery) throw new Error('Geschützte Rohdaten: bitte eine Wiederherstellung prüfen und bestätigen.')
      const next = producer(this.state)
      assertOriginalsPreserved(this.current, next)
      if (canonical(next) === canonical(this.current) && this.envelope) return this.state
      return this.write(next, operation, undefined, this.validatedPrevious())
    })
  }

  // Full deletion remains an explicit operation distinct from ordinary writes.
  resetAllLocalData(): Promise<AppState> {
    return this.run(async () => {
      this.checkCurrent()
      if (this.recovery) throw new Error('Geschützte Rohdaten zuerst prüfen und sichern.')
      const next = emptyState()
      if (this.mode === 'real') {
        if (!this.storage) throw new Error('Lokaler Speicher nicht verfügbar.')
        const keys = [PREVIOUS_STORAGE_KEY, LAST_BACKUP_AT_KEY, THEME_HINT_KEY, STORAGE_KEY]
        writeStorageBatch(this.storage, new Map(keys.map((key) => [key, null])))
      }
      this.token = null
      this.envelope = null
      this.current = next
      return this.state
    })
  }

  restore(rawData: string): Promise<AppState> {
    return this.run(async () => {
      this.checkCurrent()
      if (this.recovery?.readOnly)
        throw new Error('Neuere Formate bleiben schreibgeschützt. Verwende eine passende Anwendungsversion.')
      const preview = requireSuccess(inspectImport(rawData))
      const previous = this.validatedPrevious()
      const current = previous?.envelope.data ?? this.current
      const next = structuredClone(preview.state)
      const incomingStudents = new Map(next.students.map((student) => [student.id, student]))
      for (const student of current.students) {
        const incoming = incomingStudents.get(student.id)
        if (incoming && incoming.billingCode !== student.billingCode)
          throw new Error('Wiederherstellung würde eine bestehende Personenkennung ändern.')
      }
      assertOriginalsPreserved(current, next)
      for (const [key, count] of Object.entries(current.counters))
        next.counters[key] = Math.max(count, next.counters[key] ?? 0)
      next.voidedInvoiceNumbers = [
        ...new Map(
          [...next.voidedInvoiceNumbers, ...current.voidedInvoiceNumbers].map((entry) => [entry.number, entry]),
        ).values(),
      ]
      next.nextStudentCodeIndex = Math.max(next.nextStudentCodeIndex, current.nextStudentCodeIndex)
      return this.write(next, 'restore', preview, previous)
    })
  }

  previousRaw(): string | null {
    if (this.mode === 'demo') return null
    return this.storage?.getItem(PREVIOUS_STORAGE_KEY) ?? null
  }

  export(): string {
    if (this.recovery) throw new Error('Sichere die lokalen Rohdaten im Wiederherstellungsbereich.')
    return this.envelope ? JSON.stringify(this.envelope, null, 2) : serializeBackup(this.current)
  }
}

export function serializeBackup(state: AppState): string {
  validateBackupState(state)
  return JSON.stringify(
    { app: 'riffrechnung', exportedAt: new Date().toISOString(), schemaVersion: BACKUP_SCHEMA_VERSION, data: state },
    null,
    2,
  )
}

export function loadLastBackupAt(): string | null {
  try {
    const value = localStorage.getItem(LAST_BACKUP_AT_KEY)
    return value && !Number.isNaN(Date.parse(value)) ? value : null
  } catch {
    return null
  }
}

export function recordBackupExport(at = new Date()): string {
  const value = at.toISOString()
  localStorage.setItem(LAST_BACKUP_AT_KEY, value)
  return value
}
