/**
 * Export, import and CSV.
 *
 * Sync is not backup. Sync faithfully replicates whatever happened, including
 * a bad migration, a tombstone bug or an accidental mass delete — and once
 * that propagates, every device agrees on the damage. Periodic snapshots that
 * nothing can write back over are the only defence.
 *
 * Snapshots include tombstones. A backup that dropped them would resurrect
 * every deleted row on restore, which is the failure mode this whole section
 * exists to avoid.
 */

import { ALL_TABLES, EXPORT_SCHEMA_VERSION, REPLICATED_TABLES } from '../db/db.js'
import { isTimed } from '../../domain/amounts.js'
import { mergeRecord } from '../../domain/merge.js'
import { recalculateMeterCounts } from '../db/meterChain.js'
import { nowInstant } from '../db/record.js'

export const EXPORT_APP = 'ngondro-tracker'

/**
 * Settings that describe this device rather than the practice record, and
 * must not travel in a snapshot.
 *
 * `backupDirHandle` is the dangerous one. A directory handle is
 * structured-cloneable, so Dexie stores it happily, but it is not JSON — it
 * serialises to a plain `{ name, kind }` with none of its methods. Restored
 * onto any device, that object is truthy, so Settings would report a backup
 * folder is configured while every write to it silently failed. A backup that
 * looks healthy and is not is worse than none.
 */
export const DEVICE_LOCAL_SETTINGS = Object.freeze(['backupDirHandle', 'persistGranted'])

/**
 * Every table, verbatim, tombstones included.
 *
 * `syncState` is deliberately absent: it describes this device, not the
 * practice record, and restoring one device's watermark onto another would
 * make it skip everything the server already holds.
 */
export async function exportSnapshot(db) {
  const snapshot = {
    app: EXPORT_APP,
    schemaVersion: EXPORT_SCHEMA_VERSION,
    exportedAt: nowInstant(),
  }
  for (const table of ALL_TABLES) {
    const rows = await db[table].toArray()
    snapshot[table] =
      table === 'settings' ? rows.filter((row) => !DEVICE_LOCAL_SETTINGS.includes(row.key)) : rows
  }
  snapshot.counts = Object.fromEntries(ALL_TABLES.map((table) => [table, snapshot[table].length]))
  return snapshot
}

export function snapshotToJson(snapshot) {
  return JSON.stringify(snapshot, null, 2)
}

export function suggestedFilename(snapshot, extension = 'json') {
  const stamp = (snapshot.exportedAt || nowInstant()).slice(0, 19).replace(/[:T]/g, '-')
  return `ngondro-backup-${stamp}.${extension}`
}

export function parseSnapshot(text) {
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error('That file is not valid JSON.')
  }
  if (!parsed || typeof parsed !== 'object') throw new Error('That file does not contain a backup.')
  if (parsed.app !== EXPORT_APP)
    throw new Error('That backup was not produced by this application.')
  if (typeof parsed.schemaVersion !== 'number')
    throw new Error('That backup has no schema version.')
  if (parsed.schemaVersion > EXPORT_SCHEMA_VERSION) {
    throw new Error(
      `That backup is from a newer version of the application (schema ${parsed.schemaVersion}).`,
    )
  }
  return parsed
}

/**
 * Work out what an import would do, without doing it.
 *
 * Rows are reconciled with the same `mergeRecord` that settles two devices
 * changing one row apart: newer wins, a delete beats an edit, and re-importing
 * a file that is already applied changes nothing. Anything where
 * local and imported genuinely differ is reported rather than resolved
 * silently — nothing is dropped without the practitioner seeing it.
 */
export async function planImport(db, snapshot) {
  const plan = { added: [], updated: [], unchanged: [], conflicts: [], settings: 0 }

  for (const table of REPLICATED_TABLES) {
    const rows = Array.isArray(snapshot[table]) ? snapshot[table] : []
    if (!rows.length) continue

    const locals = await db[table].bulkGet(rows.map((row) => row.id))
    rows.forEach((imported, index) => {
      const local = locals[index] || null
      if (!local) {
        plan.added.push({ table, id: imported.id, imported })
        return
      }
      const winner = mergeRecord(local, imported)
      if (winner === local) {
        // Either identical, or local is genuinely ahead of the backup.
        if (local.updatedAt === imported.updatedAt && local.deletedAt === imported.deletedAt) {
          plan.unchanged.push({ table, id: imported.id })
        } else {
          plan.conflicts.push({
            table,
            id: imported.id,
            local,
            imported,
            resolution: 'keep-local',
            // Taking the backup's version here would bring back a row deleted
            // since it was taken. That is the whole point of a restore after
            // an accidental delete — §8 exists for exactly that — but it is
            // not something to do to someone without saying so first.
            resurrects: Boolean(local.deletedAt) && !imported.deletedAt,
          })
        }
        return
      }
      plan.updated.push({ table, id: imported.id, imported, local })
    })
  }

  plan.resurrects = plan.conflicts.filter((item) => item.resurrects).length
  plan.settings = Array.isArray(snapshot.settings) ? snapshot.settings.length : 0
  plan.total =
    plan.added.length + plan.updated.length + plan.unchanged.length + plan.conflicts.length
  return plan
}

/**
 * Apply an import.
 *
 * `strategy` decides only what happens to rows the merge would have kept
 * local — everything else follows the merge rules:
 *   'merge'   keep local where it is ahead of the backup (the default)
 *   'replace' take the backup's version even where local is newer
 *
 * 'replace' deliberately restores rows deleted since the backup was taken.
 * That is not a hole in the delete-wins rule — delete-wins governs concurrent
 * *merges*, where nobody chose. A restore is somebody choosing, and undoing an
 * accidental mass delete is the disaster §8 exists to defend against, so the
 * capability has to be here. `plan.resurrects` counts them so the caller can
 * say what is about to come back before it does.
 *
 * Written rows are marked dirty so they are sent to the server. What number
 * they carry decides how it receives them:
 *
 * - A backup row that replaces one held here keeps the number *this device*
 *   last saw for it, so it counts as an edit of that version. That is how a
 *   restore undoes a deletion that had already synced.
 * - It takes the current time only where somebody chose it over a row that was
 *   ahead of it. One that is merely newer than the copy here keeps its own
 *   time: this device may be behind, and an edit it has not pulled yet can be
 *   later than the backup.
 * - A row new to this device drops the number saved in the backup, which says
 *   what some device once saw and nothing about what this one has.
 */
export async function applyImport(
  db,
  snapshot,
  { strategy = 'merge', includeSettings = true } = {},
) {
  const applied = { added: 0, updated: 0, overwritten: 0, settings: 0 }
  const now = nowInstant()

  const addRow = ({ imported }) => ({ ...imported, serverSeq: null, dirty: 1 })
  const replaceRow = ({ imported, local }) => ({
    ...imported,
    serverSeq: local.serverSeq ?? null,
    dirty: 1,
  })
  const chooseRow = (item) => ({ ...replaceRow(item), updatedAt: now })

  return db.transaction('rw', db.practices, db.entries, db.goals, db.settings, async () => {
    // Planned again in here: a sync since the plan was shown may have changed
    // the rows, or the numbers they carry.
    const plan = await planImport(db, snapshot)
    const overwritten = strategy === 'replace' ? plan.conflicts : []

    for (const table of REPLICATED_TABLES) {
      const inTable = (items) => items.filter((item) => item.table === table)
      const writes = [
        ...inTable(plan.added).map(addRow),
        ...inTable(plan.updated).map(replaceRow),
        ...inTable(overwritten).map(chooseRow),
      ]
      if (writes.length) await db[table].bulkPut(writes)
    }
    applied.added = plan.added.length
    applied.updated = plan.updated.length
    applied.overwritten = overwritten.length

    const entries = [...plan.added, ...plan.updated, ...overwritten].filter(
      (item) => item.table === 'entries',
    )
    await recalculateMeterCounts(
      db,
      entries.flatMap(({ imported, local }) => [imported.practiceId, local?.practiceId]),
    )

    if (includeSettings && Array.isArray(snapshot.settings)) {
      // Also filtered on the way in, so a snapshot taken before this was
      // fixed cannot restore a dead directory handle.
      const restorable = snapshot.settings.filter((row) => !DEVICE_LOCAL_SETTINGS.includes(row.key))
      await db.settings.bulkPut(restorable)
      applied.settings = restorable.length
    }

    return { plan, applied }
  })
}

/* ------------------------------------------------------------------- CSV */

const CSV_COLUMNS = [
  'practice',
  'practiceDate',
  'count',
  'unit',
  'durationMinutes',
  'inputMode',
  'inputValue',
  'meterReading',
  'kind',
  'sessionLabel',
  'note',
  'occurredAt',
  'createdAt',
]

function csvCell(value) {
  if (value === null || value === undefined) return ''
  const text = String(value)
  // A leading =, +, - or @ makes a spreadsheet treat the cell as a formula.
  const guarded = /^[=+\-@]/.test(text) ? `'${text}` : text
  return /[",\n\r]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded
}

/** Entries as CSV, for one practice or for all of them. */
export function entriesToCsv(entries, practices) {
  const byId = new Map(practices.map((practice) => [practice.id, practice]))
  const lines = [CSV_COLUMNS.join(',')]

  for (const entry of entries) {
    if (entry.deletedAt) continue
    const practice = byId.get(entry.practiceId)
    lines.push(
      [
        practice?.name || entry.practiceId,
        entry.practiceDate,
        entry.count,
        practice?.unit || '',
        entry.durationMinutes,
        entry.inputMode,
        entry.inputValue,
        entry.meterReading,
        entry.kind,
        entry.sessionLabel,
        entry.note,
        entry.occurredAt,
        entry.createdAt,
      ]
        .map(csvCell)
        .join(','),
    )
  }

  return lines.join('\n')
}

/**
 * Whole days across every practice, for spreadsheet work.
 *
 * Counts and minutes are different things, so each kind gets a total of its
 * own and a timed practice's heading says it is in minutes.
 */
export function dailyTotalsToCsv(entries, practices) {
  const heading = (practice) => (isTimed(practice) ? `${practice.name} (minutes)` : practice.name)
  const byDate = new Map()
  const byId = new Map(practices.map((practice) => [practice.id, practice]))

  for (const entry of entries) {
    if (entry.deletedAt) continue
    const practice = byId.get(entry.practiceId)
    if (!practice) continue
    if (!byDate.has(entry.practiceDate)) byDate.set(entry.practiceDate, new Map())
    const day = byDate.get(entry.practiceDate)
    day.set(practice.id, (day.get(practice.id) || 0) + entry.count)
  }

  const hasTimed = practices.some(isTimed)
  const hasCounted = practices.some((practice) => !isTimed(practice))
  const totals = []
  if (hasCounted || !hasTimed) {
    totals.push({ label: hasTimed ? 'total (counts)' : 'total', timed: false })
  }
  if (hasTimed) totals.push({ label: 'total (minutes)', timed: true })

  const header = [...practices.map(heading), ...totals.map((total) => total.label)]
  const lines = [['date', ...header].map(csvCell).join(',')]
  for (const date of [...byDate.keys()].sort()) {
    const day = byDate.get(date)
    const values = practices.map((practice) => day.get(practice.id) || 0)
    const sums = totals.map((total) =>
      practices.reduce(
        (sum, practice, index) => (isTimed(practice) === total.timed ? sum + values[index] : sum),
        0,
      ),
    )
    lines.push([date, ...values, ...sums].map(csvCell).join(','))
  }
  return lines.join('\n')
}
