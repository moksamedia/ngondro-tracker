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
