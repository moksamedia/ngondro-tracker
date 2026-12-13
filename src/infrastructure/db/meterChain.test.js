/**
 * Recalculated clicker counts.
 *
 * Rationale: these counts were once synced as edits, and two devices logging
 * readings apart overwrote each other until both showed a total neither had
 * counted. What is tested here is as much what the recalculation leaves alone
 * as what it writes. The arithmetic itself is tested in `domain/counting`.
 */
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createDatabase } from './db.js'
import { recalculateMeterCounts } from './meterChain.js'

let db
let counter = 0

beforeEach(() => {
  db = createDatabase(`ngondro-chain-${Date.now()}-${counter++}`)
})

afterEach(async () => {
  await db.delete()
})

const STAMP = '2025-01-10T00:00:00.000Z'

const reading = (id, practiceDate, meterReading, overrides = {}) => ({
  id,
  practiceId: 'p1',
  practiceDate,
  inputMode: 'meter',
  meterReading,
  count: 999,
  occurredAt: null,
  createdAt: STAMP,
  updatedAt: STAMP,
  deletedAt: null,
  serverSeq: 4,
  dirty: 0,
  ...overrides,
})

const counts = async () =>
  Object.fromEntries((await db.entries.toArray()).map((row) => [row.id, row.count]))

describe('recalculateMeterCounts', () => {
  /** The count is corrected; nothing that would send the row is. */
  it('writes the count and nothing else', async () => {
    await db.entries.bulkPut([
      reading('a', '2025-01-01', 100),
      reading('b', '2025-01-02', 150),
      reading('c', '2025-01-03', 170, { dirty: 1, serverSeq: null }),
    ])
    expect(await recalculateMeterCounts(db, ['p1'])).toBe(3)
    expect(await db.entries.get('b')).toEqual(reading('b', '2025-01-02', 150, { count: 50 }))
    expect(await db.entries.get('c')).toEqual(
      reading('c', '2025-01-03', 170, { count: 20, dirty: 1, serverSeq: null }),
    )
  })

  /** Deleted readings are out of the chain, and keep the count they had. */
  it('skips deleted readings', async () => {
    await db.entries.bulkPut([
      reading('a', '2025-01-01', 100),
      reading('b', '2025-01-02', 150, { deletedAt: STAMP }),
      reading('c', '2025-01-03', 170),
    ])
    await recalculateMeterCounts(db, ['p1'])
    expect(await counts()).toEqual({ a: 0, b: 999, c: 70 })
  })

  /** Only the practices named, and only their clicker entries. */
  it('leaves other practices and typed counts alone', async () => {
    await db.entries.bulkPut([
      reading('a', '2025-01-01', 100),
      reading('typed', '2025-01-01', null, { inputMode: 'count', count: 108 }),
      reading('other', '2025-01-01', 100, { practiceId: 'p2' }),
    ])
    expect(await recalculateMeterCounts(db, ['p1', 'p1', null, undefined])).toBe(1)
    expect(await counts()).toEqual({ a: 0, typed: 108, other: 999 })
  })

  /** A second run finds nothing to do. */
  it('changes nothing once the counts are right', async () => {
    await db.entries.bulkPut([reading('a', '2025-01-01', 100), reading('b', '2025-01-02', 150)])
    await recalculateMeterCounts(db, ['p1'])
    expect(await recalculateMeterCounts(db, ['p1'])).toBe(0)
  })
})
