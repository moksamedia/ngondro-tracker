/**
 * Merge tests.
 *
 * Rationale: this is the piece that corrupts data silently when it is wrong,
 * and it is fully testable with two plain objects and no server — so it is
 * written and tested before any code that moves bytes over a wire. The rules
 * matter less for being right than for being *decided*: one device editing an
 * entry while another deletes it is close to hypothetical for a single user,
 * but the outcome must not depend on whichever branch happens to run first.
 */
import { describe, expect, it } from 'vitest'
import {
  clampIncoming,
  clampUpdatedAt,
  isTombstone,
  mergeBatch,
  mergeRecord,
  resolvePush,
} from './merge.js'

const row = (overrides = {}) => ({
  id: 'e1',
  practiceId: 'p1',
  count: 108,
  updatedAt: '2025-06-01T00:00:00.000Z',
  deletedAt: null,
  serverSeq: null,
  dirty: 0,
  ...overrides,
})

describe('mergeRecord', () => {
  /** A row the client has never seen is simply adopted. */
  it('adopts a remote row with no local counterpart', () => {
    const remote = row()
    expect(mergeRecord(null, remote)).toBe(remote)
  })

  /** And a local-only row survives a pull that does not mention it. */
  it('keeps a local row when there is no remote', () => {
    const local = row()
    expect(mergeRecord(local, null)).toBe(local)
  })

  /** Plain last-write-wins when neither side is deleted. */
  it('prefers the newer updatedAt when neither side is deleted', () => {
    const local = row({ updatedAt: '2025-06-01T00:00:00.000Z', count: 108 })
    const remote = row({ updatedAt: '2025-06-02T00:00:00.000Z', count: 216 })
    expect(mergeRecord(local, remote)).toBe(remote)
    expect(mergeRecord(remote, local)).toBe(remote)
  })

  /**
   * Delete wins over a newer edit. Written down and tested rather than left
   * to chance, in both directions.
   */
  it('lets a remote delete beat a newer local edit', () => {
    const local = row({ updatedAt: '2025-06-10T00:00:00.000Z' })
    const remoteDelete = row({
      updatedAt: '2025-06-01T00:00:00.000Z',
      deletedAt: '2025-06-01T00:00:00.000Z',
    })
    expect(mergeRecord(local, remoteDelete)).toBe(remoteDelete)
  })

  /** ...and the reverse. */
  it('lets a local delete beat a newer remote edit', () => {
    const localDelete = row({
      updatedAt: '2025-06-01T00:00:00.000Z',
      deletedAt: '2025-06-01T00:00:00.000Z',
    })
    const remote = row({ updatedAt: '2025-06-10T00:00:00.000Z' })
    expect(mergeRecord(localDelete, remote)).toBe(localDelete)
  })

  /** When both sides are tombstones, the ordinary timestamp rule resumes. */
  it('falls back to timestamps when both sides are deleted', () => {
    const early = row({
      updatedAt: '2025-06-01T00:00:00.000Z',
      deletedAt: '2025-06-01T00:00:00.000Z',
    })
    const late = row({
      updatedAt: '2025-06-10T00:00:00.000Z',
      deletedAt: '2025-06-10T00:00:00.000Z',
    })
    expect(mergeRecord(early, late)).toBe(late)
  })

  /** Ties go to local, which is what makes a replayed pull a no-op. */
  it('keeps local on an exact tie', () => {
    const local = row()
    expect(mergeRecord(local, row())).toBe(local)
  })

  /** A tombstone is an ordinary row with deletedAt set — nothing special. */
  it('recognises a tombstone', () => {
    expect(isTombstone(row({ deletedAt: '2025-06-01T00:00:00.000Z' }))).toBe(true)
    expect(isTombstone(row())).toBe(false)
    expect(isTombstone(null)).toBe(false)
  })

  /** A malformed timestamp loses rather than throwing or winning by NaN. */
  it('does not let an unparseable timestamp win', () => {
    const local = row({ updatedAt: '2025-06-01T00:00:00.000Z' })
    const broken = row({ updatedAt: 'not a date' })
    expect(mergeRecord(local, broken)).toBe(local)
  })
})

describe('mergeBatch', () => {
  /**
   * A locally dirty row has a write the server has not accepted yet, so a
   * pulled version is by definition behind it. It stays put and goes out on
   * the next push.
   */
  it('does not clobber a locally dirty row', () => {
    const local = new Map([
      ['e1', row({ updatedAt: '2025-06-01T00:00:00.000Z', dirty: 1, count: 500 })],
    ])
    const result = mergeBatch(local, [row({ updatedAt: '2025-06-05T00:00:00.000Z', count: 108 })])
    expect(result.writes).toHaveLength(0)
    expect(result.skipped).toEqual([{ id: 'e1', reason: 'dirty' }])
  })

  /**
   * A row with nothing unsent takes the server's version whichever clock reads
   * later. Comparing them would ignore an edit the server had accepted from a
   * device whose clock runs slow, and leave the two devices apart for good.
   */
  it('takes the server version over a clean local row, whatever the clocks say', () => {
    for (const updatedAt of ['2025-06-05T00:00:00.000Z', '2025-05-01T00:00:00.000Z']) {
      const local = new Map([['e1', row({ count: 108, serverSeq: 1 })]])
      const result = mergeBatch(local, [row({ updatedAt, count: 216, serverSeq: 2 })])
      expect(result.writes).toHaveLength(1)
      expect(result.writes[0]).toMatchObject({ count: 216, updatedAt, serverSeq: 2 })
    }
  })

  /** A deletion undone elsewhere arrives as an ordinary live row. */
  it('takes a live row over a clean local tombstone', () => {
    const local = new Map([['e1', row({ deletedAt: '2025-06-01T00:00:00.000Z', serverSeq: 1 })]])
    expect(mergeBatch(local, [row({ serverSeq: 2 })]).writes[0].deletedAt).toBe(null)
  })

  /** Anything arriving from the server is, by definition, on the server. */
  it('clears the dirty flag on rows it writes', () => {
    const local = new Map()
    const result = mergeBatch(local, [row({ dirty: 1 })])
    expect(result.writes[0].dirty).toBe(0)
  })

  /**
   * Pull must be idempotent: replaying the same response changes nothing, so
   * an interrupted sync can resume by re-fetching rather than by reasoning
   * about what it already applied.
   */
  it('is idempotent when the same batch is applied twice', () => {
    const remote = [row({ updatedAt: '2025-06-05T00:00:00.000Z', count: 216, serverSeq: 2 })]
    const local = new Map([['e1', row({ count: 108, serverSeq: 1 })]])

    const first = mergeBatch(local, remote)
    expect(first.writes).toHaveLength(1)
    for (const write of first.writes) local.set(write.id, write)

    const second = mergeBatch(local, remote)
    expect(second.writes).toHaveLength(0)
  })

  /**
   * The same number is the same version. A clicker count recalculated here
   * must not be put back to the server's copy of it on every pull.
   */
  it('leaves a row alone when it is already at that number', () => {
    const local = new Map([['e1', row({ count: 50, serverSeq: 2 })]])
    expect(mergeBatch(local, [row({ count: 100, serverSeq: 2 })]).writes).toEqual([])
  })

  /** Tombstones travel as complete rows and merge by the same rules. */
  it('applies an incoming tombstone', () => {
    const local = new Map([['e1', row({ updatedAt: '2025-06-10T00:00:00.000Z' })]])
    const result = mergeBatch(local, [
      row({ updatedAt: '2025-06-01T00:00:00.000Z', deletedAt: '2025-06-01T00:00:00.000Z' }),
    ])
    expect(result.writes).toHaveLength(1)
    expect(result.writes[0].deletedAt).toBe('2025-06-01T00:00:00.000Z')
  })
})

describe('clampUpdatedAt', () => {
  /**
   * Without this clamp, one device with a badly wrong clock wins every
   * conflict from then on — including ones dated years in the future — and
   * the failure is invisible until the data is already wrong.
   */
  it('clamps a timestamp far in the future to the server clock plus tolerance', () => {
    const clamped = clampUpdatedAt('2099-01-01T00:00:00.000Z', new Date('2025-06-01T00:00:00.000Z'))
    expect(clamped).toBe('2025-06-01T00:05:00.000Z')
  })

  /** A slightly fast clock is within tolerance and passes through. */
  it('leaves a timestamp within tolerance alone', () => {
    const stamp = '2025-06-01T00:02:00.000Z'
    expect(clampUpdatedAt(stamp, new Date('2025-06-01T00:00:00.000Z'))).toBe(stamp)
  })

  /** Timestamps in the past are never touched — only the future is suspect. */
  it('leaves past timestamps alone', () => {
    const stamp = '2020-01-01T00:00:00.000Z'
    expect(clampUpdatedAt(stamp, new Date('2025-06-01T00:00:00.000Z'))).toBe(stamp)
  })

  /**
   * The consequence that matters: after clamping, a device with a runaway
   * clock stops winning every subsequent conflict.
   */
  it('stops a runaway clock from winning every future conflict', () => {
    const serverNow = new Date('2025-06-01T00:00:00.000Z')
    const skewed = clampIncoming(
      [row({ updatedAt: '2099-01-01T00:00:00.000Z', count: 1 })],
      serverNow,
    )[0]
    const honest = row({ updatedAt: '2025-06-02T00:00:00.000Z', count: 2 })
    expect(mergeRecord(skewed, honest)).toBe(honest)
    expect(skewed.updatedAtClamped).toBe(true)
  })

  /** An unparseable timestamp is replaced rather than allowed to be Infinity. */
  it('replaces an unparseable timestamp with the server clock', () => {
    expect(clampUpdatedAt('nonsense', new Date('2025-06-01T00:00:00.000Z'))).toBe(
      '2025-06-01T00:00:00.000Z',
    )
  })
})

describe('resolvePush', () => {
  const COLUMNS = ['id', 'practiceId', 'count', 'inputMode', 'updatedAt', 'deletedAt']
  const resolve = (stored, incoming) => resolvePush(stored, incoming, COLUMNS)

  /** Rule 1: a row the server has never seen is accepted. */
  it('accepts an unseen row', () => {
    const incoming = row()
    expect(resolve(null, incoming)).toEqual({ outcome: 'accept', record: incoming })
  })

  /**
   * Rule 2: the same row arriving again is a retry after a lost response, or a
   * deliberate re-send. Nobody changed anything, so it is not a conflict.
   */
  it('reports an identical row as unchanged, whatever number it carries', () => {
    const stored = row({ serverSeq: 7 })
    expect(resolve(stored, row({ serverSeq: null })).outcome).toBe('unchanged')
    expect(resolve(stored, row({ serverSeq: 3 })).outcome).toBe('unchanged')
    expect(resolve(stored, row({ serverSeq: null })).record.serverSeq).toBe(7)
  })

  /**
   * A clicker entry's count is worked out on each device, so two copies of one
   * entry can rightly hold different counts. That is not a difference.
   */
  it('ignores the calculated count of a clicker entry, and only that', () => {
    const stored = row({ inputMode: 'meter', count: 100, serverSeq: 7 })
    expect(resolve(stored, row({ inputMode: 'meter', count: 50 })).outcome).toBe('unchanged')
    expect(resolve(stored, row({ inputMode: 'count', count: 50 })).outcome).toBe('conflict')
    const typed = row({ inputMode: 'count', count: 100, serverSeq: 7 })
    expect(resolve(typed, row({ inputMode: 'count', count: 50 })).outcome).toBe('conflict')
  })

  /**
   * Rule 3: no other device has changed the row since the sender last saw it,
   * so there is nothing to arbitrate and the sender's clock does not matter.
   */
  it('accepts an edit based on the stored version even when its clock is slow', () => {
    const stored = row({ updatedAt: '2025-06-10T00:00:00.000Z', serverSeq: 7 })
    const incoming = row({ updatedAt: '2025-06-09T00:00:00.000Z', count: 300, serverSeq: 7 })
    expect(resolve(stored, incoming)).toEqual({ outcome: 'accept', record: incoming })
  })

  /** Rule 3 again: a restore made after seeing the deletion undoes it. */
  it('accepts a live row over the deletion its sender had seen', () => {
    const stored = row({ deletedAt: '2025-06-01T00:00:00.000Z', serverSeq: 7 })
    expect(resolve(stored, row({ serverSeq: 7 })).outcome).toBe('accept')
  })

  /** Two rows that have never been numbered have not been seen by anyone. */
  it('does not treat a missing number as a match', () => {
    const stored = row({ updatedAt: '2025-06-10T00:00:00.000Z', serverSeq: null })
    const incoming = row({ updatedAt: '2025-06-01T00:00:00.000Z', count: 1, serverSeq: null })
    expect(resolve(stored, incoming).outcome).toBe('conflict')
  })

  /** Rule 4: changed separately on two devices, so the later edit wins. */
  it('accepts a newer row changed separately', () => {
    const stored = row({ updatedAt: '2025-06-01T00:00:00.000Z', serverSeq: 7 })
    const incoming = row({ updatedAt: '2025-06-05T00:00:00.000Z', serverSeq: 3 })
    expect(resolve(stored, incoming).outcome).toBe('accept')
  })

  /**
   * A stale push is rejected with the server's version attached, so the
   * client can overwrite locally and stop retrying rather than looping.
   */
  it('rejects a stale row and returns the server version', () => {
    const stored = row({ updatedAt: '2025-06-10T00:00:00.000Z', count: 999, serverSeq: 7 })
    const incoming = row({ updatedAt: '2025-06-01T00:00:00.000Z', count: 108, serverSeq: 3 })
    const result = resolve(stored, incoming)
    expect(result.outcome).toBe('conflict')
    expect(result.record.count).toBe(999)
  })

  /** A tie keeps what is stored, so which device syncs first does not matter twice. */
  it('keeps the stored row on a tie', () => {
    const stored = row({ count: 1, serverSeq: 7 })
    expect(resolve(stored, row({ count: 2, serverSeq: 3 })).outcome).toBe('conflict')
  })

  /** Between separate changes a delete beats a later edit, both ways round. */
  it('lets a delete beat a later edit when the two were separate', () => {
    const live = { updatedAt: '2025-06-10T00:00:00.000Z' }
    const deleted = {
      updatedAt: '2025-06-01T00:00:00.000Z',
      deletedAt: '2025-06-01T00:00:00.000Z',
    }
    const edit = resolve(row({ ...deleted, serverSeq: 7 }), row({ ...live, serverSeq: 3 }))
    expect(edit.outcome).toBe('conflict')
    const removal = resolve(row({ ...live, serverSeq: 7 }), row({ ...deleted, serverSeq: 3 }))
    expect(removal.outcome).toBe('accept')
  })
})
