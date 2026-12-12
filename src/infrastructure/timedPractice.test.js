/**
 * A timed practice leaving the device: by sync, and by backup.
 *
 * Rationale: timed practices were added without touching the server's columns
 * or the backup format. That only holds if every field they use already makes
 * both trips, and a dropped `kind` would turn 100 hours into 6,000 repetitions
 * on the other side.
 */
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import worker from '../../server/index.js'
import { createTestD1, createTestFetch } from '../../server/testSupport.js'
import { createDatabase } from './db/db.js'
import { createRepositories } from './db/repositories.js'
import { createSyncClient } from './sync/syncClient.js'
import {
  applyImport,
  entriesToCsv,
  exportSnapshot,
  parseSnapshot,
  snapshotToJson,
} from './backup/exportImport.js'

const TOKEN = 'test-token-0123456789'

let databases
let counter = 0

function createDevice() {
  const db = createDatabase(`ngondro-timed-${Date.now()}-${counter++}`)
  databases.push(db)
  return { db, repos: createRepositories(db) }
}

beforeEach(() => {
  databases = []
})

afterEach(async () => {
  for (const db of databases) await db.delete()
})

async function seedTimed(repos) {
  const practice = await repos.practices.create({
    name: 'Level 1: Nectar of the Path',
    kind: 'timed',
    unit: 'minutes',
    targetCount: 6000,
    openingBalance: 750,
    status: 'active',
  })
  await repos.entries.create({ practiceId: practice.id, practiceDate: '2025-06-01', count: 45 })
  await repos.entries.create({
    practiceId: practice.id,
    practiceDate: '2025-06-02',
    count: -15,
    kind: 'correction',
  })
  await repos.goals.create({
    practiceId: practice.id,
    targetDate: '2026-06-01',
    targetCount: 6000,
  })
  return practice
}

/** What the practitioner recorded, without this device's sync bookkeeping. */
async function contents({ db }) {
  const tables = {}
  for (const table of ['practices', 'entries', 'goals']) {
    tables[table] = (await db[table].toArray())
      .map(({ dirty, serverSeq, ...row }) => row)
      .sort((a, b) => a.id.localeCompare(b.id))
  }
  return tables
}

describe('a timed practice', () => {
  it('reaches a second device unchanged', async () => {
    const server = createTestD1()
    const fetchImpl = createTestFetch(worker, { DB: server, SYNC_TOKEN: TOKEN })
    const [first, second] = [createDevice(), createDevice()]

    await seedTimed(first.repos)
    for (const { db, repos } of [first, second]) {
      await repos.syncState.setMany({ serverUrl: '', token: TOKEN, enabled: true })
      const client = createSyncClient({ db, syncStateRepo: repos.syncState, fetchImpl })
      expect((await client.cycle()).ok).toBe(true)
    }

    expect(await contents(second)).toEqual(await contents(first))
    expect((await second.repos.practices.all())[0].kind).toBe('timed')
    server.close()
  })

  it('survives a backup and a restore unchanged', async () => {
    const [source, restored] = [createDevice(), createDevice()]
    await seedTimed(source.repos)

    const parsed = parseSnapshot(snapshotToJson(await exportSnapshot(source.db)))
    await applyImport(restored.db, parsed)

    const [before, after] = [await contents(source), await contents(restored)]
    expect(after.practices[0]).toMatchObject({
      kind: 'timed',
      unit: 'minutes',
      targetCount: 6000,
      openingBalance: 750,
    })
    expect(after.entries.map((entry) => entry.count)).toEqual(
      before.entries.map((entry) => entry.count),
    )
    expect(after.goals[0].targetCount).toBe(6000)
  })

  /** In a spreadsheet the unit column is all there is to say what 45 means. */
  it('names its unit in the CSV', async () => {
    const { repos } = createDevice()
    const practice = await seedTimed(repos)
    const csv = entriesToCsv(await repos.entries.listAll(), [practice])
    expect(csv.split('\n')[1]).toContain('2025-06-01,45,minutes')
  })
})
