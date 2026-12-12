/**
 * Two or more simulated devices and one real server, for the sync tests.
 *
 * Each device has its own in-memory database, repositories and sync client;
 * the server is the actual Worker over a real SQLite engine. Nothing is faked
 * but the wire, which a test can cut or delay by passing its own `fetch`.
 *
 * Import `fake-indexeddb/auto` before this file.
 */
import worker from '../../server/index.js'
import { createTestD1, createTestFetch } from '../../server/testSupport.js'
import { createDatabase } from '../infrastructure/db/db.js'
import { createRepositories } from '../infrastructure/db/repositories.js'
import { createSyncClient } from '../infrastructure/sync/syncClient.js'

export const TOKEN = 'test-token-0123456789'

let counter = 0

export function createSyncHarness() {
  let server = createTestD1()
  const devices = []

  const serverFetch = (url, init) =>
    createTestFetch(worker, { DB: server, SYNC_TOKEN: TOKEN })(url, init)

  /** A second client over a device's own data, with a different connection. */
  function clientOver(device, fetchImpl) {
    return createSyncClient({ db: device.db, syncStateRepo: device.repos.syncState, fetchImpl })
  }

  async function createDevice(name) {
    const db = createDatabase(`ngondro-${name}-${Date.now()}-${counter++}`)
    const device = { name, db, repos: createRepositories(db) }
    device.client = clientOver(device, serverFetch)
    await device.repos.syncState.setMany({ serverUrl: '', token: TOKEN, enabled: true })
    devices.push(device)
    return device
  }

  /** The server's own view, for asserting what it actually stored. */
  async function pullRaw() {
    const response = await serverFetch('/api/changes?since=0', {
      headers: { Authorization: `Bearer ${TOKEN}` },
    })
    return response.json()
  }

  /** The server loses everything, as if restored from before it was used. */
  function emptyServer() {
    server.close()
    server = createTestD1()
  }

  async function close() {
    for (const device of devices) await device.db.delete()
    server.close()
  }

  return { createDevice, clientOver, serverFetch, pullRaw, emptyServer, close }
}

/**
 * Make overwriting thousands of rows bearable in the fake database.
 *
 * To overwrite a row, fake-indexeddb looks for its old index entries by
 * walking every index from end to end through nested generators. Five thousand
 * rows take over a minute where a browser takes a moment. This walks the same
 * tree directly and finds the same entries. It reaches into the library's
 * internals, so it is for the one test that needs the rows, not for them all.
 */
export async function quickenOverwrites(device) {
  await device.db.open()
  for (const store of device.db.backendDB()._rawDatabase.rawObjectStores.values()) {
    for (const { records } of store.rawIndexes.values()) {
      const scan = records.deleteByValue.bind(records)
      records.deleteByValue = (key) => {
        if (typeof key !== 'string') return scan(key)
        const found = []
        const visit = (node) => {
          if (!node) return
          if (!node.deleted && node.record.value === key) found.push(node.record)
          visit(node.left)
          visit(node.right)
        }
        visit(records.records._root)
        for (const record of found) records.records.delete(record)
        return found
      }
    }
  }
}

/** Everything a device holds, ignoring bookkeeping that is local by design. */
export async function snapshot(device) {
  const shape = {}
  for (const table of ['practices', 'entries', 'goals']) {
    const rows = await device.db[table].toArray()
    shape[table] = rows
      .map(({ dirty, serverSeq, ...row }) => row)
      .sort((a, b) => a.id.localeCompare(b.id))
  }
  return shape
}

export const practiceInput = (overrides = {}) => ({
  name: 'Prostrations & Refuge',
  unit: 'prostrations',
  targetCount: 111111,
  status: 'active',
  startedOn: '2025-01-01',
  ...overrides,
})

export const meterInput = (practiceId, practiceDate, meterReading) => ({
  practiceId,
  practiceDate,
  inputMode: 'meter',
  inputValue: meterReading,
  meterReading,
  count: 0,
})
