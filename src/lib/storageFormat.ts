export const STORAGE_VERSION = 5
export const BACKUP_SCHEMA_VERSION = 16

export const STORAGE_KEY = `riffrechnung-state-v${STORAGE_VERSION}`
export const PREVIOUS_STORAGE_KEY = `${STORAGE_KEY}-previous`
export const LAST_BACKUP_AT_KEY = `riffrechnung-v${STORAGE_VERSION}-last-export-at`
export const THEME_HINT_KEY = `riffrechnung-v${STORAGE_VERSION}-theme-hint`
export const STATE_WRITE_LOCK = `riffrechnung-write-v${STORAGE_VERSION}`
