/**
 * Repository tests.
 *
 * Rationale: the specification puts the tombstone filter in the repository
 * layer rather than at the call site, precisely so that no future query can
 * forget it. That is a claim about *every* read path, not the one that
 * happened to be written first — so these tests check each one. The cascade
 * test guards the other half: a deleted practice has to replicate row by row,
 * because the receiving device cannot re-derive a cascade it never saw.
 */
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDatabase } from './db.js'
import { createRepositories, DEFAULT_SETTINGS } from './repositories.js'

let db
let repos
let counter = 0

beforeEach(() => {
  db = createDatabase(`ngondro-test-${Date.now()}-${counter++}`)
  repos = createRepositories(db)
})

afterEach(async () => {
  await db.delete()
})

const practiceInput = (overrides = {}) => ({
  name: 'Prostrations & Refuge',
  unit: 'prostrations',
  targetCount: 111111,
  status: 'active',
  startedOn: '2025-01-01',
  ...overrides,
})

describe('sync fields', () => {
  /** Every replicated row carries the §3 fields from the moment it exists. */
  it('stamps a new practice with all sync fields', async () => {
    const practice = await repos.practices.create(practiceInput())
    expect(practice.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(practice.createdAt).toBeTypeOf('string')
    expect(practice.updatedAt).toBeTypeOf('string')
    expect(practice.deletedAt).toBe(null)
    expect(practice.serverSeq).toBe(null)
    expect(practice.dirty).toBe(1)
  })

  /** A local write bumps `updatedAt` and re-dirties the row. */
  it('bumps updatedAt and marks dirty on update', async () => {
    const practice = await repos.practices.create(practiceInput())
    await db.practices.put({ ...practice, dirty: 0, serverSeq: 12 })

    const updated = await repos.practices.update(practice.id, { name: 'Refuge' })
    expect(updated.name).toBe('Refuge')
    expect(updated.dirty).toBe(1)
    expect(updated.serverSeq).toBe(12)
    expect(Date.parse(updated.updatedAt)).toBeGreaterThanOrEqual(Date.parse(practice.updatedAt))
  })

  /** `createdAt` is the audit trail and must survive every edit. */
  it('never rewrites createdAt', async () => {
    const practice = await repos.practices.create(practiceInput())
    const updated = await repos.practices.update(practice.id, { name: 'Changed' })
    expect(updated.createdAt).toBe(practice.createdAt)
  })

  /**
   * Amounts are bare numbers read by the practice's measure. A backup or a
   * second device may hold some this one has never seen, so no check made here
   * could say it is safe to change.
   */
  it('refuses to change how a practice is measured', async () => {
    const practice = await repos.practices.create(practiceInput({ kind: 'counted' }))
    await expect(repos.practices.update(practice.id, { kind: 'timed' })).rejects.toThrow('measured')
    expect((await repos.practices.get(practice.id)).kind).toBe('counted')

    // Saving the form sends the measure along unchanged, which is fine.
    const renamed = await repos.practices.update(practice.id, { kind: 'counted', name: 'Refuge' })
    expect(renamed.name).toBe('Refuge')
  })
})

describe('tombstones', () => {
  /** Deleting sets `deletedAt` rather than removing the row — the tombstone
   * is what replicates the deletion to other devices. */
  it('soft-deletes rather than removing the row', async () => {
    const practice = await repos.practices.create(practiceInput())
    await repos.practices.remove(practice.id)

    const raw = await db.practices.get(practice.id)
    expect(raw).toBeTruthy()
    expect(raw.deletedAt).toBeTypeOf('string')
    expect(raw.dirty).toBe(1)
  })

  /**
   * The claim under test: a tombstone removes the row from *every* repository
   * query, not just the one that fetched it. A filter that lives at the call
   * site passes the first of these and fails a later one months from now.
   */
  it('hides a tombstoned entry from every read path', async () => {
    const practice = await repos.practices.create(practiceInput())
    const entry = await repos.entries.create({
      practiceId: practice.id,
      practiceDate: '2025-01-05',
      count: 108,
    })

    expect(await repos.entries.listByPractice(practice.id)).toHaveLength(1)
    await repos.entries.remove(entry.id)

    expect(await repos.entries.get(entry.id)).toBe(null)
    expect(await repos.entries.listByPractice(practice.id)).toEqual([])
    expect(await repos.entries.listAll()).toEqual([])
    expect(await repos.entries.listByDate('2025-01-05')).toEqual([])
    expect(await repos.entries.listInRange('2024-01-01', '2026-01-01')).toEqual([])
  })

  /** Same claim for practices, across all of their read paths. */
  it('hides a tombstoned practice from every read path', async () => {
    const practice = await repos.practices.create(practiceInput())
    await repos.practices.remove(practice.id)

    expect(await repos.practices.get(practice.id)).toBe(null)
    expect(await repos.practices.all()).toEqual([])
    expect(await repos.practices.listByStatus('active')).toEqual([])
  })

  /** And for goals. */
  it('hides a tombstoned goal from every read path', async () => {
    const practice = await repos.practices.create(practiceInput())
    const goal = await repos.goals.create({ practiceId: practice.id, targetDate: '2026-01-01' })
    await repos.goals.remove(goal.id)

    expect(await repos.goals.listByPractice(practice.id)).toEqual([])
    expect(await repos.goals.activeFor(practice.id)).toBe(null)
    expect(await repos.goals.allActive()).toEqual([])
  })
})

describe('practice deletion cascade', () => {
  /**
   * Each child is tombstoned individually with its own `updatedAt`, so the
   * deletion replicates row by row. Sending only the parent would leave the
   * receiving device to re-derive a cascade from a rule it might not share.
   */
  it('tombstones entries and goals individually', async () => {
    const practice = await repos.practices.create(practiceInput())
    await repos.entries.create({ practiceId: practice.id, practiceDate: '2025-01-01', count: 108 })
    await repos.entries.create({ practiceId: practice.id, practiceDate: '2025-01-02', count: 216 })
    await repos.goals.create({ practiceId: practice.id, targetDate: '2026-01-01' })

    const result = await repos.practices.remove(practice.id)
    expect(result).toEqual({ practice: practice.id, entries: 2, goals: 1 })

    const rawEntries = await db.entries.where('practiceId').equals(practice.id).toArray()
    expect(rawEntries).toHaveLength(2)
    for (const entry of rawEntries) {
      expect(entry.deletedAt).toBeTypeOf('string')
      expect(entry.dirty).toBe(1)
    }

    const rawGoals = await db.goals.where('practiceId').equals(practice.id).toArray()
    expect(rawGoals[0].deletedAt).toBeTypeOf('string')
    expect(rawGoals[0].dirty).toBe(1)
  })

  /** A second delete is harmless — already-tombstoned children are skipped. */
  it('is idempotent', async () => {
    const practice = await repos.practices.create(practiceInput())
    await repos.entries.create({ practiceId: practice.id, practiceDate: '2025-01-01', count: 108 })

    await repos.practices.remove(practice.id)
    const second = await repos.practices.remove(practice.id)
    expect(second.entries).toBe(0)
  })
})

describe('meter chain reconciliation', () => {
  const meterEntry = (practiceId, practiceDate, meterReading) => ({
    practiceId,
    practiceDate,
    inputMode: 'meter',
    inputValue: meterReading,
    meterReading,
    count: 0,
  })

  /** The first reading sets a baseline; later ones become deltas. */
  it('derives deltas as readings are added', async () => {
    const practice = await repos.practices.create(practiceInput())
    await repos.entries.create(meterEntry(practice.id, '2025-01-01', 14300))
    await repos.entries.create(meterEntry(practice.id, '2025-01-02', 14600))
    await repos.entries.create(meterEntry(practice.id, '2025-01-03', 15000))

    const counts = (await repos.entries.listByPractice(practice.id)).map((entry) => entry.count)
    expect(counts).toEqual([0, 300, 400])
  })

  /**
   * The specification case, at the persistence layer: a back-dated reading
   * must reflow every delta after it. The corrected rows are not marked
   * unsent: each device works the counts out for itself, and sending them let
   * two devices overwrite each other's.
   */
  it('reflows downstream deltas when a reading is back-dated in', async () => {
    const practice = await repos.practices.create(practiceInput())
    await repos.entries.create(meterEntry(practice.id, '2025-01-01', 14300))
    const last = await repos.entries.create(meterEntry(practice.id, '2025-01-03', 15000))
    expect((await repos.entries.get(last.id)).count).toBe(700)

    // Clear the dirty flags as a successful sync would.
    await db.entries.toCollection().modify({ dirty: 0, serverSeq: 1 })

    await repos.entries.create(meterEntry(practice.id, '2025-01-02', 14600))

    const reflowed = await repos.entries.get(last.id)
    expect(reflowed.count).toBe(400)
    expect(reflowed.dirty).toBe(0)
    expect(reflowed.updatedAt).toBe(last.updatedAt)
  })

  /** Editing a reading reflows the chain too. */
  it('reflows when a reading is edited', async () => {
    const practice = await repos.practices.create(practiceInput())
    await repos.entries.create(meterEntry(practice.id, '2025-01-01', 14300))
    const middle = await repos.entries.create(meterEntry(practice.id, '2025-01-02', 14600))
    const last = await repos.entries.create(meterEntry(practice.id, '2025-01-03', 15000))

    await repos.entries.update(middle.id, { meterReading: 14800, inputValue: 14800 })

    expect((await repos.entries.get(middle.id)).count).toBe(500)
    expect((await repos.entries.get(last.id)).count).toBe(200)
  })

  /** Deleting a reading hands its counts to the next one in the chain. */
  it('reflows when a reading is deleted', async () => {
    const practice = await repos.practices.create(practiceInput())
    await repos.entries.create(meterEntry(practice.id, '2025-01-01', 14300))
    const middle = await repos.entries.create(meterEntry(practice.id, '2025-01-02', 14600))
    const last = await repos.entries.create(meterEntry(practice.id, '2025-01-03', 15000))

    await repos.entries.remove(middle.id)
    expect((await repos.entries.get(last.id)).count).toBe(700)
  })

  /** An entry moved to another practice is counted there, and no longer here. */
  it('reflows both practices when a reading moves between them', async () => {
    const from = await repos.practices.create(practiceInput())
    const to = await repos.practices.create(practiceInput({ name: 'Mandala' }))
    await repos.entries.create(meterEntry(from.id, '2025-01-01', 100))
    const moved = await repos.entries.create(meterEntry(from.id, '2025-01-02', 150))
    await repos.entries.create(meterEntry(from.id, '2025-01-03', 170))

    await repos.entries.update(moved.id, { practiceId: to.id })

    const counts = async (id) => (await repos.entries.listByPractice(id)).map((row) => row.count)
    expect(await counts(from.id)).toEqual([0, 70])
    expect(await counts(to.id)).toEqual([0])
  })

  /** A practice with no meter entries is untouched by the reconciliation. */
  it('leaves plain count entries alone', async () => {
    const practice = await repos.practices.create(practiceInput())
    const entry = await repos.entries.create({
      practiceId: practice.id,
      practiceDate: '2025-01-01',
      count: 540,
      inputMode: 'count',
      inputValue: 540,
    })
    expect((await repos.entries.get(entry.id)).count).toBe(540)
  })
})

describe('goals as history', () => {
  /**
   * Revising a target supersedes the previous goal rather than overwriting
   * it, so "I originally aimed for June and moved it to September" stays
   * visible in the record.
   */
  it('supersedes rather than overwrites', async () => {
    const practice = await repos.practices.create(practiceInput())
    const june = await repos.goals.create({
      practiceId: practice.id,
      targetDate: '2026-06-01',
      rationale: 'first plan',
    })
    const september = await repos.goals.create({
      practiceId: practice.id,
      targetDate: '2026-09-01',
      rationale: 'revised',
    })

    const history = await repos.goals.listByPractice(practice.id)
    expect(history).toHaveLength(2)

    const active = await repos.goals.activeFor(practice.id)
    expect(active.id).toBe(september.id)

    const superseded = history.find((goal) => goal.id === june.id)
    expect(superseded.active).toBe(0)
    expect(superseded.supersededAt).toBeTypeOf('string')
    expect(superseded.dirty).toBe(1)
  })

  /** History is newest first, so the detail page can show the current plan
   * without sorting at the call site. */
  it('returns history newest first', async () => {
    const practice = await repos.practices.create(practiceInput())
    // Fixed times: two goals made in the same millisecond have no order.
    await repos.goals.create({
      practiceId: practice.id,
      targetDate: '2026-06-01',
      createdAt: '2025-01-01T00:00:00.000Z',
    })
    await repos.goals.create({
      practiceId: practice.id,
      targetDate: '2026-09-01',
      createdAt: '2025-02-01T00:00:00.000Z',
    })
    const history = await repos.goals.listByPractice(practice.id)
    expect(history[0].targetDate).toBe('2026-09-01')
  })
})

describe('several goals marked active', () => {
  /** As a sync leaves them: each device superseded only the goals it knew. */
  const goal = (id, practiceId, createdAt, overrides = {}) => ({
    id,
    practiceId,
    targetDate: `goal ${id}`,
    targetCount: null,
    rationale: '',
    active: 1,
    supersededAt: null,
    createdAt,
    updatedAt: createdAt,
    deletedAt: null,
    serverSeq: 1,
    dirty: 0,
    ...overrides,
  })
  const JUNE = '2025-06-01T00:00:00.000Z'
  const JULY = '2025-07-01T00:00:00.000Z'

  /** Every read agrees on the newest; the rest read as superseded by it. */
  it('reads the one created last as the goal', async () => {
    await db.goals.bulkPut([goal('b', 'p1', JULY), goal('a', 'p1', JUNE), goal('c', 'p2', JUNE)])

    expect((await repos.goals.activeFor('p1')).id).toBe('b')
    expect((await repos.goals.allActive()).map((row) => row.id).sort()).toEqual(['b', 'c'])
    const [, older] = await repos.goals.listByPractice('p1')
    expect(older).toMatchObject({ id: 'a', active: 0, supersededAt: JULY })
  })

  /** Worked out on reading. Writing it back would be one more thing to sync. */
  it('does not change the stored rows', async () => {
    await db.goals.bulkPut([goal('a', 'p1', JUNE), goal('b', 'p1', JULY)])
    await repos.goals.listByPractice('p1')
    await repos.goals.allActive()
    expect(await db.goals.get('a')).toMatchObject({ active: 1, supersededAt: null, dirty: 0 })
  })

  /** A tie has to fall the same way on every device. */
  it('settles two goals created in the same instant by id', async () => {
    await db.goals.bulkPut([goal('b', 'p1', JUNE), goal('a', 'p1', JUNE)])
    expect((await repos.goals.activeFor('p1')).id).toBe('a')
  })

  /** The next goal set supersedes every one of them, for good. */
  it('supersedes them all when a new goal is set', async () => {
    await db.goals.bulkPut([goal('a', 'p1', JUNE), goal('b', 'p1', JULY)])
    await repos.goals.create({ practiceId: 'p1', targetDate: '2027-01-01' })
    const stored = await db.goals.where('practiceId').equals('p1').toArray()
    expect(stored.filter((row) => row.active === 1)).toHaveLength(1)
  })

  /**
   * On one device, deleting the goal leaves none: the goals before it were
   * superseded when it was set. Setting them apart must not change that.
   */
  it('leaves none active when the goal is deleted', async () => {
    await db.goals.bulkPut([goal('a', 'p1', JUNE), goal('b', 'p1', JULY), goal('c', 'p2', JUNE)])
    const [, before] = await repos.goals.listByPractice('p1')

    expect(await repos.goals.remove('b')).toMatchObject({ id: 'b', deletedAt: expect.any(String) })
    expect(await repos.goals.activeFor('p1')).toBe(null)
    expect(await db.goals.get('a')).toMatchObject({ active: 0, supersededAt: JULY, dirty: 1 })
    const [after] = await repos.goals.listByPractice('p1')
    expect(after.supersededAt).toBe(before.supersededAt)

    expect((await repos.goals.activeFor('p2')).id).toBe('c')
  })

  /** Tidying the history is not a change of plan. */
  it('keeps the goal when an older one is deleted', async () => {
    await db.goals.bulkPut([goal('a', 'p1', JUNE), goal('b', 'p1', JULY)])
    await repos.goals.remove('a')
    expect((await repos.goals.activeFor('p1')).id).toBe('b')
    expect(await db.goals.get('b')).toMatchObject({ active: 1, dirty: 0 })
  })
})

describe('practice ordering', () => {
  /** Practices list in their traditional sequence. */
  it('sorts by sortOrder', async () => {
    await repos.practices.create(practiceInput({ name: 'Guru Yoga', sortOrder: 3 }))
    await repos.practices.create(practiceInput({ name: 'Refuge', sortOrder: 0 }))
    await repos.practices.create(practiceInput({ name: 'Vajrasattva', sortOrder: 1 }))

    expect((await repos.practices.all()).map((practice) => practice.name)).toEqual([
      'Refuge',
      'Vajrasattva',
      'Guru Yoga',
    ])
  })

  /** Reordering rewrites `sortOrder`, which replicates like any other field. */
  it('rewrites sortOrder on reorder and dirties the moved rows', async () => {
    const a = await repos.practices.create(practiceInput({ name: 'A', sortOrder: 0 }))
    const b = await repos.practices.create(practiceInput({ name: 'B', sortOrder: 1 }))
    await db.practices.toCollection().modify({ dirty: 0 })

    const moved = await repos.practices.reorder([b.id, a.id])
    expect(moved).toBe(2)
    expect((await repos.practices.all()).map((practice) => practice.name)).toEqual(['B', 'A'])
    expect((await db.practices.get(b.id)).dirty).toBe(1)
  })

  /** Two drags in quick succession: the order last chosen is the one kept. */
  it('keeps the last order when two reorders overlap', async () => {
    const ids = []
    for (const [sortOrder, name] of ['A', 'B', 'C'].entries()) {
      ids.push((await repos.practices.create(practiceInput({ name, sortOrder }))).id)
    }
    const [a, b, c] = ids

    await Promise.all([repos.practices.reorder([b, c, a]), repos.practices.reorder([c, b, a])])
    expect((await repos.practices.all()).map(({ name }) => name)).toEqual(['C', 'B', 'A'])
  })
})

describe('settings', () => {
  /** Defaults come from the specification and apply before anything is written. */
  it('returns defaults for unset keys', async () => {
    const settings = await repos.settings.all()
    expect(settings.dayStartHour).toBe(4)
    expect(settings.defaultTargetCount).toBe(111111)
    expect(settings.recentWindowDays).toBe(30)
    expect(settings.ewmaHalfLifeDays).toBe(21)
    expect(settings).toMatchObject(DEFAULT_SETTINGS)
  })

  /** Stored values override defaults, and unset keys still fall back. */
  it('overlays stored values on the defaults', async () => {
    await repos.settings.set('dayStartHour', 6)
    const settings = await repos.settings.all()
    expect(settings.dayStartHour).toBe(6)
  })

  /** `syncState` is local only and never replicates. */
  it('keeps sync state separate from settings', async () => {
    await repos.syncState.setMany({ lastSyncedSeq: 42, deviceId: 'device-1' })
    const state = await repos.syncState.all()
    expect(state.lastSyncedSeq).toBe(42)
    expect(state.deviceId).toBe('device-1')
    expect(await repos.settings.get('lastSyncedSeq')).toBe(undefined)
  })
})
