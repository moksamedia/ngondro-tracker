/**
 * Counting-semantics tests.
 *
 * Rationale: the meter chain is the one piece of entry handling that is not
 * self-evident. Deltas are canonical and readings are kept only for auditing,
 * so an edited or back-dated reading invalidates everything after it. If the
 * recompute is wrong the totals drift quietly and there is no way to notice
 * short of re-adding the whole history by hand.
 */
import { describe, expect, it } from 'vitest'
import {
  applyMeterChain,
  meterAnomalies,
  orderEntriesChronologically,
  quickAddOptions,
  recomputeMeterChain,
  resolveEntryCount,
} from './counting.js'

const meter = (id, practiceDate, meterReading, occurredAt = null) => ({
  id,
  practiceDate,
  meterReading,
  occurredAt,
  inputMode: 'meter',
  createdAt: `2025-01-01T00:00:0${id.length}.000Z`,
  deletedAt: null,
})

describe('quickAddOptions', () => {
  /** Plain raw-count shortcuts: a correction, a sitting, a long one. */
  it('offers raw count shortcuts', () => {
    expect(quickAddOptions().map((option) => option.count)).toEqual([10, 100, 500])
    expect(quickAddOptions().every((option) => option.inputMode === 'count')).toBe(true)
  })
})

describe('resolveEntryCount', () => {
  /** Plain count mode passes the typed value through. */
  it('passes a plain count through', () => {
    expect(resolveEntryCount({ inputMode: 'count', inputValue: 250 })).toBe(250)
  })

  /** Meter mode is the difference against the previous reading. */
  it('derives a meter delta from the previous reading', () => {
    expect(
      resolveEntryCount({ inputMode: 'meter', meterReading: 14600, previousReading: 14300 }),
    ).toBe(300)
  })

  /**
   * With no previous reading there is nothing to subtract. "My clicker reads
   * 14,300" says nothing about how much was done since tracking began, so the
   * first reading sets a baseline and contributes zero — counts from before
   * tracking belong in `openingBalance`.
   */
  it('treats the first meter reading as a baseline worth zero', () => {
    expect(
      resolveEntryCount({ inputMode: 'meter', meterReading: 14300, previousReading: null }),
    ).toBe(0)
  })

  /** Negative counts are permitted for corrections. */
  it('permits a negative count', () => {
    expect(resolveEntryCount({ inputMode: 'count', inputValue: -50 })).toBe(-50)
  })
})

describe('orderEntriesChronologically', () => {
  /**
   * Order must never depend on what order IndexedDB happened to return rows
   * in, or the meter chain would produce different totals on different reads.
   */
  it('orders by practice date, then occurrence, then creation', () => {
    const entries = [
      { id: 'c', practiceDate: '2025-01-03', occurredAt: null, createdAt: '2025-01-03T10:00:00Z' },
      { id: 'a', practiceDate: '2025-01-01', occurredAt: null, createdAt: '2025-01-01T10:00:00Z' },
      {
        id: 'b2',
        practiceDate: '2025-01-02',
        occurredAt: '2025-01-02T09:00:00Z',
        createdAt: '2025-01-02T20:00:00Z',
      },
      { id: 'b1', practiceDate: '2025-01-02', occurredAt: null, createdAt: '2025-01-02T08:00:00Z' },
    ]
    expect(orderEntriesChronologically(entries).map((entry) => entry.id)).toEqual([
      'a',
      'b1',
      'b2',
      'c',
    ])
  })
})

describe('recomputeMeterChain', () => {
  /** A straightforward ascending chain: baseline, then deltas. */
  it('derives deltas from successive readings', () => {
    const chain = recomputeMeterChain([
      meter('a', '2025-01-01', 14300),
      meter('b', '2025-01-02', 14600),
      meter('c', '2025-01-03', 15000),
    ])
    expect(chain.map((link) => link.count)).toEqual([0, 300, 400])
    expect(chain[0].isBaseline).toBe(true)
  })

  /** Input order is irrelevant; the chain sorts before walking. */
  it('is independent of input order', () => {
    const forwards = recomputeMeterChain([
      meter('a', '2025-01-01', 14300),
      meter('b', '2025-01-02', 14600),
      meter('c', '2025-01-03', 15000),
    ])
    const shuffled = recomputeMeterChain([
      meter('c', '2025-01-03', 15000),
      meter('a', '2025-01-01', 14300),
      meter('b', '2025-01-02', 14600),
    ])
    expect(shuffled).toEqual(forwards)
  })

  /**
   * The specification case: inserting a reading mid-history must recompute
   * every delta downstream of it, not just the inserted row.
   */
  it('recomputes downstream deltas when a reading is inserted mid-history', () => {
    const before = recomputeMeterChain([
      meter('a', '2025-01-01', 14300),
      meter('c', '2025-01-03', 15000),
    ])
    expect(before.map((link) => link.count)).toEqual([0, 700])

    const after = recomputeMeterChain([
      meter('a', '2025-01-01', 14300),
      meter('b', '2025-01-02', 14600),
      meter('c', '2025-01-03', 15000),
    ])
    // 'c' was 700 and is now 400: the insert took 300 of it.
    expect(after.map((link) => [link.id, link.count])).toEqual([
      ['a', 0],
      ['b', 300],
      ['c', 400],
    ])
  })

  /** Editing a reading likewise reflows everything after it. */
  it('recomputes downstream deltas when a reading is edited', () => {
    const edited = recomputeMeterChain([
      meter('a', '2025-01-01', 14300),
      meter('b', '2025-01-02', 14800),
      meter('c', '2025-01-03', 15000),
    ])
    expect(edited.map((link) => link.count)).toEqual([0, 500, 200])
  })

  /** Deleting the middle reading hands its counts to the next one. */
  it('recomputes when a reading is tombstoned', () => {
    const chain = recomputeMeterChain([
      meter('a', '2025-01-01', 14300),
      { ...meter('b', '2025-01-02', 14600), deletedAt: '2025-02-01T00:00:00Z' },
      meter('c', '2025-01-03', 15000),
    ])
    expect(chain.map((link) => [link.id, link.count])).toEqual([
      ['a', 0],
      ['c', 700],
    ])
  })

  /**
   * A reading below its predecessor means the clicker was reset, rolled over,
   * or mistyped. Guessing which would be worse than flagging it, so the raw
   * delta stands and the anomaly is surfaced for the UI.
   */
  it('flags a reading that goes backwards rather than guessing', () => {
    const entries = [
      meter('a', '2025-01-01', 14300),
      meter('b', '2025-01-02', 14600),
      meter('c', '2025-01-03', 200),
    ]
    expect(meterAnomalies(entries).map((link) => link.id)).toEqual(['c'])
    expect(recomputeMeterChain(entries)[2].count).toBe(-14400)
  })

  /** Non-meter entries are untouched by the chain. */
  it('leaves plain count entries alone', () => {
    const entries = [
      {
        id: 'x',
        practiceDate: '2025-01-01',
        inputMode: 'count',
        count: 500,
        createdAt: '2025-01-01T00:00:00Z',
      },
      meter('a', '2025-01-02', 14300),
      meter('b', '2025-01-03', 14600),
    ]
    const applied = applyMeterChain(entries)
    expect(applied.find((entry) => entry.id === 'x').count).toBe(500)
    expect(applied.find((entry) => entry.id === 'b').count).toBe(300)
  })
})
