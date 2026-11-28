import type { AppState } from '../types'
import { validateEnvelope, type StorageEnvelope } from './envelope'
import { backupObject, backupTimestamp, knownKeys, validateBackupState } from './validation'
import { BACKUP_SCHEMA_VERSION, STORAGE_VERSION } from './storageFormat'
import { commandResult, requireSuccess, type CommandResult } from './result'

export interface ImportPreview {
  rawData: string
  state: AppState
  envelope: StorageEnvelope | null
}

export function inspectImport(rawData: string): CommandResult<ImportPreview> {
  return commandResult(() => {
    let value: unknown
    try {
      value = JSON.parse(rawData.replace(/^\uFEFF/u, ''))
    } catch {
      throw new Error('Die Backup-Datei enthält kein gültiges JSON.')
    }
    const root = backupObject(value, 'Backup')
    if (
      root.schemaVersion !== BACKUP_SCHEMA_VERSION ||
      ('storageVersion' in root && root.storageVersion !== STORAGE_VERSION)
    ) {
      throw new Error(
        'Die Datei hat kein unterstütztes Backup-Format. Verwende eine Sicherung aus diesem RiffRechnung-Arbeitsbereich.',
      )
    }

    if ('storageVersion' in root) {
      validateEnvelope(root)
      return { rawData, state: root.data, envelope: root }
    }
    if ('data' in root) {
      knownKeys(root, 'Backup', 'app exportedAt schemaVersion data')
      if (root.app !== 'riffrechnung') throw new Error('Die Datei ist kein RiffRechnung-Backup.')
      backupTimestamp(root.exportedAt, 'exportedAt')
      validateBackupState(root.data)
      return { rawData, state: root.data, envelope: null }
    }
    validateBackupState(root)
    return { rawData, state: root, envelope: null }
  })
}

export function inspectImportBytes(bytes: Uint8Array): CommandResult<ImportPreview> {
  try {
    return inspectImport(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes))
  } catch {
    return {
      ok: false,
      errors: [
        {
          code: 'INVALID_ENCODING',
          message: 'Die Datei enthält kein gültiges UTF-8.',
        },
      ],
    }
  }
}

export function parseBackup(text: string): AppState {
  return requireSuccess(inspectImport(text)).state
}
