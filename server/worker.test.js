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

/** The response itself, for the cases where the status is the point. */
const postRaw = (body) =>
  call('/api/changes', { method: 'POST', ...authed(), body: JSON.stringify(body) })

const entryRow = (id, overrides = {}) => ({
  id,
  practiceId: 'p1',
  count: 108,
  practiceDate: '2025-01-05',
  occurredAt: null,
  durationMinutes: null,
  inputMode: 'count',
  inputValue: 108,
  meterReading: null,
  kind: 'accumulation',
  note: '',
  sessionLabel: null,
  createdAt: '2025-01-05T00:00:00.000Z',
  updatedAt: '2025-01-05T00:00:00.000Z',
  deletedAt: null,
  ...overrides,
})

const entryRows = (prefix, count) =>
  Array.from({ length: count }, (_, index) => entryRow(`${prefix}-${index}`))

/**
 * Let another request land between a push's read and its write: the moment
 * two devices can interfere with each other.
 */
function beforeNextWrite(interloper) {
  const batch = db.batch
  db.batch = async (statements) => {
    db.batch = batch
    await interloper()
    return batch(statements)
  }
}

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

describe('the number a sender last saw', () => {
  const DAY_OLD = '2025-05-31T00:00:00.000Z'

  /**
   * A retry after a lost response, and "Re-send everything", both offer rows
   * the server already has. Nothing changed, so nothing is renumbered and no
   * other device has anything to fetch.
   */
  it('applies an identical row without moving the counter', async () => {
    await push({ practices: [practiceRow()] })
    await push({ practices: [practiceRow({ id: 'p2' })] })
    const again = await push({ practices: [practiceRow()] })

    expect(again.applied).toEqual(['p1'])
    expect(again.conflicts).toEqual([])
    expect(again.seqs).toEqual({ p1: 1 })
    expect(again.seq).toBe(2)
  })

  /** "Identical" is judged on the values the database would hold. */
  it('treats true and a stored 1 as the same value', async () => {
    const goal = {
      id: 'g1',
      practiceId: 'p1',
      targetDate: '2026-01-01',
      targetCount: null,
      rationale: '',
      active: 1,
      supersededAt: null,
      createdAt: '2025-01-01T00:00:00.000Z',
      updatedAt: '2025-01-01T00:00:00.000Z',
      deletedAt: null,
    }
    await push({ goals: [goal] })
    const again = await push({ goals: [{ ...goal, active: true }] })
    expect(again.applied).toEqual(['g1'])
    expect(again.seq).toBe(1)
  })

  /** A slow clock loses nothing when no other device touched the row. */
  it('accepts an edit to the version the sender saw, however old its time', async () => {
    await push({ practices: [practiceRow({ updatedAt: '2025-06-01T00:00:00.000Z' })] })
    const result = await push({
      practices: [practiceRow({ name: 'Edited', updatedAt: DAY_OLD, serverSeq: 1 })],
    })
    expect(result.applied).toEqual(['p1'])
    expect(result.seqs).toEqual({ p1: 2 })
    expect((await pull(0)).practices[0]).toMatchObject({ name: 'Edited', serverSeq: 2 })
  })

  /** This is how a restore brings back a row whose deletion had synced. */
  it('lets a live row replace the deletion its sender had seen', async () => {
    const deletedAt = '2025-06-01T00:00:00.000Z'
    await push({ practices: [practiceRow({ deletedAt, updatedAt: deletedAt })] })
    const result = await push({ practices: [practiceRow({ serverSeq: 1 })] })
    expect(result.applied).toEqual(['p1'])
    expect((await pull(0)).practices[0].deletedAt).toBe(null)
  })

  /** Changed separately, so the ordinary rules decide: the delete wins. */
  it('lets a delete beat a later edit made from an older version', async () => {
    const deletedAt = '2025-06-01T00:00:00.000Z'
    await push({ practices: [practiceRow()] })
    await push({ practices: [practiceRow({ deletedAt, updatedAt: deletedAt, serverSeq: 1 })] })
    const result = await push({
      practices: [
        practiceRow({ name: 'Late', updatedAt: '2025-07-01T00:00:00.000Z', serverSeq: 1 }),
      ],
    })
    expect(result.applied).toEqual([])
    expect(result.conflicts[0].server).toMatchObject({ deletedAt, serverSeq: 2 })
  })

  /** One push can carry rows whose numbers differ, so each gets its own. */
  it('returns each accepted row its own number', async () => {
    await push({ practices: [practiceRow()] })
    const result = await push({ practices: [practiceRow(), practiceRow({ id: 'p2' })] })
    expect(result.seqs).toEqual({ p1: 1, p2: 2 })
  })
})

describe('two pushes at the same moment', () => {
  /**
   * If both were given the same number, a third device that pulled between
   * them would have a watermark equal to it and never fetch the second.
   */
  it('gives them different numbers, and a third device sees both', async () => {
    let first
    let thirdDevice
    beforeNextWrite(async () => {
      first = await push({ practices: [practiceRow({ id: 'p1' })] })
      thirdDevice = await pull(0)
    })
    const second = await push({ practices: [practiceRow({ id: 'p2' })] })

    expect(first.seqs.p1).not.toBe(second.seqs.p2)
    expect(thirdDevice.practices.map((row) => row.id)).toEqual(['p1'])
    expect((await pull(thirdDevice.seq)).practices.map((row) => row.id)).toEqual(['p2'])
  })

  /**
   * The loser's row was compared with a version that no longer exists. Writing
   * it would erase the other device's change without either being told.
   */
  it('does not write, or claim to have written, a row changed in between', async () => {
    await push({ practices: [practiceRow()] })
    beforeNextWrite(() =>
      push({ practices: [practiceRow({ name: 'Got there first', serverSeq: 1 })] }),
    )
    const result = await push({
      practices: [practiceRow({ name: 'Too late', serverSeq: 1 }), practiceRow({ id: 'p2' })],
    })

    expect(result.applied).toEqual(['p2'])
    expect(result.conflicts).toEqual([])
    const names = (await pull(0)).practices.map((row) => row.name)
    expect(names).toContain('Got there first')
    expect(names).not.toContain('Too late')
  })

  /** The same, where the row did not exist when it was looked up. */
  it('does not overwrite a row created in between', async () => {
    beforeNextWrite(() => push({ practices: [practiceRow({ name: 'Got there first' })] }))
    const result = await push({ practices: [practiceRow({ name: 'Too late' })] })
    expect(result.applied).toEqual([])
    expect((await pull(0)).practices[0].name).toBe('Got there first')
  })
})

describe('size limits', () => {
  /** A refusal has to look like one, or the device records a success. */
  it('refuses 501 rows with an HTTP error and stores none of them', async () => {
    const response = await postRaw({ entries: entryRows('e', 501) })
    expect(response.status).toBe(413)
    expect((await response.json()).error).toMatch(/501/)
    expect((await pull(0)).entries).toEqual([])
  })

  /** The limit counts every table together, and 500 is allowed. */
  it('accepts exactly 500 rows across tables', async () => {
    const body = { practices: [practiceRow()], entries: entryRows('e', 499) }
    expect((await postRaw(body)).status).toBe(200)
    const extra = { practices: [practiceRow()], entries: entryRows('f', 500) }
    expect((await postRaw(extra)).status).toBe(413)
  })

  /** Follow the pages from zero, as a new device does. */
  async function pullEverything() {
    const pages = []
    let since = 0
    let more = true
    while (more) {
      const page = await pull(since)
      pages.push(page)
      since = page.seq
      more = page.more
    }
    return pages
  }

  /** A new device fetches its history in pages and misses nothing. */
  it('pages a pull of 2,500 rows without losing any', async () => {
    for (let index = 0; index < 5; index += 1) {
      await push({ entries: entryRows(`push${index}`, 500) })
    }
    const pages = await pullEverything()
    expect(pages.map((page) => page.entries.length)).toEqual([1000, 1000, 500])
    const ids = new Set(pages.flatMap((page) => page.entries.map((row) => row.id)))
    expect(ids.size).toBe(2500)
  })

  /**
   * The rows of one push share a number. Ending a page part-way through it
   * would set the watermark past the rest, and nothing would fetch them again.
   */
  it('runs a page on to the end of the push it stops in', async () => {
    for (let index = 0; index < 4; index += 1) {
      await push({
        practices: [practiceRow({ id: `p${index}` })],
        entries: entryRows(`push${index}`, 299),
      })
    }
    await push({ entries: entryRows('last', 10) })

    const pages = await pullEverything()
    expect(pages.map((page) => page.seq)).toEqual([4, 5])
    expect(pages[0].entries).toHaveLength(4 * 299)
    expect(pages[0].practices).toHaveLength(4)
    expect(pages[1].entries).toHaveLength(10)
  })

  /** A row rewritten while its page was being read turns up later instead. */
  it('does not lose a row that moves while a page is being read', async () => {
    await push({ practices: [practiceRow()] })
    beforeNextWrite(() => push({ practices: [practiceRow({ name: 'Moved', serverSeq: 1 })] }))
    const page = await pull(0)
    const rest = await pull(page.seq)
    expect([...page.practices, ...rest.practices].map((row) => row.name)).toContain('Moved')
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

  /**
   * An entry or goal with no practice, or an entry with no date, has no default
   * to fall back on. It is passed over, and the rows beside it are stored.
   */
  it('skips rows the database would refuse and stores the rest', async () => {
    const { seq, applied, conflicts } = await push({
      practices: [practiceRow()],
      entries: [
        entryRow('no-practice', { practiceId: null }),
        entryRow('no-date', { practiceDate: undefined }),
        entryRow('whole'),
      ],
      goals: [
        {
          id: 'no-practice',
          createdAt: practiceRow().createdAt,
          updatedAt: practiceRow().updatedAt,
        },
      ],
    })
    expect({ seq, applied, conflicts }).toEqual({ seq: 1, applied: ['p1', 'whole'], conflicts: [] })
    const stored = await pull(0)
    expect(stored.entries.map((row) => row.id)).toEqual(['whole'])
    expect(stored.goals).toEqual([])
  })

  /**
   * A row from an old backup can lack a field the database requires. It takes
   * the column's default; failing would take every other row down with it.
   */
  it('fills a missing required field with its default', async () => {
    const result = await push({ practices: [practiceRow({ description: null, color: undefined })] })
    expect(result.applied).toEqual(['p1'])
    expect((await pull(0)).practices[0]).toMatchObject({ description: '', color: '#A3543D' })
  })

  /** An unknown table name in the payload is ignored entirely. */
  it('ignores unknown tables', async () => {
    const result = await push({ nonsense: [{ id: 'x' }] })
    expect(result.applied).toEqual([])
  })
})
