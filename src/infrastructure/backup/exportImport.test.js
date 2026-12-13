/**
 * Export and import tests.
 *
 * Rationale: sync replicates damage faithfully, so snapshots are the only
 * real defence against a bad migration or an accidental mass delete. That
 * makes restore a data-loss path in both directions — an import that drops
 * rows loses history, and one that resurrects tombstones un-deletes things
 * the practitioner removed on purpose.
 */
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDatabase } from '../db/db.js'
import { createRepositories } from '../db/repositories.js'
import {
  applyImport,
  dailyTotalsToCsv,
  entriesToCsv,
  exportSnapshot,
  parseSnapshot,
  planImport,
  snapshotToJson,
} from './exportImport.js'

let db
let repos
let counter = 0

beforeEach(() => {
  db = createDatabase(`ngondro-backup-${Date.now()}-${counter++}`)
  repos = createRepositories(db)
})

afterEach(async () => {
  await db.delete()
})

async function seed() {
  const practice = await repos.practices.create({
    name: 'Prostrations & Refuge',
    unit: 'prostrations',
    targetCount: 111111,
    status: 'active',
    startedOn: '2025-01-01',
  })
  await repos.entries.create({ practiceId: practice.id, practiceDate: '2025-01-05', count: 108 })
  await repos.entries.create({
    practiceId: practice.id,
    practiceDate: '2025-01-06',
    count: 216,
    note: 'morning',
  })
  await repos.goals.create({ practiceId: practice.id, targetDate: '2026-01-01' })
  return practice
}

describe('exportSnapshot', () => {
  /** Every table, verbatim, so a restore is a restore and not a summary. */
  it('captures every table with a schema version', async () => {
    await seed()
    const snapshot = await exportSnapshot(db)
    expect(snapshot.app).toBe('ngondro-tracker')
    expect(snapshot.schemaVersion).toBe(1)
    expect(snapshot.practices).toHaveLength(1)
    expect(snapshot.entries).toHaveLength(2)
    expect(snapshot.goals).toHaveLength(1)
  })

  /**
   * Tombstones are included. A backup that dropped them would resurrect every
   * deleted row on restore, which is exactly the damage backups exist to undo.
   */
  it('includes tombstones', async () => {
    const practice = await seed()
    const [entry] = await repos.entries.listByPractice(practice.id)
    await repos.entries.remove(entry.id)

    const snapshot = await exportSnapshot(db)
    expect(snapshot.entries).toHaveLength(2)
    expect(snapshot.entries.filter((row) => row.deletedAt)).toHaveLength(1)
  })

  /**
   * The backup folder handle must never travel in a snapshot.
   *
   * A directory handle is structured-cloneable, so Dexie stores it happily,
   * but it is not JSON — it serialises to a plain `{ name, kind }` with none
   * of its methods. Restored onto any device that object is truthy, so
   * Settings would report a folder is configured while every write to it
   * silently failed. A backup that looks healthy and is not is worse than
   * having none at all.
   */
  it('excludes the backup folder handle and other device-local settings', async () => {
    await repos.settings.set('dayStartHour', 6)
    await repos.settings.set('persistGranted', true)
    await repos.settings.set('backupDirHandle', { name: 'Backups', kind: 'directory' })

    const snapshot = await exportSnapshot(db)
    const keys = snapshot.settings.map((row) => row.key)
    expect(keys).toContain('dayStartHour')
    expect(keys).not.toContain('backupDirHandle')
    expect(keys).not.toContain('persistGranted')
  })

  /** A snapshot taken before that was fixed still must not restore one. */
  it('refuses to restore a backup folder handle from an older snapshot', async () => {
    await seed()
    const snapshot = await exportSnapshot(db)
    snapshot.settings.push({
      key: 'backupDirHandle',
      value: { name: 'Backups', kind: 'directory' },
    })

    const restored = createDatabase(`ngondro-restore-${Date.now()}-${counter++}`)
    await applyImport(restored, snapshot)
    expect(await restored.settings.get('backupDirHandle')).toBe(undefined)
    await restored.delete()
  })

  /** `syncState` describes this device, not the practice record. */
  it('excludes device-local sync state', async () => {
    await repos.syncState.setMany({ lastSyncedSeq: 42, token: 'secret' })
    const snapshot = await exportSnapshot(db)
    expect(snapshot.syncState).toBe(undefined)
    expect(snapshotToJson(snapshot)).not.toContain('secret')
  })
})

describe('parseSnapshot', () => {
  /** Malformed and foreign files are rejected with something readable. */
  it('rejects files that are not backups', () => {
    expect(() => parseSnapshot('{ not json')).toThrow(/valid JSON/)
    expect(() => parseSnapshot('{"app":"something-else"}')).toThrow(/not produced by/)
    expect(() => parseSnapshot('{"app":"ngondro-tracker"}')).toThrow(/schema version/)
  })

  /** A backup from a future version is refused rather than half-applied. */
  it('refuses a newer schema version', () => {
    expect(() => parseSnapshot('{"app":"ngondro-tracker","schemaVersion":99}')).toThrow(
      /newer version/,
    )
  })

  /** A well-formed backup round-trips. */
  it('accepts its own output', async () => {
    await seed()
    const snapshot = await exportSnapshot(db)
    expect(parseSnapshot(snapshotToJson(snapshot)).entries).toHaveLength(2)
  })
})

describe('import', () => {
  /**
   * The specification case: importing a file that has already been applied
   * changes nothing. It falls out of reusing the sync merge — identical rows
   * tie, and a tie goes to local.
   */
  it('is a no-op when re-importing a file already applied', async () => {
    await seed()
    const snapshot = await exportSnapshot(db)
    const before = await exportSnapshot(db)

    const plan = await planImport(db, snapshot)
    expect(plan.added).toHaveLength(0)
    expect(plan.updated).toHaveLength(0)
    expect(plan.conflicts).toHaveLength(0)
    expect(plan.unchanged).toHaveLength(4)

    const result = await applyImport(db, snapshot)
    expect(result.applied).toMatchObject({ added: 0, updated: 0, overwritten: 0 })

    const after = await exportSnapshot(db)
    expect(after.practices).toEqual(before.practices)
    expect(after.entries).toEqual(before.entries)
    expect(after.goals).toEqual(before.goals)
  })

  /** Importing into an empty database restores everything. */
  it('restores into an empty database', async () => {
    await seed()
    const snapshot = await exportSnapshot(db)

    const restored = createDatabase(`ngondro-restore-${Date.now()}-${counter++}`)
    const restoredRepos = createRepositories(restored)
    const result = await applyImport(restored, snapshot)

    expect(result.applied.added).toBe(4)
    expect(await restoredRepos.practices.all()).toHaveLength(1)
    expect(await restoredRepos.entries.listAll()).toHaveLength(2)

    // Restored rows are dirty so a paired device re-pushes them rather than
    // assuming the server already has them.
    expect((await restored.practices.toArray())[0].dirty).toBe(1)
    await restored.delete()
  })

  /** A newer row in the backup supersedes an older local one. */
  it('applies rows the backup has newer', async () => {
    const practice = await seed()
    const snapshot = await exportSnapshot(db)
    snapshot.practices[0] = {
      ...snapshot.practices[0],
      name: 'Renamed in the backup',
      updatedAt: '2099-01-01T00:00:00.000Z',
    }

    const result = await applyImport(db, snapshot)
    expect(result.applied.updated).toBe(1)
    expect((await repos.practices.get(practice.id)).name).toBe('Renamed in the backup')
  })

  /**
   * A row that local is ahead of is reported rather than silently discarded
   * or silently applied. Nothing is dropped without the practitioner seeing it.
   */
  it('reports rows local is ahead of instead of dropping them', async () => {
    const practice = await seed()
    const snapshot = await exportSnapshot(db)
    await repos.practices.update(practice.id, { name: 'Changed after the backup' })

    const plan = await planImport(db, snapshot)
    expect(plan.conflicts).toHaveLength(1)
    expect(plan.conflicts[0]).toMatchObject({
      table: 'practices',
      id: practice.id,
      resolution: 'keep-local',
    })

    // The default keeps local...
    await applyImport(db, snapshot)
    expect((await repos.practices.get(practice.id)).name).toBe('Changed after the backup')

    // ...and 'replace' is an explicit choice, not a default.
    await applyImport(db, snapshot, { strategy: 'replace' })
    expect((await repos.practices.get(practice.id)).name).toBe('Prostrations & Refuge')
  })

  /**
   * Delete-wins applies to imports exactly as it does to pulls, so an old
   * backup cannot resurrect a row deleted since.
   */
  it('does not resurrect a row deleted since the backup was taken', async () => {
    const practice = await seed()
    const snapshot = await exportSnapshot(db)
    await repos.practices.remove(practice.id)

    await applyImport(db, snapshot)
    expect(await repos.practices.get(practice.id)).toBe(null)
    expect(await repos.entries.listAll()).toEqual([])
  })

  /**
   * Restoring after an accidental delete is the disaster §8 exists for, so
   * 'replace' has to be able to bring rows back — delete-wins governs
   * concurrent merges, where nobody chose, and a restore is somebody choosing.
   * What must not happen is it happening unannounced, so the plan counts it.
   */
  it('counts what a replace would bring back, and only replace brings it back', async () => {
    const practice = await seed()
    const snapshot = await exportSnapshot(db)
    await repos.practices.remove(practice.id)

    const plan = await planImport(db, snapshot)
    // The practice and its two entries and goal were all tombstoned.
    expect(plan.resurrects).toBe(4)
    expect(plan.conflicts.every((item) => item.resurrects)).toBe(true)

    // The default leaves the deletion standing...
    await applyImport(db, snapshot)
    expect(await repos.practices.all()).toEqual([])

    // ...and only the explicit choice undoes it.
    await applyImport(db, snapshot, { strategy: 'replace' })
    expect(await repos.practices.all()).toHaveLength(1)
    expect(await repos.entries.listAll()).toHaveLength(2)
  })

  /**
   * The server accepts a restored row over its own deletion only if the row
   * still carries the number this device last saw for it. The number in the
   * backup is older, and the time in it is older than the deletion.
   */
  it('keeps the number this device holds, and the time now, on a chosen row', async () => {
    const practice = await seed()
    const snapshot = await exportSnapshot(db)
    await repos.practices.remove(practice.id)
    await db.practices.update(practice.id, { serverSeq: 9, dirty: 0 })
    const before = new Date().toISOString()

    await applyImport(db, snapshot, { strategy: 'replace' })

    const restored = await db.practices.get(practice.id)
    expect(restored).toMatchObject({ deletedAt: null, serverSeq: 9, dirty: 1 })
    expect(restored.updatedAt >= before).toBe(true)
  })

  /** The same when the backup wins by being newer rather than by choice. */
  it('keeps the number on a row the backup has newer', async () => {
    const practice = await seed()
    const snapshot = await exportSnapshot(db)
    snapshot.practices[0] = {
      ...snapshot.practices[0],
      updatedAt: '2099-01-01T00:00:00.000Z',
      serverSeq: 2,
    }
    await db.practices.update(practice.id, { serverSeq: 9, dirty: 0 })

    await applyImport(db, snapshot)
    expect(await db.practices.get(practice.id)).toMatchObject({ serverSeq: 9, dirty: 1 })
  })

  /** A number saved by another device says nothing about what this one saw. */
  it('drops the saved number on a row new to this device', async () => {
    await seed()
    const snapshot = await exportSnapshot(db)
    for (const row of snapshot.entries) row.serverSeq = 41

    const restored = createDatabase(`ngondro-restore-${Date.now()}-${counter++}`)
    await applyImport(restored, snapshot)
    expect((await restored.entries.toArray()).map((row) => row.serverSeq)).toEqual([null, null])
    await restored.delete()
  })

  /** A backup reading slots in among the ones here, and moves their counts. */
  it('recalculates clicker counts around an imported reading', async () => {
    const practice = await repos.practices.create({ name: 'Prostrations' })
    const reading = (practiceDate, meterReading) =>
      repos.entries.create({
        practiceId: practice.id,
        practiceDate,
        inputMode: 'meter',
        inputValue: meterReading,
        meterReading,
      })
    await reading('2025-01-01', 100)
    const middle = await reading('2025-01-02', 150)
    const snapshot = await exportSnapshot(db)
    await db.entries.delete(middle.id)
    const last = await reading('2025-01-03', 170)
    expect(last.count).toBe(70)

    await applyImport(db, snapshot)
    const counts = (await repos.entries.listByPractice(practice.id)).map((row) => row.count)
    expect(counts).toEqual([0, 50, 20])
  })

  /** An ordinary conflict is not a resurrection and is not counted as one. */
  it('does not count an ordinary newer-here row as a resurrection', async () => {
    const practice = await seed()
    const snapshot = await exportSnapshot(db)
    await repos.practices.update(practice.id, { name: 'Changed after the backup' })

    const plan = await planImport(db, snapshot)
    expect(plan.conflicts).toHaveLength(1)
    expect(plan.resurrects).toBe(0)
  })

  /** ...and a backup containing a tombstone applies the deletion. */
  it('applies a deletion recorded in the backup', async () => {
    const practice = await seed()
    await repos.practices.remove(practice.id)
    const snapshot = await exportSnapshot(db)

    const restored = createDatabase(`ngondro-restore-${Date.now()}-${counter++}`)
    const restoredRepos = createRepositories(restored)
    await applyImport(restored, snapshot)

    expect(await restoredRepos.practices.all()).toEqual([])
    expect(await restored.practices.count()).toBe(1)
    await restored.delete()
  })
})

describe('CSV', () => {
  /** Raw counts, in the practice's own unit. */
  it('exports entries with their counts', async () => {
    const practice = await seed()
    const entries = await repos.entries.listAll()
    const csv = entriesToCsv(entries, [practice])

    expect(csv.split('\n')[0]).toContain('practice,practiceDate,count,unit')
    expect(csv).toContain('Prostrations & Refuge,2025-01-05,108,prostrations')
  })

  /** Tombstones never appear in a CSV — it is a view, not a backup. */
  it('omits deleted entries', async () => {
    const practice = await seed()
    const [entry] = await repos.entries.listByPractice(practice.id)
    await repos.entries.remove(entry.id)

    const csv = entriesToCsv(await db.entries.toArray(), [practice])
    expect(csv.split('\n')).toHaveLength(2)
  })

  /**
   * A note beginning with `=` is a formula to a spreadsheet. Prefixing it
   * keeps a CSV from executing anything when it is opened.
   */
  it('neutralises spreadsheet formulas in free text', async () => {
    const practice = await seed()
    await repos.entries.create({
      practiceId: practice.id,
      practiceDate: '2025-01-07',
      count: 100,
      note: '=SUM(A1:A9)',
    })
    const csv = entriesToCsv(await repos.entries.listAll(), [practice])
    expect(csv).toContain("'=SUM(A1:A9)")
  })

  /** Quotes and commas in a note survive the round trip. */
  it('escapes quotes and commas', async () => {
    const practice = await seed()
    await repos.entries.create({
      practiceId: practice.id,
      practiceDate: '2025-01-08',
      count: 100,
      note: 'said "one, two"',
    })
    const csv = entriesToCsv(await repos.entries.listAll(), [practice])
    expect(csv).toContain('"said ""one, two"""')
  })

  /** The combined export is one column per practice plus a total. */
  it('exports combined daily totals', async () => {
    const practice = await seed()
    const csv = dailyTotalsToCsv(await repos.entries.listAll(), [practice])
    expect(csv.split('\n')[0]).toBe('date,Prostrations & Refuge,total')
    expect(csv).toContain('2025-01-06,216,216')
  })
})

describe('daily totals with timed practices', () => {
  const counted = { id: 'c', name: 'Prostrations', kind: 'counted', unit: 'prostrations' }
  const timed = { id: 't', name: 'Level 1', kind: 'timed', unit: 'minutes' }
  const entry = (practiceId, count) => ({ practiceId, practiceDate: '2025-01-06', count })

  /** 108 prostrations and 90 minutes add up to nothing meaningful. */
  it('never adds minutes to counts', () => {
    const csv = dailyTotalsToCsv([entry('c', 108), entry('t', 90)], [counted, timed])
    const [header, row] = csv.split('\n')
    expect(header).toBe('date,Prostrations,Level 1 (minutes),total (counts),total (minutes)')
    expect(row).toBe('2025-01-06,108,90,108,90')
  })

  it('totals only minutes when every practice is timed', () => {
    const csv = dailyTotalsToCsv([entry('t', 90)], [timed])
    expect(csv).toBe('date,Level 1 (minutes),total (minutes)\n2025-01-06,90,90')
  })
})
