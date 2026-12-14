/**
 * Cycles that stop part-way.
 *
 * Rationale: a push goes out in batches and a pull comes in pages, so a cycle
 * can fail with some of its work already done. What landed has to stay landed,
 * what did not has to stay owed, and the failure has to be reported — it was
 * once possible for thousands of rows to go unsent while the cycle said it had
 * succeeded.
 */
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createSyncHarness, practiceInput, quickenOverwrites } from '../../test/syncHarness.js'
import { stampNew } from '../db/record.js'

let harness
let createDevice
let serverFetch

beforeEach(() => {
  harness = createSyncHarness()
  ;({ createDevice, serverFetch } = harness)
})

afterEach(async () => {
  await harness.close()
})

describe('a cycle that does not finish', () => {
  const addEntries = async (device, count) => {
    await quickenOverwrites(device)
    const practice = await device.repos.practices.create(practiceInput())
    await device.db.entries.bulkPut(
      Array.from({ length: count }, (_, index) =>
        stampNew({
          id: `e${String(index).padStart(4, '0')}`,
          practiceId: practice.id,
          practiceDate: '2025-01-05',
          count: 1,
        }),
      ),
    )
  }

  /**
   * Each answer is recorded before the next batch goes out, so a connection
   * lost part-way keeps what it had sent and owes only the rest.
   */
  it('keeps the batches that landed and reports the failure', async () => {
    const device = await createDevice('a')
    await addEntries(device, 700)
    let posts = 0
    const failing = harness.clientOver(device, async (url, init) => {
      if (init.method === 'POST' && (posts += 1) === 2) throw new Error('connection reset')
      return serverFetch(url, init)
    })

    const result = await failing.cycle()
    expect(result).toMatchObject({ ok: false, reason: 'network', push: { applied: 500 } })
    expect(await device.client.pendingCount()).toBe(201)
    expect((await device.repos.syncState.all()).lastSyncError.message).toMatch(/reset/)

    expect((await device.client.cycle()).push.applied).toBe(201)
    expect((await device.repos.syncState.all()).lastSyncError).toBe(null)
  })

  /** A row the server passes over is neither synced nor a reason to say so. */
  it('reports rows the server did not take, and still pulls', async () => {
    const other = await createDevice('b')
    await other.repos.practices.create(practiceInput({ name: 'From B' }))
    await other.client.cycle()

    const device = await createDevice('a')
    const practice = await device.repos.practices.create(practiceInput())
    const passedOver = harness.clientOver(device, async (url, init) => {
      const response = await serverFetch(url, init)
      if (init.method !== 'POST') return response
      const body = await response.json()
      return new Response(JSON.stringify({ ...body, applied: [], seqs: {} }))
    })

    const result = await passedOver.cycle()
    expect(result).toMatchObject({ ok: false, reason: 'incomplete', push: { leftBehind: 1 } })
    expect(result.pull.merged).toBe(1)
    expect((await device.db.practices.get(practice.id)).dirty).toBe(1)
    const state = await device.repos.syncState.all()
    expect(state.lastSyncError.message).toBe('1 change was not accepted and will be sent again')
    expect(state.lastSyncAt).toBe(null)
  })

  /**
   * A damaged backup can hold an entry with no date. The server cannot store
   * it, but it must not stop this device from sending and receiving the rest.
   */
  it('syncs everything else around a row the server cannot store', async () => {
    const other = await createDevice('b')
    await other.repos.practices.create(practiceInput({ name: 'From B' }))
    await other.client.cycle()

    const device = await createDevice('a')
    const practice = await device.repos.practices.create(practiceInput({ name: 'From A' }))
    const whole = { id: 'whole', practiceId: practice.id, practiceDate: '2025-01-05', count: 108 }
    await device.db.entries.bulkPut([
      stampNew(whole),
      stampNew({ ...whole, id: 'damaged', practiceDate: null }),
    ])

    const result = await device.client.cycle()
    expect(result).toMatchObject({
      ok: false,
      reason: 'incomplete',
      message: '1 change was not accepted and will be sent again',
      push: { applied: 2, leftBehind: 1 },
    })
    const names = (await device.repos.practices.all()).map((row) => row.name).sort()
    expect(names).toEqual(['From A', 'From B'])
    expect(await device.client.pendingCount()).toBe(1)

    await other.client.cycle()
    expect((await other.db.entries.toArray()).map((row) => row.id)).toEqual(['whole'])
  })

  /** The row was replaced, so the notice is owed whatever happens next. */
  it('keeps the notice of a replaced row when the pull then fails', async () => {
    const first = await createDevice('a')
    const practice = await first.repos.practices.create(practiceInput({ name: 'Original' }))
    await first.client.cycle()
    const second = await createDevice('b')
    await second.client.cycle()
    await second.repos.practices.update(practice.id, { name: 'Edited on B' })
    await new Promise((resolve) => setTimeout(resolve, 5))
    await first.repos.practices.update(practice.id, { name: 'Edited on A' })
    await first.client.cycle()

    const failing = harness.clientOver(second, async (url, init) => {
      if (url.includes('since=')) throw new Error('connection reset')
      return serverFetch(url, init)
    })
    const result = await failing.cycle()
    expect(result).toMatchObject({ ok: false, push: { conflicts: 1 } })
    expect((await second.repos.syncState.all()).lastSupersede.count).toBe(1)
  })

  /** A pull resumes from the last page that landed, not from the start. */
  it('keeps the pages that landed when a later one fails', async () => {
    const source = await createDevice('a')
    await addEntries(source, 1600)
    await source.client.cycle()

    const target = await createDevice('b')
    let pages = 0
    const failing = harness.clientOver(target, async (url, init) => {
      if (url.includes('since=') && (pages += 1) === 2) throw new Error('connection reset')
      return serverFetch(url, init)
    })
    expect(await failing.cycle()).toMatchObject({ ok: false, pull: { merged: 1000 } })
    expect(await target.repos.syncState.get('lastSyncedSeq')).toBe(2)

    expect((await target.client.cycle()).pull.merged).toBe(601)
    expect(await target.db.entries.count()).toBe(1600)
    // 1,600 real writes: well over the usual limit when the machine is busy.
  }, 30_000)
})
