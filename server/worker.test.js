/**
 * Worker tests.
 *
 * Rationale: the server is authoritative for ordering and nothing else. These
 * check that it issues sequences without gaps, that it applies the same merge
 * rules the client does, and that it clamps a client clock — the failure this
 * last one prevents is invisible until the data is already wrong.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from './index.js'
import { createTestD1, createTestFetch } from './testSupport.js'

const TOKEN = 'test-token-0123456789'

let db
let env
let call

beforeEach(() => {
  db = createTestD1()
  env = { DB: db, SYNC_TOKEN: TOKEN }
  call = createTestFetch(worker, env)
})

afterEach(() => {
  vi.useRealTimers()
})

const authed = (extra = {}) => ({
  headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', ...extra },
})

const practiceRow = (overrides = {}) => ({
  id: 'p1',
  name: 'Prostrations',
  description: '',
  kind: 'counted',
  unit: 'prostrations',
  targetCount: 111111,
  targetMinutes: null,
  malaSize: 108,
  openingBalance: 0,
  color: '#A3543D',
  sortOrder: 0,
  status: 'active',
  startedOn: '2025-01-01',
  completedOn: null,
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
  deletedAt: null,
  ...overrides,
})

const push = (body) =>
  call('/api/changes', { method: 'POST', ...authed(), body: JSON.stringify(body) }).then((r) =>
    r.json(),
  )

const pull = (since = 0) => call(`/api/changes?since=${since}`, authed()).then((r) => r.json())

describe('authorisation', () => {
  /** One long random token as a bearer header is the entire auth model. */
  it('rejects a request with no token', async () => {
    expect((await call('/api/changes?since=0')).status).toBe(401)
  })

  /** A wrong token is rejected the same way. */
  it('rejects a wrong token', async () => {
    expect(
      (await call('/api/changes?since=0', { headers: { Authorization: 'Bearer wrong' } })).status,
    ).toBe(401)
  })

  /** A server with no secret configured fails closed rather than open. */
  it('fails closed when the server has no token configured', async () => {
    const open = createTestFetch(worker, { DB: db, SYNC_TOKEN: undefined })
    expect((await open('/api/changes?since=0', authed())).status).toBe(503)
  })

  /** The correct token is accepted. */
  it('accepts the configured token', async () => {
    expect((await call('/api/changes?since=0', authed())).status).toBe(200)
  })
})

describe('sequences', () => {
  /** An empty database is at sequence zero. */
  it('starts at zero', async () => {
    expect((await pull(0)).seq).toBe(0)
  })

  /** Each accepted push advances the counter monotonically. */
  it('advances monotonically on each push', async () => {
    const first = await push({ practices: [practiceRow()] })
    expect(first.seq).toBe(1)
    const second = await push({
      practices: [practiceRow({ id: 'p2', updatedAt: '2025-01-02T00:00:00.000Z' })],
    })
    expect(second.seq).toBe(2)
  })

  /** A pull returns only what the client has not already seen. */
  it('returns only rows after the watermark', async () => {
    await push({ practices: [practiceRow()] })
    await push({ practices: [practiceRow({ id: 'p2', updatedAt: '2025-01-02T00:00:00.000Z' })] })

    expect((await pull(0)).practices).toHaveLength(2)
    expect((await pull(1)).practices).toHaveLength(1)
    expect((await pull(2)).practices).toHaveLength(0)
  })

  /** An empty push does not burn a sequence number. */
  it('does not advance on an empty push', async () => {
    await push({ practices: [practiceRow()] })
    expect((await push({})).seq).toBe(1)
  })

  /** The row carries its sequence back as the client's `serverSeq`. */
  it('maps seq onto serverSeq for the wire', async () => {
    await push({ practices: [practiceRow()] })
    expect((await pull(0)).practices[0].serverSeq).toBe(1)
  })
})

describe('merge on push', () => {
  /** A newer row supersedes the stored one. */
  it('accepts a newer row', async () => {
    await push({ practices: [practiceRow({ name: 'Old' })] })
    const result = await push({
      practices: [practiceRow({ name: 'New', updatedAt: '2025-02-01T00:00:00.000Z' })],
    })
    expect(result.applied).toEqual(['p1'])
    expect((await pull(0)).practices[0].name).toBe('New')
  })

  /**
   * A stale push is rejected with the server's version attached, so the
   * client can overwrite locally and stop retrying rather than looping.
   */
  it('rejects a stale row and returns the server version', async () => {
    await push({
      practices: [practiceRow({ name: 'Newer', updatedAt: '2025-06-01T00:00:00.000Z' })],
    })
    const result = await push({
      practices: [practiceRow({ name: 'Older', updatedAt: '2025-01-01T00:00:00.000Z' })],
    })

    expect(result.applied).toEqual([])
    expect(result.conflicts).toHaveLength(1)
    expect(result.conflicts[0]).toMatchObject({ table: 'practices', id: 'p1' })
    expect(result.conflicts[0].server.name).toBe('Newer')
  })

  /** The server applies delete-wins exactly as the client does. */
  it('will not let an edit resurrect a deleted row', async () => {
    await push({
      practices: [
        practiceRow({
          deletedAt: '2025-01-05T00:00:00.000Z',
          updatedAt: '2025-01-05T00:00:00.000Z',
        }),
      ],
    })
    const result = await push({
      practices: [practiceRow({ name: 'Back', updatedAt: '2025-06-01T00:00:00.000Z' })],
    })
    expect(result.conflicts).toHaveLength(1)
  })

  /**
   * Tombstones travel as complete rows, so the delete carries the `updatedAt`
   * needed to resolve a delete racing an edit.
   */
  it('stores and returns a tombstone as a complete row', async () => {
    await push({ practices: [practiceRow()] })
    await push({
      practices: [
        practiceRow({
          deletedAt: '2025-06-01T00:00:00.000Z',
          updatedAt: '2025-06-01T00:00:00.000Z',
        }),
      ],
    })
    const row = (await pull(0)).practices[0]
    expect(row.deletedAt).toBe('2025-06-01T00:00:00.000Z')
    expect(row.name).toBe('Prostrations')
  })
})

describe('clock skew', () => {
  /**
   * A client claiming a timestamp years in the future is clamped, so it does
   * not win every subsequent conflict.
   */
  it('clamps an updatedAt far in the future', async () => {
    await push({
      practices: [practiceRow({ name: 'Skewed', updatedAt: '2099-01-01T00:00:00.000Z' })],
    })
    const stored = (await pull(0)).practices[0]
    expect(Date.parse(stored.updatedAt)).toBeLessThan(Date.now() + 10 * 60 * 1000)
  })

  /**
   * The property that matters is that the skewed device's advantage is
   * *bounded*, not eliminated. A claim of 2099 is pulled back to the server's
   * clock plus a few minutes' tolerance, so an honest write made after that
   * tolerance has passed wins normally — rather than losing every conflict
   * from now until 2099.
   */
  it('bounds the advantage of a skewed clock to the tolerance window', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2025-06-01T00:00:00.000Z'))
    await push({
      practices: [practiceRow({ name: 'Skewed', updatedAt: '2099-01-01T00:00:00.000Z' })],
    })
    expect((await pull(0)).practices[0].updatedAt).toBe('2025-06-01T00:05:00.000Z')

    // Inside the tolerance window the skewed row still wins.
    vi.setSystemTime(new Date('2025-06-01T00:02:00.000Z'))
    const tooSoon = await push({
      practices: [practiceRow({ name: 'Honest', updatedAt: '2025-06-01T00:02:00.000Z' })],
    })
    expect(tooSoon.applied).toEqual([])

    // Past it, an ordinary write wins ordinarily.
    vi.setSystemTime(new Date('2025-06-01T00:20:00.000Z'))
    const result = await push({
      practices: [practiceRow({ name: 'Honest', updatedAt: '2025-06-01T00:20:00.000Z' })],
    })
    expect(result.applied).toEqual(['p1'])
    expect((await pull(0)).practices[0].name).toBe('Honest')
  })
})

describe('payload hygiene', () => {
  /** Unknown columns are dropped rather than reaching the SQL. */
  it('ignores unknown fields', async () => {
    const result = await push({
      practices: [{ ...practiceRow(), nefarious: 'DROP TABLE practices', dirty: 1, serverSeq: 99 }],
    })
    expect(result.applied).toEqual(['p1'])
    const row = (await pull(0)).practices[0]
    expect(row.nefarious).toBe(undefined)
    expect(row.serverSeq).toBe(1)
  })

  /** A row with no id or no updatedAt cannot be merged and is skipped. */
  it('skips rows that cannot be merged', async () => {
    const result = await push({ practices: [{ name: 'no id' }, { id: 'x', name: 'no updatedAt' }] })
    expect(result.applied).toEqual([])
  })

  /** An unknown table name in the payload is ignored entirely. */
  it('ignores unknown tables', async () => {
    const result = await push({ nonsense: [{ id: 'x' }] })
    expect(result.applied).toEqual([])
  })
})
