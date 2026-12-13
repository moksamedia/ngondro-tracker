/**
 * Sync store tests.
 *
 * Rationale: the stores hold the whole working set in memory, so rows a sync
 * writes are invisible until the practice store reloads. A cycle works in
 * batches and pages and can fail after some have landed; if only a successful
 * cycle caused a reload, the screen would go on showing what was replaced.
 */
import 'fake-indexeddb/auto'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyImport, exportSnapshot } from '../infrastructure/backup/exportImport.js'
import { createSyncHarness, practiceInput } from '../test/syncHarness.js'
import { usePracticeStore } from './practice-store.js'
import { useSyncStore } from './sync-store.js'

let harness

beforeEach(() => {
  harness = createSyncHarness()
  setActivePinia(createPinia())
})

afterEach(async () => {
  vi.unstubAllGlobals()
  await harness.close()
})

describe('runCycle', () => {
  /** The first page lands, the second does not, and the first is on screen. */
  it('shows what arrived even when the cycle then failed', async () => {
    const other = await harness.createDevice('b')
    await other.repos.practices.create(practiceInput({ name: 'From B' }))
    await other.client.cycle()

    vi.stubGlobal('fetch', async (url, init) => {
      if (url.endsWith('since=1')) throw new Error('connection reset')
      const response = await harness.serverFetch(url, init)
      if (!url.includes('since=')) return response
      return new Response(JSON.stringify({ ...(await response.json()), more: true }))
    })
    const { repos } = await harness.createDevice('a')
    usePracticeStore().setRepositories(repos)
    useSyncStore().setRepositories(repos)

    const result = await useSyncStore().runCycle()
    expect(result.ok).toBe(false)
    expect(usePracticeStore().practices.map((row) => row.name)).toEqual(['From B'])
  })
})

describe('resetMarkers on a device that is behind', () => {
  const DAY_MS = 24 * 60 * 60 * 1000
  let a
  let b
  let store
  let entry

  /** A is the device with the button; B is ahead of it in every test. */
  beforeEach(async () => {
    vi.stubGlobal('fetch', harness.serverFetch)
    a = await harness.createDevice('a')
    b = await harness.createDevice('b')
    store = useSyncStore()
    usePracticeStore().setRepositories(a.repos)
    store.setRepositories(a.repos)

    const practice = await a.repos.practices.create(practiceInput())
    entry = await a.repos.entries.create({
      practiceId: practice.id,
      practiceDate: '2025-01-05',
      count: 100,
    })
    await settle()
  })

  afterEach(() => vi.useRealTimers())

  async function settle() {
    for (const device of [a, b, a, b]) expect((await device.client.cycle()).ok).toBe(true)
  }

  /** Press the button, then let both devices sync. */
  async function resend() {
    const queued = await store.resetMarkers()
    await store.runCycle()
    await settle()
    return queued
  }

  const countOn = async (device) => (await device.repos.entries.get(entry.id))?.count
  const noticeOn = async (device) => (await device.repos.syncState.all()).lastSupersede

  /**
   * A still holds the deletion that B has since undone. Offered without its
   * number it looks like a separate change, and a delete beats those.
   */
  it('does not delete again what another device restored', async () => {
    const backup = await exportSnapshot(b.db)
    await a.repos.entries.remove(entry.id)
    await settle()
    await applyImport(b.db, backup, { strategy: 'replace' })
    await b.client.cycle()

    const queued = await resend()
    expect(await countOn(a)).toBe(100)
    expect(await countOn(b)).toBe(100)
    expect(queued).toBe(true)
  })

  /** A's old copy carries the later time, and would win on it. */
  it('does not undo an edit from a device with a slow clock', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() - DAY_MS)
    await b.repos.entries.update(entry.id, { count: 300 })
    vi.useRealTimers()
    await b.client.cycle()

    await resend()
    expect(await countOn(a)).toBe(300)
    expect(await countOn(b)).toBe(300)
  })

  /** A changed nothing, so nothing of A's can have been replaced. */
  it('shows no notice for rows it had only not pulled yet', async () => {
    await new Promise((resolve) => setTimeout(resolve, 5))
    await b.repos.entries.update(entry.id, { count: 300 })
    await b.client.cycle()

    await resend()
    expect(await countOn(a)).toBe(300)
    expect(await noticeOn(a)).toBe(null)
  })

  /**
   * Without the server there is no telling whether this device is behind.
   * Marking the rows anyway would only put the same loss off to the next sync.
   */
  it('changes nothing when it cannot sync first', async () => {
    const before = await a.db.entries.toArray()
    vi.stubGlobal('fetch', async () => {
      throw new Error('network unreachable')
    })
    store.setRepositories(a.repos)
    expect(await store.resetMarkers()).toBe(false)

    await a.repos.syncState.set('enabled', false)
    expect(await store.resetMarkers()).toBe(false)

    expect(await a.db.entries.toArray()).toEqual(before)
    expect(await a.repos.syncState.get('lastSyncedSeq')).toBeGreaterThan(0)
  })

  /** Most likely the launch sync, and the button is not refused for it. */
  it('waits for a sync already running, then does its own', async () => {
    const running = store.runCycle('launch')
    expect(await store.resetMarkers()).toBe(true)
    expect((await running).ok).toBe(true)
    expect(store.pending).toBe(2)
  })
})
