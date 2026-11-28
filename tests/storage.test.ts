import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyState } from '../src/lib/defaults'
import { canonical, descendsFrom, validateEnvelope } from '../src/lib/envelope'
import { StorageConflict } from '../src/lib/storageConflict'
import { StorageSession, PREVIOUS_STORAGE_KEY, STORAGE_KEY, loadState, serializeBackup } from '../src/lib/storage'
import { inspectImport } from '../src/lib/importState'
import { memoryStorage, seedState, sharedLock } from './storageHarness'

const context = () => {
  const storage = memoryStorage()
  const lock = sharedLock()
  const session = new StorageSession({ storage, lock })
  return { storage, lock, session }
}
const title = (name: string) => (state: ReturnType<typeof emptyState>) => ({
  ...state,
  settings: { ...state.settings, issuer: { ...state.settings.issuer, name } },
})
test('P03: lokaler Schreibabschluss bestätigt den Stand; Export/Import/Reload sind unverändert', async () => {
  const { session, storage } = context()
  const saved = await session.change(title('Bestätigt'))
  const loaded = loadState(storage)
  assert.equal(loaded.status, 'ready')
  assert.deepEqual(loaded.status === 'ready' && loaded.state, saved)
  const parsed = inspectImport(session.export())
  assert.ok(parsed.ok)
  assert.ok(parsed.value.envelope)
  assert.deepEqual(parsed.value.state, saved)
  const again = new StorageSession({ storage, lock: sharedLock() })
  assert.deepEqual(again.revision, session.revision)
  assert.equal(again.state.settings.issuer.name, 'Bestätigt')
})

test('P03: gleiche Revision, ID und Uhrzeit mit anderem Inhalt ist ein lokaler Konflikt', async () => {
  const { session, storage } = context()
  await session.change(title('Original'))
  const altered = session.revision!
  altered.data.settings.issuer.name = 'Extern'
  const raw = JSON.stringify(altered)
  storage.setItem(STORAGE_KEY, raw)
  await assert.rejects(session.change(title('Veraltet')), StorageConflict)
  assert.equal(storage.getItem(STORAGE_KEY), raw)
})

test('P03: zwei Sitzungen und parallele Schreibbefehle liefern genau einen Gewinner', async () => {
  const { session, storage, lock } = context()
  const other = new StorageSession({ storage, lock })
  const result = await Promise.allSettled([session.change(title('A')), other.change(title('B'))])
  assert.equal(result.filter((item) => item.status === 'fulfilled').length, 1)
  assert.equal(result.filter((item) => item.status === 'rejected').length, 1)
  const initial = loadState(storage)
  assert.ok(initial.status === 'ready')
  assert.equal(initial.envelope?.revision, 1)
})

for (const key of ['write', STORAGE_KEY, PREVIOUS_STORAGE_KEY])
  test(`P03: Quota bei ${key} bestätigt nichts, erhält letzten Stand und erlaubt Wiederholung`, async () => {
    const { storage, session } = context()
    await session.change(title('Vorher'))
    const original = storage.getItem(STORAGE_KEY)
    storage.fail = key
    await assert.rejects(session.change(title('Nachher')), /Speicherplatz/)
    assert.equal(storage.getItem(STORAGE_KEY), original)
    assert.equal(session.state.settings.issuer.name, 'Vorher')
    storage.fail = null
    await session.change(title('Nachher'))
    assert.equal(storage.getItem(PREVIOUS_STORAGE_KEY), original)
    assert.equal(session.state.settings.issuer.name, 'Nachher')
  })

test('P03: Security beim Lesen und fehlende Sperren bleiben geschlossen', async () => {
  const storage = memoryStorage()
  storage.fail = 'read'
  const session = new StorageSession({ storage, lock: sharedLock() })
  assert.equal(session.initial.status, 'recovery')
  await assert.rejects(session.change(title('Verboten')), /Speicherzugriff/)
  storage.fail = null
  const noLocks = new StorageSession({
    storage,
    lock: async () => {
      throw new Error('Web Locks fehlen')
    },
  })
  await assert.rejects(noLocks.change(title('Verboten')), /Web Locks/)
  assert.equal(storage.entries.size, 0)
})

test('P03: Recovery schützt Rohdaten bis zur bestätigten Wiederherstellung und lädt den neuen Stand', async () => {
  const storage = memoryStorage()
  const corrupt = '{Original\r\nkaputt'
  storage.setItem(STORAGE_KEY, corrupt)
  const session = new StorageSession({ storage, lock: sharedLock() })
  assert.equal(session.initial.status === 'recovery' && session.initial.rawData, corrupt)
  await assert.rejects(session.change(title('Unbestätigt')), /Rohdaten/)
  const backup = serializeBackup(title('Wiederhergestellt')(emptyState()))
  await session.restore(backup)
  assert.equal(storage.getItem(PREVIOUS_STORAGE_KEY), null)
  const reloaded = new StorageSession({ storage, lock: sharedLock() })
  assert.equal(reloaded.state.settings.issuer.name, 'Wiederhergestellt')
  assert.equal(reloaded.initial.status, 'ready')
  assert.equal(inspectImport(reloaded.export()).ok, true)
})

test('Neue und alte Speichergeneration bleiben beim Start, Schreiben, Import und Reset getrennt', async () => {
  const storage = memoryStorage()
  const oldBackup = JSON.stringify({ ...emptyState(), schemaVersion: 15 }) + '\r\n'
  const oldKeys = new Map([
    ['gitarrenrechnungen-state-v2', 'älterer Bestand'],
    ['riffrechnung-state-v4', oldBackup],
    ['riffrechnung-state-v4-previous', 'alter Vorgänger'],
    ['riffrechnung-state-v4-legacy-original', 'alter Schutzwert'],
    ['riffrechnung-v4-last-export-at', '2026-09-01T00:00:00.000Z'],
    ['riffrechnung-theme-hint', 'dark'],
  ])
  for (const [key, value] of oldKeys) storage.setItem(key, value)
  const session = new StorageSession({ storage, lock: sharedLock() })
  assert.equal(session.initial.status, 'ready')
  assert.deepEqual(session.state.invoices, [])
  assert.equal(storage.getItem(STORAGE_KEY), null)
  await assert.rejects(session.restore(oldBackup), /kein unterstütztes Backup-Format/)
  assert.deepEqual(storage.entries, oldKeys)
  await session.change(title('Neuer Arbeitsbereich'))
  storage.setItem('riffrechnung-state-v4', 'alter Tab speichert')
  oldKeys.set('riffrechnung-state-v4', 'alter Tab speichert')
  await session.change(title('Unabhängiger neuer Stand'))
  await session.resetAllLocalData()
  assert.deepEqual(storage.entries, oldKeys)
})

test('P03: Wiederherstellen alter Revision erzeugt neue Revision und bewahrt bekannte Reservierungen', async () => {
  const { session, storage } = context()
  await session.change(title('Alt'))
  const old = session.export()
  await session.change((state) => ({
    ...title('Neu')(state),
    counters: { '2026:a': 50 },
    voidedInvoiceNumbers: [
      {
        number: '2026-a-0049',
        sequence: 49,
        year: 2026,
        invoiceDate: '2026-08-15',
        deletedAt: '2026-08-16T10:00:00.000Z',
        reason: 'deleted',
        amount: 50,
        recipient: 'Synthetisch',
      },
    ],
  }))
  const before = session.revision!
  await session.restore(old)
  assert.equal(session.revision?.revision, 3)
  assert.equal(session.state.counters['2026:a'], 50)
  assert.equal(session.state.voidedInvoiceNumbers[0].number, '2026-a-0049')
  assert.ok(await descendsFrom(session.revision!, before))
  const raw = storage.getItem(STORAGE_KEY)
  const reloaded = new StorageSession({ storage, lock: sharedLock() })
  assert.equal(storage.getItem(STORAGE_KEY), raw)
  assert.deepEqual(reloaded.state, session.state)
  await reloaded.restore(old)
  assert.equal(reloaded.revision?.revision, 4)
  assert.equal(reloaded.state.voidedInvoiceNumbers.length, 1)
})

test('P03: unbekannte neuere lokale/Dateiformate werden niemals überschrieben', async () => {
  for (const raw of ['{"storageVersion":6}', '{"schemaVersion":99}']) {
    const { storage } = context()
    storage.setItem(STORAGE_KEY, raw)
    const session = new StorageSession({ storage, lock: sharedLock() })
    await assert.rejects(session.restore(serializeBackup(emptyState())), /schreibgeschützt/)
    assert.equal(storage.getItem(STORAGE_KEY), raw)
  }
})

test('P03: fehlerhafte Revisionsfolgen werden bereits beim Import abgewiesen', () => {
  const storage = memoryStorage()
  const e = seedState(emptyState(), storage)
  assert.throws(() => validateEnvelope({ ...e, revision: Number.MAX_SAFE_INTEGER + 1 }))
  assert.throws(() =>
    validateEnvelope({ ...e, ancestors: [{ commitId: e.commitId, revision: 1, fingerprint: 'a'.repeat(64) }] }),
  )
  assert.equal(canonical({ b: 1, a: 2 }), canonical({ a: 2, b: 1 }))
})

test('P03: Wiederherstellungsfehler erhält auch eine ältere gültige lokale Kopie', async () => {
  const { storage, session } = context()
  await session.change(title('Gültiger Vorgänger'))
  await session.change(title('Später beschädigt'))
  const previous = storage.getItem(PREVIOUS_STORAGE_KEY)
  storage.setItem(STORAGE_KEY, '{beschädigt')
  const recovery = new StorageSession({ storage, lock: sharedLock() })
  assert.equal(recovery.previousRaw(), previous)
  storage.fail = STORAGE_KEY
  await assert.rejects(recovery.restore(serializeBackup(emptyState())), /Speicherplatz/)
  assert.equal(storage.getItem(PREVIOUS_STORAGE_KEY), previous)
  assert.equal(storage.getItem(STORAGE_KEY), '{beschädigt')
  storage.fail = null
  await recovery.restore(previous!)
  assert.equal(recovery.state.settings.issuer.name, 'Gültiger Vorgänger')
  assert.equal(storage.getItem(PREVIOUS_STORAGE_KEY), previous)
})

test('P03: Security beim Schreiben bestätigt nichts und lässt Wiederholung zu', async () => {
  const { storage, session } = context()
  await session.change(title('Bestätigt'))
  const before = storage.getItem(STORAGE_KEY)
  storage.fail = 'security-write'
  await assert.rejects(session.change(title('Noch nicht gespeichert')), { name: 'SecurityError' })
  assert.equal(storage.getItem(STORAGE_KEY), before)
  assert.equal(session.state.settings.issuer.name, 'Bestätigt')
  storage.fail = null
  await session.change(title('Noch nicht gespeichert'))
  assert.equal(new StorageSession({ storage, lock: sharedLock() }).state.settings.issuer.name, 'Noch nicht gespeichert')
})
