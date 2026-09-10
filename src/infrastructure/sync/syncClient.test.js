/**
 * Sync client tests, driven end to end against the real Worker.
 *
 * Rationale: the merge rules are unit-tested in `domain/merge`, but the
 * failures that actually lose data live in the seams — a watermark that
 * advances past a merge that never committed, a pull that clobbers an
 * unsynced local write, a replayed response that double-applies. Each of
 * those is invisible in a single-device test, so these stand up two real
 * databases and a real server and make them converge.
 */
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../../../server/index.js'
import { createTestD1, createTestFetch } from '../../../server/testSupport.js'
import { createDatabase } from '../db/db.js'
import { createRepositories } from '../db/repositories.js'
import { createSyncClient } from './syncClient.js'

const TOKEN = 'test-token-0123456789'

let server
let serverFetch
let devices = []
let counter = 0

/** A device: its own database, repositories and sync client. */
async function createDevice(name) {
  const db = createDatabase(`ngondro-${name}-${Date.now()}-${counter++}`)
  const repos = createRepositories(db)
  const client = createSyncClient({ db, syncStateRepo: repos.syncState, fetchImpl: serverFetch })
  await repos.syncState.setMany({ serverUrl: '', token: TOKEN, enabled: true })
  const device = { name, db, repos, client }
  devices.push(device)
  return device
}

beforeEach(() => {
  server = createTestD1()
  serverFetch = createTestFetch(worker, { DB: server, SYNC_TOKEN: TOKEN })
  devices = []
})

afterEach(async () => {
  for (const device of devices) await device.db.delete()
  server.close()
  vi.restoreAllMocks()
})

const practiceInput = (overrides = {}) => ({
  name: 'Prostrations & Refuge',
  unit: 'prostrations',
  targetCount: 111111,
  status: 'active',
  startedOn: '2025-01-01',
  ...overrides,
})

/** The server's own view, for asserting what it actually stored. */
async function pullRaw() {
  const response = await serverFetch('/api/changes?since=0', {
    headers: { Authorization: `Bearer ${TOKEN}` },
  })
  return response.json()
}

/** Everything a device holds, ignoring bookkeeping that is local by design. */
async function snapshot(device) {
  const shape = {}
  for (const table of ['practices', 'entries', 'goals']) {
    const rows = await device.db[table].toArray()
    shape[table] = rows
      .map(({ dirty, serverSeq, ...row }) => row)
      .sort((a, b) => a.id.localeCompare(b.id))
  }
  return shape
}

describe('a single device', () => {
  /** Local writes are pushed and come back marked clean. */
  it('pushes dirty rows and clears the flag', async () => {
    const device = await createDevice('a')
    const practice = await device.repos.practices.create(practiceInput())
    expect(await device.client.pendingCount()).toBe(1)

    const result = await device.client.cycle()
    expect(result.ok).toBe(true)
    expect(result.push.applied).toBe(1)

    const stored = await device.db.practices.get(practice.id)
    expect(stored.dirty).toBe(0)
    expect(stored.serverSeq).toBe(1)
    expect(await device.client.pendingCount()).toBe(0)
  })

  /** The watermark tracks the server's sequence, not a timestamp. */
  it('advances the watermark to the sequence the server returned', async () => {
    const device = await createDevice('a')
    await device.repos.practices.create(practiceInput())
    await device.client.cycle()
    expect(await device.repos.syncState.get('lastSyncedSeq')).toBe(1)
  })

  /**
   * Replaying a pull must change nothing — which is what lets an interrupted
   * sync resume by simply re-fetching, rather than reasoning about what it
   * already applied.
   */
  it('is idempotent when the same pull is applied twice', async () => {
    const source = await createDevice('a')
    await source.repos.practices.create(practiceInput())
    await source.repos.entries.create({
      practiceId: (await source.repos.practices.all())[0].id,
      practiceDate: '2025-01-05',
      count: 108,
    })
    await source.client.cycle()

    const target = await createDevice('b')
    await target.client.pull({ baseUrl: '', token: TOKEN, lastSyncedSeq: 0 })
    const first = await snapshot(target)

    // Replay the identical response by pulling from the same watermark again.
    const second = await target.client.pull({ baseUrl: '', token: TOKEN, lastSyncedSeq: 0 })
    expect(second.merged).toBe(0)
    expect(await snapshot(target)).toEqual(first)
  })

  /**
   * A dirty row holds a write the server has not accepted yet, so a pulled
   * version is by definition behind it. It must survive the pull and go out
   * on the next push.
   */
  it('does not let a pull clobber a locally dirty row', async () => {
    const first = await createDevice('a')
    const practice = await first.repos.practices.create(practiceInput({ name: 'Original' }))
    await first.client.cycle()

    const second = await createDevice('b')
    await second.client.cycle()

    // Both edit the same row while offline; the server has only the original.
    await second.repos.practices.update(practice.id, { name: 'Edited on B' })

    // A pull from sequence zero would otherwise overwrite B's unsynced edit.
    await second.client.pull({ baseUrl: '', token: TOKEN, lastSyncedSeq: 0 })

    const local = await second.db.practices.get(practice.id)
    expect(local.name).toBe('Edited on B')
    expect(local.dirty).toBe(1)
  })

  /**
   * The watermark advances only after the merge commits. If it advanced
   * first, an interruption would step over rows that were never written and
   * nothing would ever fetch them again.
   */
  it('does not advance the watermark when the merge fails', async () => {
    const source = await createDevice('a')
    const practice = await source.repos.practices.create(practiceInput())
    await source.repos.entries.create({
      practiceId: practice.id,
      practiceDate: '2025-01-05',
      count: 108,
    })
    await source.client.cycle()

    const target = await createDevice('b')
    const failure = new Error('interrupted mid-merge')
    const spy = vi.spyOn(target.db.entries, 'bulkPut').mockRejectedValueOnce(failure)

    await expect(
      target.client.pull({ baseUrl: '', token: TOKEN, lastSyncedSeq: 0 }),
    ).rejects.toThrow()

    expect(await target.repos.syncState.get('lastSyncedSeq')).toBe(0)
    expect(await target.db.entries.count()).toBe(0)
    // The practice write is rolled back with it, since they share a transaction.
    expect(await target.db.practices.count()).toBe(0)

    // Resuming from the unchanged watermark recovers everything.
    spy.mockRestore()
    const resumed = await target.client.pull({ baseUrl: '', token: TOKEN, lastSyncedSeq: 0 })
    expect(resumed.merged).toBe(2)
    expect(await target.repos.syncState.get('lastSyncedSeq')).toBe(1)
  })
})

describe('writes made while a push is in flight', () => {
  /** A fetch that takes long enough for the user to keep working during it. */
  function slowFetch(delayMs = 120) {
    return async (url, init) => {
      await new Promise((resolve) => setTimeout(resolve, delayMs))
      return serverFetch(url, init)
    }
  }

  /**
   * Quick add is the most-used control in the application and sync runs on a
   * debounce without blocking it, so editing a row while its own push is in
   * flight is entirely ordinary. Writing the pre-network snapshot back would
   * overwrite that edit *and* mark it clean — losing it permanently, with
   * nothing to retry and no error raised.
   */
  it('does not overwrite an edit made during the push', async () => {
    const device = await createDevice('a')
    const slow = createSyncClient({
      db: device.db,
      syncStateRepo: device.repos.syncState,
      fetchImpl: slowFetch(),
    })

    const practice = await device.repos.practices.create(practiceInput({ name: 'Original' }))
    const cycling = slow.cycle()
    await new Promise((resolve) => setTimeout(resolve, 30))
    await device.repos.practices.update(practice.id, { name: 'Edited mid-flight' })
    const result = await cycling

    const local = await device.db.practices.get(practice.id)
    expect(local.name).toBe('Edited mid-flight')
    // ...and it is still dirty, so the next cycle actually sends it.
    expect(local.dirty).toBe(1)
    expect(result.push.deferred).toBe(1)

    await device.client.cycle()
    expect(await device.client.pendingCount()).toBe(0)
    const settled = await device.repos.practices.get(practice.id)
    expect(settled.name).toBe('Edited mid-flight')
  })

  /** A row nobody touched during the push is marked clean as normal. */
  it('still marks untouched rows clean', async () => {
    const device = await createDevice('a')
    await device.repos.practices.create(practiceInput())
    const result = await device.client.cycle()
    expect(result.push.deferred).toBe(0)
    expect(await device.client.pendingCount()).toBe(0)
  })
})

describe('clock skew', () => {
  /**
   * The server clamps a skewed `updatedAt` before storing it, but the client
   * used to keep its own uncorrected value locally. That moves the exact
   * failure the clamp exists to prevent from the server to the local cache:
   * the device then outranks every later honest edit to that row, forever,
   * and the loss is invisible because the merge is working as designed.
   */
  it('adopts the server correction so it does not outrank later honest edits', async () => {
    const device = await createDevice('a')
    const practice = await device.repos.practices.create(
      practiceInput({ name: 'From skewed device' }),
    )
    await device.db.practices.put({
      ...(await device.db.practices.get(practice.id)),
      updatedAt: '2099-01-01T00:00:00.000Z',
      dirty: 1,
    })

    await device.client.cycle()

    // The local copy now carries the server's corrected timestamp, exactly.
    const stored = (await pullRaw()).practices.find((row) => row.id === practice.id)
    const local = await device.db.practices.get(practice.id)
    expect(local.updatedAt).not.toBe('2099-01-01T00:00:00.000Z')
    expect(local.updatedAt).toBe(stored.updatedAt)

    // Which bounds the damage to the clamp's tolerance window — a few minutes
    // rather than the seventy-three years the raw claim would have bought.
    // That the advantage then expires is covered in `server/worker.test.js`.
    expect(Date.parse(local.updatedAt)).toBeLessThan(Date.now() + 10 * 60 * 1000)
  })

  /** An ordinary timestamp is left exactly as the client wrote it. */
  it('leaves an unclamped timestamp untouched', async () => {
    const device = await createDevice('a')
    const practice = await device.repos.practices.create(practiceInput())
    const before = (await device.db.practices.get(practice.id)).updatedAt
    await device.client.cycle()
    expect((await device.db.practices.get(practice.id)).updatedAt).toBe(before)
  })
})

describe('conflicts', () => {
  /**
   * A push the server rejects is resolved by taking the server's version.
   * The alternative — keeping the losing local row dirty — would re-push the
   * same stale write on every cycle and conflict forever.
   */
  it('overwrites the local row with the server version and stops retrying', async () => {
    const first = await createDevice('a')
    const practice = await first.repos.practices.create(practiceInput({ name: 'Original' }))
    await first.client.cycle()

    const second = await createDevice('b')
    await second.client.cycle()

    // B edits, then A edits later and syncs first. B's push is now stale.
    await second.repos.practices.update(practice.id, { name: 'Edited on B' })
    await new Promise((resolve) => setTimeout(resolve, 5))
    await first.repos.practices.update(practice.id, { name: 'Edited on A' })
    await first.client.cycle()

    const result = await second.client.cycle()
    expect(result.push.conflicts).toBe(1)

    const local = await second.db.practices.get(practice.id)
    expect(local.name).toBe('Edited on A')
    expect(local.dirty).toBe(0)

    // And the next cycle has nothing left to argue about.
    const settled = await second.client.cycle()
    expect(settled.push.conflicts).toBe(0)
    expect(await second.client.pendingCount()).toBe(0)
  })

  /**
   * A superseded row lost the merge fairly, but the person who made the losing
   * edit has no other signal that it is gone — the sync is deliberately quiet.
   * Recording it is what lets Settings say so, and it has to outlive the tab
   * that saw it, so it goes in syncState rather than in memory.
   */
  it('records what was superseded so it can be surfaced', async () => {
    const first = await createDevice('a')
    const practice = await first.repos.practices.create(practiceInput({ name: 'Original' }))
    const entry = await first.repos.entries.create({
      practiceId: practice.id,
      practiceDate: '2025-01-05',
      count: 108,
    })
    await first.client.cycle()

    const second = await createDevice('b')
    await second.client.cycle()

    // B edits both rows, then A edits them later and syncs first.
    await second.repos.practices.update(practice.id, { name: 'Edited on B' })
    await second.repos.entries.update(entry.id, { count: 216 })
    await new Promise((resolve) => setTimeout(resolve, 5))
    await first.repos.practices.update(practice.id, { name: 'Edited on A' })
    await first.repos.entries.update(entry.id, { count: 999 })
    await first.client.cycle()

    const result = await second.client.cycle()
    expect(result.push.conflicts).toBe(2)
    expect(result.push.conflictsByTable).toEqual({ practices: 1, entries: 1 })

    const state = await second.repos.syncState.all()
    expect(state.lastSupersede.count).toBe(2)
    expect(state.lastSupersede.byTable).toEqual({ practices: 1, entries: 1 })
    expect(state.lastSupersede.at).toBeTypeOf('string')
  })

  /** A clean sync leaves no notice behind. */
  it('records nothing when there was no conflict', async () => {
    const device = await createDevice('a')
    await device.repos.practices.create(practiceInput())
    await device.client.cycle()
    expect((await device.repos.syncState.all()).lastSupersede).toBe(null)
  })

  /**
   * A transport failure is the case that must stay retryable: nothing was
   * accepted, so every row stays dirty and goes out again next time.
   */
  it('leaves rows dirty and retryable when the push itself fails', async () => {
    const device = await createDevice('a')
    await device.repos.practices.create(practiceInput())

    const offline = createSyncClient({
      db: device.db,
      syncStateRepo: device.repos.syncState,
      fetchImpl: async () => {
        throw new Error('network unreachable')
      },
    })

    const result = await offline.cycle()
    expect(result.ok).toBe(false)
    expect(result.reason).toBe('network')
    expect(await offline.pendingCount()).toBe(1)

    // The failure is recorded quietly rather than thrown at the UI.
    const state = await device.repos.syncState.all()
    expect(state.lastSyncError.reason).toBe('network')
    expect(state.lastSyncAt).toBe(null)

    // Once the network returns, the same rows sync normally.
    expect((await device.client.cycle()).ok).toBe(true)
    expect(await device.client.pendingCount()).toBe(0)
  })

  /** A rejected token is reported distinctly, so Settings can say why. */
  it('distinguishes an auth failure from a network failure', async () => {
    const device = await createDevice('a')
    await device.repos.syncState.set('token', 'wrong-token')
    await device.repos.practices.create(practiceInput())
    expect((await device.client.cycle()).reason).toBe('auth')
  })

  /** Sync that is not configured is simply off, not an error. */
  it('does nothing when sync is disabled', async () => {
    const device = await createDevice('a')
    await device.repos.syncState.set('enabled', false)
    expect(await device.client.cycle()).toEqual({ ok: false, reason: 'disabled' })
  })
})

describe('two devices', () => {
  /**
   * The specification case: two devices, each writing offline, converge to
   * identical state after a push and pull on both.
   */
  it('converge to identical state', async () => {
    const first = await createDevice('a')
    const second = await createDevice('b')

    const practiceA = await first.repos.practices.create(
      practiceInput({ name: 'Vajrasattva', sortOrder: 0 }),
    )
    await first.repos.entries.create({
      practiceId: practiceA.id,
      practiceDate: '2025-01-05',
      count: 108,
    })

    const practiceB = await second.repos.practices.create(
      practiceInput({ name: 'Mandala', sortOrder: 1 }),
    )
    await second.repos.entries.create({
      practiceId: practiceB.id,
      practiceDate: '2025-01-06',
      count: 216,
    })

    await first.client.cycle()
    await second.client.cycle()
    await first.client.cycle()

    const shapeA = await snapshot(first)
    const shapeB = await snapshot(second)
    expect(shapeA).toEqual(shapeB)
    expect(shapeA.practices).toHaveLength(2)
    expect(shapeA.entries).toHaveLength(2)
  })

  /**
   * A delete on one device replicates as a tombstone and disappears from
   * every query on the other — the delete does not need the second device to
   * re-derive anything.
   */
  it('replicate a deletion and its cascade', async () => {
    const first = await createDevice('a')
    const second = await createDevice('b')

    const practice = await first.repos.practices.create(practiceInput())
    await first.repos.entries.create({
      practiceId: practice.id,
      practiceDate: '2025-01-05',
      count: 108,
    })
    await first.repos.entries.create({
      practiceId: practice.id,
      practiceDate: '2025-01-06',
      count: 216,
    })
    await first.repos.goals.create({ practiceId: practice.id, targetDate: '2026-01-01' })

    await first.client.cycle()
    await second.client.cycle()
    expect(await second.repos.entries.listAll()).toHaveLength(2)

    await first.repos.practices.remove(practice.id)
    await first.client.cycle()
    await second.client.cycle()

    expect(await second.repos.practices.all()).toEqual([])
    expect(await second.repos.entries.listAll()).toEqual([])
    expect(await second.repos.goals.allActive()).toEqual([])
    // The rows are still present as tombstones, permanently.
    expect(await second.db.entries.count()).toBe(2)
  })

  /** Delete wins over a concurrent edit, across the wire, in both directions. */
  it('let a delete beat a concurrent edit', async () => {
    const first = await createDevice('a')
    const second = await createDevice('b')

    const practice = await first.repos.practices.create(practiceInput())
    const entry = await first.repos.entries.create({
      practiceId: practice.id,
      practiceDate: '2025-01-05',
      count: 108,
    })
    await first.client.cycle()
    await second.client.cycle()

    await first.repos.entries.remove(entry.id)
    await new Promise((resolve) => setTimeout(resolve, 5))
    await second.repos.entries.update(entry.id, { count: 999 })

    await first.client.cycle()
    await second.client.cycle()
    await first.client.cycle()

    expect(await first.repos.entries.listAll()).toEqual([])
    expect(await second.repos.entries.listAll()).toEqual([])
  })

  /** A back-dated meter reading reflows locally and the reflow replicates. */
  it('replicate a reflowed meter chain', async () => {
    const first = await createDevice('a')
    const second = await createDevice('b')
    const practice = await first.repos.practices.create(practiceInput())

    const meter = (practiceDate, meterReading) => ({
      practiceId: practice.id,
      practiceDate,
      inputMode: 'meter',
      inputValue: meterReading,
      meterReading,
      count: 0,
    })

    await first.repos.entries.create(meter('2025-01-01', 14300))
    const last = await first.repos.entries.create(meter('2025-01-03', 15000))
    await first.client.cycle()
    await second.client.cycle()
    expect((await second.repos.entries.get(last.id)).count).toBe(700)

    await first.repos.entries.create(meter('2025-01-02', 14600))
    await first.client.cycle()
    await second.client.cycle()

    expect((await second.repos.entries.get(last.id)).count).toBe(400)
  })
})

describe('restore', () => {
  /**
   * After restoring from a snapshot, the restored rows must re-push as fresh
   * writes rather than being treated as already synced and skipped.
   */
  it('clears sync markers so restored rows re-push', async () => {
    const device = await createDevice('a')
    await device.repos.practices.create(practiceInput())
    await device.client.cycle()
    expect(await device.client.pendingCount()).toBe(0)

    await device.client.resetSyncMarkers()

    expect(await device.repos.syncState.get('lastSyncedSeq')).toBe(0)
    expect(await device.client.pendingCount()).toBe(1)
    expect((await device.db.practices.toArray())[0].serverSeq).toBe(null)
  })
})
