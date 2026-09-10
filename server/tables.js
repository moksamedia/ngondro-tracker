/**
 * The replicated row shapes, as the single source of truth for what crosses
 * the wire.
 *
 * An explicit column allowlist per table does two jobs: it keeps a garbled or
 * hostile payload from reaching the SQL, and it makes the round trip lossless
 * in both directions — a field added to the client without being added here
 * fails visibly in a test rather than being dropped silently at 3am.
 */

export const TABLES = Object.freeze({
  practices: Object.freeze([
    'id',
    'name',
    'description',
    'kind',
    'unit',
    'targetCount',
    'targetMinutes',
    'malaSize',
    'openingBalance',
    'color',
    'sortOrder',
    'status',
    'startedOn',
    'completedOn',
    'createdAt',
    'updatedAt',
    'deletedAt',
  ]),
  entries: Object.freeze([
    'id',
    'practiceId',
    'count',
    'practiceDate',
    'occurredAt',
    'durationMinutes',
    'inputMode',
    'inputValue',
    'meterReading',
    'kind',
    'note',
    'sessionLabel',
    'createdAt',
    'updatedAt',
    'deletedAt',
  ]),
  goals: Object.freeze([
    'id',
    'practiceId',
    'targetDate',
    'targetCount',
    'rationale',
    'active',
    'supersededAt',
    'createdAt',
    'updatedAt',
    'deletedAt',
  ]),
})

export const TABLE_NAMES = Object.freeze(Object.keys(TABLES))

/** Reduce an incoming row to known columns, with nothing undefined. */
export function sanitiseRow(table, row) {
  const columns = TABLES[table]
  if (!columns) return null
  if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !row.id) return null

  const clean = {}
  for (const column of columns) {
    const value = row[column]
    clean[column] = value === undefined ? null : value
  }
  if (!clean.updatedAt) return null
  if (!clean.createdAt) clean.createdAt = clean.updatedAt
  return clean
}

/** Shape a stored row for the wire, mapping `seq` onto the client's field. */
export function toWireRow(table, row) {
  const clean = sanitiseRow(table, row)
  if (!clean) return null
  return { ...clean, serverSeq: row.seq ?? null, dirty: 0 }
}
