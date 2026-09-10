/**
 * The Dexie instance and its schema versions.
 *
 * The client is the working copy: every read and write in the application
 * goes here and returns immediately. The server (see `infrastructure/sync`)
 * is a replication target, never a dependency of the running UI.
 *
 * `createDatabase` takes a name so tests — and the two-device sync
 * simulation in particular — can stand up independent databases side by side.
 */

import Dexie from 'dexie'

export const DB_NAME = 'ngondro'

/** Bumped whenever the export/import envelope shape changes, not per Dexie version. */
export const EXPORT_SCHEMA_VERSION = 1

/** Tables whose rows replicate. `settings` and `syncState` are local only. */
export const REPLICATED_TABLES = Object.freeze(['practices', 'entries', 'goals'])

/** Every table, in the order an import should restore them. */
export const ALL_TABLES = Object.freeze([...REPLICATED_TABLES, 'settings'])

export function createDatabase(name = DB_NAME) {
  const db = new Dexie(name)

  // The sync fields from the specification are present from version 1. They
  // are not optional and they are not added later: retrofitting `deletedAt`
  // onto a table that has already been hard-deleting rows means the
  // deletions are simply gone, with nothing left to replicate.
  db.version(1).stores({
    practices: 'id, sortOrder, status, dirty',
    entries: 'id, practiceId, practiceDate, [practiceId+practiceDate], createdAt, dirty',
    goals: 'id, practiceId, active, dirty',
    settings: 'key',
    syncState: 'key',
  })

  return db
}

export const db = createDatabase()
