/**
 * The faults found in the September sync, each as two devices and a server.
 *
 * Rationale: every one of these lost or duplicated practice data while the
 * cycle reported success, and none of them shows on a single device. They are
 * kept apart from `syncClient.test.js` because they describe what the person
 * using two devices sees, not how the client works. See `docs/SYNC_PLAN.md`.
 */
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createSyncHarness,
  meterInput,
  practiceInput,
  quickenOverwrites,
  snapshot,
} from '../../test/syncHarness.js'
import { applyImport, exportSnapshot } from '../backup/exportImport.js'
import { stampNew } from '../db/record.js'

let harness
let a
let b
let practice

/** Two paired devices that already agree on one practice. */
beforeEach(async () => {
  harness = createSyncHarness()
  a = await harness.createDevice('a')
  b = await harness.createDevice('b')
  practice = await a.repos.practices.create(practiceInput())
  await settle()
})

afterEach(async () => {
  vi.useRealTimers()
  await harness.close()
})

/** Sync both devices until neither has anything left to tell the other. */
async function settle() {
  for (const device of [a, b, a, b]) expect((await device.client.cycle()).ok).toBe(true)
}

const addEntry = (device, overrides = {}) =>
  device.repos.entries.create({
    practiceId: practice.id,
    practiceDate: '2025-01-05',
    count: 108,
    ...overrides,
  })

const total = async (device) =>
  (await device.repos.entries.listByPractice(practice.id)).reduce((sum, row) => sum + row.count, 0)

const notice = async (device) => (await device.repos.syncState.all()).lastSupersede

/** Run `work` with this device's clock set to a given time. */
async function atTime(instant, work) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(instant))
  try {
    return await work()
  } finally {
    vi.useRealTimers()
  }
}

const DAY_MS = 24 * 60 * 60 * 1000

describe('sending the same rows twice', () => {
  /**
   * The server stored the rows but its answer never arrived, so the device
   * sends them again. Reporting that as a conflict tells the practitioner
   * changes were replaced when nothing was.
   */
  it('shows no notice after a retry that follows a lost response', async () => {
    const dropped = harness.clientOver(a, async (url, init) => {
      const response = await harness.serverFetch(url, init)
      if (init?.method === 'POST') throw new Error('connection reset')
      return response
    })
    for (let count = 1; count <= 5; count += 1) await addEntry(a, { count })
    expect((await dropped.cycle()).ok).toBe(false)
    expect(await a.client.pendingCount()).toBe(5)

    const retry = await a.client.cycle()
    expect(retry.push).toMatchObject({ applied: 5, conflicts: 0 })
    expect(await notice(a)).toBe(null)

    await settle()
    expect(await total(b)).toBe(15)
  })

  /** "Re-send everything" offers rows the server already has, by design. */
  it('shows no notice after "Re-send everything"', async () => {
    await addEntry(a)
    await a.repos.goals.create({ practiceId: practice.id, targetDate: '2026-01-01' })
    await settle()

    for (const device of [a, b]) {
      await device.client.resetSyncMarkers()
      expect((await device.client.cycle()).push).toMatchObject({ applied: 3, conflicts: 0 })
      expect(await notice(device)).toBe(null)
    }
  })

  /**
   * The same with clicker entries, whose counts each device works out for
   * itself: the server can hold a count that is out of date on every device.
   */
  it('shows no notice when the rows sent again include clicker readings', async () => {
    await a.repos.entries.create(meterInput(practice.id, '2025-01-01', 100))
    await settle()
    await a.repos.entries.create(meterInput(practice.id, '2025-01-02', 150))
    await b.repos.entries.create(meterInput(practice.id, '2025-01-03', 170))
    await settle()

    for (const device of [a, b]) {
      await device.client.resetSyncMarkers()
      await device.client.cycle()
      expect(await notice(device)).toBe(null)
    }
  })

  /**
   * Settings tells people to re-send everything after restoring a backup. The
   * restored row must not lose the number that lets it undo its own deletion.
   */
  it('does not undo a restore that has not been sent yet', async () => {
    const entry = await addEntry(a)
    await settle()
    const backup = await exportSnapshot(a.db)
    await a.repos.entries.remove(entry.id)
    await settle()

    await applyImport(a.db, backup, { strategy: 'replace' })
    await a.client.resetSyncMarkers()
    await settle()
    expect((await b.repos.entries.get(entry.id)).count).toBe(108)
  })
})

describe('more rows than one push can carry', () => {
  /** The old limit refused these while the cycle reported success. */
  it('delivers 5,001 unsent rows to the other device', { timeout: 60_000 }, async () => {
    await quickenOverwrites(a)
    await a.db.entries.bulkPut(
      Array.from({ length: 5001 }, (_, index) =>
        stampNew({
          practiceId: practice.id,
          practiceDate: '2025-01-05',
          count: 1,
          inputMode: 'count',
          inputValue: 1,
          kind: 'accumulation',
          note: '',
          sessionLabel: `row ${index}`,
        }),
      ),
    )

    expect((await a.client.cycle()).ok).toBe(true)
    expect(await a.client.pendingCount()).toBe(0)
    expect((await b.client.cycle()).ok).toBe(true)
    expect(await total(b)).toBe(5001)
  })
})

describe('clicker readings logged on two devices', () => {
  /**
   * Baseline 100, then 150 on one device and 170 on the other. The clicker
   * moved by 70 in all. Each device first counts its own reading from 100, so
   * adding the two up gives 120.
   */
  it('come to the same, true total on both', async () => {
    await a.repos.entries.create(meterInput(practice.id, '2025-01-01', 100))
    await settle()

    await a.repos.entries.create(meterInput(practice.id, '2025-01-02', 150))
    await b.repos.entries.create(meterInput(practice.id, '2025-01-03', 170))
    await settle()

    expect(await total(a)).toBe(70)
    expect(await total(b)).toBe(70)
    expect(await snapshot(a)).toEqual(await snapshot(b))
  })

  /** A recalculated count is not a change, or the two would never go quiet. */
  it('leave nothing to send once both have synced', async () => {
    await a.repos.entries.create(meterInput(practice.id, '2025-01-03', 170))
    await settle()
    await b.repos.entries.create(meterInput(practice.id, '2025-01-01', 100))
    expect(await b.client.pendingCount()).toBe(1)
    await settle()

    expect(await a.client.pendingCount()).toBe(0)
    expect(await b.client.pendingCount()).toBe(0)
    expect(await total(a)).toBe(70)
    expect(await total(b)).toBe(70)
  })

  /** An entry taken back by the server's version moves the counts after it. */
  it('are counted again when one device loses a conflict', async () => {
    await a.repos.entries.create(meterInput(practice.id, '2025-01-01', 100))
    const middle = await a.repos.entries.create(meterInput(practice.id, '2025-01-02', 150))
    await a.repos.entries.create(meterInput(practice.id, '2025-01-03', 170))
    await settle()

    await b.repos.entries.update(middle.id, { meterReading: 160, inputValue: 160 })
    await a.repos.entries.remove(middle.id)
    await a.client.cycle()
    expect((await b.client.cycle()).push.conflicts).toBe(1)

    const counts = (await b.repos.entries.listByPractice(practice.id)).map((row) => row.count)
    expect(counts).toEqual([0, 70])
  })
})

describe('an entry restored from a backup', () => {
  /** It used to come back and then vanish at the next sync. */
  it('survives the next sync and reaches the other device', async () => {
    const entry = await addEntry(a)
    await settle()
    const backup = await exportSnapshot(a.db)
    await a.repos.entries.remove(entry.id)
    await settle()
    expect(await b.repos.entries.get(entry.id)).toBe(null)

    await applyImport(a.db, backup, { strategy: 'replace' })
    await settle()

    expect((await a.repos.entries.get(entry.id)).count).toBe(108)
    expect((await b.repos.entries.get(entry.id)).count).toBe(108)
    expect(await notice(a)).toBe(null)
  })

  /** Restoring on the device that did not do the deleting works the same. */
  it('can be restored on the device that only heard about the deletion', async () => {
    const entry = await addEntry(a)
    await settle()
    const backup = await exportSnapshot(b.db)
    await a.repos.entries.remove(entry.id)
    await settle()

    await applyImport(b.db, backup, { strategy: 'replace' })
    await settle()

    expect((await a.repos.entries.get(entry.id)).count).toBe(108)
    expect((await b.repos.entries.get(entry.id)).count).toBe(108)
  })
})

describe('a backup imported on a device that is behind', () => {
  /**
   * The backup is newer than this device's copy but older than an edit it has
   * not pulled. Nobody chose the backup over that edit, so the edit stands.
   */
  it('does not beat a later edit from the other device', async () => {
    const tick = () => new Promise((resolve) => setTimeout(resolve, 5))
    const entry = await addEntry(a, { count: 100 })
    await settle()
    await tick()
    await b.repos.entries.update(entry.id, { count: 200 })
    const backup = await exportSnapshot(b.db)
    await tick()
    await b.repos.entries.update(entry.id, { count: 300 })
    await b.client.cycle()

    expect((await applyImport(a.db, backup)).applied.updated).toBe(1)
    await settle()

    expect((await a.repos.entries.get(entry.id)).count).toBe(300)
    expect((await b.repos.entries.get(entry.id)).count).toBe(300)
    expect(await notice(a)).toMatchObject({ count: 1 })
  })
})

describe('a device with a slow clock', () => {
  /** Nobody else touched the row, so there is nothing for a clock to settle. */
  it('keeps its edit, and the other device takes it', async () => {
    const entry = await addEntry(a, { count: 100 })
    await settle()

    await atTime(Date.now() - DAY_MS, () => b.repos.entries.update(entry.id, { count: 300 }))
    await settle()

    expect((await a.repos.entries.get(entry.id)).count).toBe(300)
    expect((await b.repos.entries.get(entry.id)).count).toBe(300)
    expect(await notice(b)).toBe(null)
  })

  /**
   * The row is sent, then edited again before the answer arrives. The device
   * learns the new number all the same, so the second edit is still judged as
   * following from the first and not as a rival to it.
   */
  it('keeps an edit made while the first was on its way', async () => {
    const entry = await addEntry(a, { count: 100 })
    await settle()
    const yesterday = Date.now() - DAY_MS

    await b.repos.entries.update(entry.id, { count: 200 })
    const editing = harness.clientOver(b, async (url, init) => {
      const response = await harness.serverFetch(url, init)
      if (init?.method === 'POST') {
        await atTime(yesterday, () => b.repos.entries.update(entry.id, { count: 300 }))
      }
      return response
    })
    expect((await editing.cycle()).push.deferred).toBe(1)
    await settle()

    expect((await a.repos.entries.get(entry.id)).count).toBe(300)
    expect((await b.repos.entries.get(entry.id)).count).toBe(300)
  })
})

describe('a goal set on two devices', () => {
  const active = async (device) => ({
    current: (await device.repos.goals.activeFor(practice.id))?.targetDate,
    all: (await device.repos.goals.allActive()).map((goal) => goal.targetDate),
    history: (await device.repos.goals.listByPractice(practice.id)).map((goal) => goal.active),
  })

  /** Device A's goal is the later of the two. */
  async function setApart() {
    const now = Date.now()
    const set = (device, instant, targetDate) =>
      atTime(instant, () => device.repos.goals.create({ practiceId: practice.id, targetDate }))
    const later = await set(a, now - 1000, '2026-06-01')
    await set(b, now - 2000, '2026-09-01')
    await settle()
    return later
  }

  /** The one set last is the goal; the other reads as history. */
  it('leaves one active goal, the same on both', async () => {
    await setApart()

    const expected = { current: '2026-06-01', all: ['2026-06-01'], history: [1, 0] }
    expect(await active(a)).toEqual(expected)
    expect(await active(b)).toEqual(expected)
  })

  /** Deleting the goal must not bring back the one it replaced. */
  it('leaves none on either once the goal is deleted', async () => {
    const goal = await setApart()
    await b.repos.goals.remove(goal.id)
    await settle()

    const expected = { current: undefined, all: [], history: [0] }
    expect(await active(a)).toEqual(expected)
    expect(await active(b)).toEqual(expected)
    expect(await notice(a)).toBe(null)
    expect(await notice(b)).toBe(null)
  })
})

describe('a server restored to an earlier time', () => {
  /**
   * The devices still believe everything was sent. Without noticing, the gap
   * on the server is never refilled.
   */
  it('is refilled from the devices', async () => {
    await addEntry(a, { count: 1 })
    await settle()
    await addEntry(b, { count: 2 })
    await settle()

    harness.emptyServer()
    await settle()

    expect((await harness.pullRaw()).entries.map((row) => row.count).sort()).toEqual([1, 2])
    expect(await total(a)).toBe(3)
    expect(await total(b)).toBe(3)
    expect(await notice(a)).toBe(null)
    expect(await notice(b)).toBe(null)
  })

  /**
   * The check has to come before the push. Numbers are handed out again after
   * a restore, so a row's old number can equal the new number of a different
   * version of it, and the push would be accepted as if it had seen that one.
   */
  it('does not mistake a reissued number for a version it has seen', async () => {
    const entry = await addEntry(a, { count: 1 })
    await settle()
    const seen = (await b.db.entries.get(entry.id)).serverSeq
    const later = Date.now() + 2000
    await addEntry(a, { count: 10 })
    await settle()

    harness.emptyServer()
    // Device A refills the server, and its newer version of the entry lands on
    // the number device B last saw for the older one.
    await a.client.cycle()
    while ((await harness.pullRaw()).seq < seen - 1) {
      await a.repos.practices.update(practice.id, { description: `${Math.random()}` })
      await a.client.cycle()
    }
    await atTime(later, () => a.repos.entries.update(entry.id, { count: 5 }))
    await a.client.cycle()
    expect((await a.db.entries.get(entry.id)).serverSeq).toBe(seen)

    await b.repos.entries.update(entry.id, { count: 9 })
    await settle()
    expect((await a.repos.entries.get(entry.id)).count).toBe(5)
    expect((await b.repos.entries.get(entry.id)).count).toBe(5)
  })

  /**
   * Restored in the middle of a cycle, after the check. Taking the lower
   * number as the watermark would leave the next check with nothing to notice.
   */
  it('is still noticed next time if it happens during a sync', async () => {
    const before = await b.repos.syncState.get('lastSyncedSeq')
    const interrupted = harness.clientOver(b, (url, init) => {
      if (url.includes('since=')) harness.emptyServer()
      return harness.serverFetch(url, init)
    })
    expect((await interrupted.cycle()).ok).toBe(false)
    expect(await b.repos.syncState.get('lastSyncedSeq')).toBe(before)

    await b.client.cycle()
    expect((await harness.pullRaw()).practices).toHaveLength(1)
  })
})
