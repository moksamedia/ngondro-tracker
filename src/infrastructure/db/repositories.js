/**
 * Repositories.
 *
 * Every read here filters tombstones, and nothing outside this file is
 * allowed to reach for a Dexie table directly. Writes go through the stamping
 * helpers in `record.js`, so a row cannot be created, edited or deleted
 * without its sync fields being maintained.
 *
 * `createRepositories(db)` takes the database rather than importing the
 * singleton, so tests — and the two-device convergence simulation — can stand
 * up independent instances.
 */

import { applyMeterChain, orderEntriesChronologically } from '../../domain/counting.js'
import { isLive, live, nowInstant, stampNew, stampTombstone, stampUpdate } from './record.js'

export const DEFAULT_SETTINGS = Object.freeze({
  dayStartHour: 4,
  defaultTargetCount: 111111,
  weekStart: 'monday',
  theme: 'auto',
  recentWindowDays: 30,
  ewmaHalfLifeDays: 21,
  restDayAllowance: 0,
  timeZone: null,
  lastBackupAt: null,
  persistGranted: null,
  onboarded: false,
})

export const DEFAULT_SYNC_STATE = Object.freeze({
  lastSyncedSeq: 0,
  lastSyncAt: null,
  lastSyncError: null,
  lastSupersede: null,
  deviceId: null,
  token: null,
  serverUrl: '',
  enabled: false,
})

/* ------------------------------------------------------------------ practices */

export function createPracticesRepo(db) {
  async function all() {
    return live(await db.practices.toArray()).sort(bySortOrder)
  }

  async function get(id) {
    const record = await db.practices.get(id)
    return isLive(record) ? record : null
  }

  async function listByStatus(...statuses) {
    const wanted = new Set(statuses.flat())
    return (await all()).filter((practice) => wanted.has(practice.status))
  }

  async function create(input) {
    const existing = await db.practices.toArray()
    const record = stampNew({
      name: '',
      description: '',
      kind: 'counted',
      unit: 'repetitions',
      targetCount: null,
      targetMinutes: null,
      openingBalance: 0,
      color: '#A3543D',
      sortOrder: existing.length,
      status: 'planned',
      startedOn: null,
      completedOn: null,
      ...input,
    })
    await db.practices.put(record)
    return record
  }

  /**
   * `kind` is fixed at creation. Every amount is a bare number read by it, and
   * a backup or another device may hold amounts this one has never seen, so
   * there is no moment at which changing it is known to be safe.
   */
  async function update(id, changes) {
    const record = await db.practices.get(id)
    if (!record) throw new Error(`Practice ${id} not found`)
    if ('kind' in changes && changes.kind !== (record.kind || 'counted')) {
      throw new Error(`How practice ${id} is measured cannot be changed`)
    }
    const next = stampUpdate(record, changes)
    await db.practices.put(next)
    return next
  }

  /**
   * Deleting a practice cascades by tombstoning its entries and goals
   * individually, each with its own `updatedAt`, so the deletion replicates
   * row by row rather than depending on the receiving client to re-derive
   * the cascade from the parent.
   */
  async function remove(id) {
    const now = nowInstant()
    return db.transaction('rw', db.practices, db.entries, db.goals, async () => {
      const record = await db.practices.get(id)
      if (!record) return { practice: null, entries: 0, goals: 0 }

      await db.practices.put(stampTombstone(record, now))

      const entries = live(await db.entries.where('practiceId').equals(id).toArray())
      await db.entries.bulkPut(entries.map((entry) => stampTombstone(entry, now)))

      const goals = live(await db.goals.where('practiceId').equals(id).toArray())
      await db.goals.bulkPut(goals.map((goal) => stampTombstone(goal, now)))

      return { practice: id, entries: entries.length, goals: goals.length }
    })
  }

  /** Reordering writes every moved row, since `sortOrder` replicates too. */
  async function reorder(orderedIds) {
    const now = nowInstant()
    const records = live(await db.practices.bulkGet(orderedIds))
    const updated = records
      .map((record, index) =>
        record.sortOrder === index ? null : stampUpdate(record, { sortOrder: index }, now),
      )
      .filter(Boolean)
    if (updated.length) await db.practices.bulkPut(updated)
    return updated.length
  }

  return { all, get, listByStatus, create, update, remove, reorder }
}

function bySortOrder(a, b) {
  if (a.sortOrder !== b.sortOrder) return (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
  return String(a.name).localeCompare(String(b.name))
}

/* -------------------------------------------------------------------- entries */

export function createEntriesRepo(db) {
  async function listByPractice(practiceId) {
    const rows = await db.entries.where('practiceId').equals(practiceId).toArray()
    return orderEntriesChronologically(live(rows))
  }

  async function listAll() {
    return orderEntriesChronologically(live(await db.entries.toArray()))
  }

  async function listByDate(practiceDate) {
    return live(await db.entries.where('practiceDate').equals(practiceDate).toArray())
  }

  async function listInRange(from, to) {
    return orderEntriesChronologically(
      live(await db.entries.where('practiceDate').between(from, to, true, true).toArray()),
    )
  }

  async function get(id) {
    const record = await db.entries.get(id)
    return isLive(record) ? record : null
  }

  async function create(input) {
    if (!input.practiceId) throw new Error('entry requires a practiceId')
    if (!input.practiceDate) throw new Error('entry requires a practiceDate')
    const record = stampNew({
      count: 0,
      occurredAt: null,
      durationMinutes: null,
      inputMode: 'count',
      inputValue: 0,
      meterReading: null,
      kind: 'accumulation',
      note: '',
      sessionLabel: null,
      ...input,
    })
    await db.entries.put(record)
    await reconcileMeterChain(record.practiceId)
    return (await db.entries.get(record.id)) || record
  }

  async function update(id, changes) {
    const record = await db.entries.get(id)
    if (!record) throw new Error(`Entry ${id} not found`)
    const next = stampUpdate(record, changes)
    await db.entries.put(next)
    await reconcileMeterChain(next.practiceId)
    return (await db.entries.get(id)) || next
  }

  async function remove(id) {
    const record = await db.entries.get(id)
    if (!record) return null
    const next = stampTombstone(record)
    await db.entries.put(next)
    await reconcileMeterChain(next.practiceId)
    return next
  }

  /**
   * Deltas are canonical and the reading is retained only for auditing, so
   * inserting, editing or deleting a meter entry invalidates every reading
   * after it. Rather than patching neighbours, the whole chain is recomputed
   * and only genuinely changed rows are written — a full recompute cannot
   * drift the way an incremental patch can, and for one practitioner the list
   * is small enough that the cost does not matter.
   *
   * Rows whose count changes are marked dirty, because their count changed
   * and that has to replicate.
   */
  async function reconcileMeterChain(practiceId) {
    const rows = live(await db.entries.where('practiceId').equals(practiceId).toArray())
    if (!rows.some((row) => row.inputMode === 'meter')) return 0

    const now = nowInstant()
    const corrected = applyMeterChain(rows)
    const changed = corrected.filter((row, index) => row.count !== rows[index].count)
    if (changed.length) {
      await db.entries.bulkPut(changed.map((row) => ({ ...row, updatedAt: now, dirty: 1 })))
    }
    return changed.length
  }

  return {
    listByPractice,
    listAll,
    listByDate,
    listInRange,
    get,
    create,
    update,
    remove,
    reconcileMeterChain,
  }
}

/* ---------------------------------------------------------------------- goals */

/**
 * Goals are a history, not a single mutable row. Revising a target date
 * supersedes the previous goal rather than overwriting it, so "I originally
 * aimed for June and moved it to September" stays visible.
 */
export function createGoalsRepo(db) {
  async function listByPractice(practiceId) {
    const rows = live(await db.goals.where('practiceId').equals(practiceId).toArray())
    return rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  }

  async function activeFor(practiceId) {
    return (await listByPractice(practiceId)).find((goal) => goal.active === 1) || null
  }

  async function allActive() {
    const rows = live(await db.goals.toArray())
    return rows.filter((goal) => goal.active === 1)
  }

  /** Creating a goal supersedes whatever was active for that practice. */
  async function create(input) {
    if (!input.practiceId) throw new Error('goal requires a practiceId')
    const now = nowInstant()
    return db.transaction('rw', db.goals, async () => {
      const previous = live(
        await db.goals.where('practiceId').equals(input.practiceId).toArray(),
      ).filter((goal) => goal.active === 1)
      if (previous.length) {
        await db.goals.bulkPut(
          previous.map((goal) => stampUpdate(goal, { active: 0, supersededAt: now }, now)),
        )
      }
      const record = stampNew(
        {
          targetDate: null,
          targetCount: null,
          rationale: '',
          active: 1,
          supersededAt: null,
          ...input,
        },
        now,
      )
      await db.goals.put(record)
      return record
    })
  }

  async function remove(id) {
    const record = await db.goals.get(id)
    if (!record) return null
    const next = stampTombstone(record)
    await db.goals.put(next)
    return next
  }

  return { listByPractice, activeFor, allActive, create, remove }
}

/* ------------------------------------------------------------ settings & sync */

export function createSettingsRepo(db) {
  async function all() {
    const rows = await db.settings.toArray()
    const stored = Object.fromEntries(rows.map((row) => [row.key, row.value]))
    return { ...DEFAULT_SETTINGS, ...stored }
  }

  async function get(key) {
    const row = await db.settings.get(key)
    return row ? row.value : DEFAULT_SETTINGS[key]
  }

  async function set(key, value) {
    await db.settings.put({ key, value })
    return value
  }

  async function setMany(values) {
    await db.settings.bulkPut(Object.entries(values).map(([key, value]) => ({ key, value })))
    return all()
  }

  return { all, get, set, setMany, defaults: DEFAULT_SETTINGS }
}

/** Local only. `syncState` never replicates — it describes this device. */
export function createSyncStateRepo(db) {
  async function all() {
    const rows = await db.syncState.toArray()
    return { ...DEFAULT_SYNC_STATE, ...Object.fromEntries(rows.map((row) => [row.key, row.value])) }
  }

  async function get(key) {
    const row = await db.syncState.get(key)
    return row ? row.value : DEFAULT_SYNC_STATE[key]
  }

  async function set(key, value) {
    await db.syncState.put({ key, value })
    return value
  }

  async function setMany(values) {
    await db.syncState.bulkPut(Object.entries(values).map(([key, value]) => ({ key, value })))
    return all()
  }

  return { all, get, set, setMany, defaults: DEFAULT_SYNC_STATE }
}

/* ------------------------------------------------------------------- assembly */

export function createRepositories(db) {
  return {
    db,
    practices: createPracticesRepo(db),
    entries: createEntriesRepo(db),
    goals: createGoalsRepo(db),
    settings: createSettingsRepo(db),
    syncState: createSyncStateRepo(db),
  }
}
