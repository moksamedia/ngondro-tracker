/**
 * Civil-date arithmetic tests.
 *
 * Rationale: every aggregation key in this application is a `YYYY-MM-DD`
 * string, and a practice runs for years. An off-by-one here moves entries
 * between days silently and permanently, and it would surface as a wrong
 * total months later with nothing to point at. The daylight-saving cases are
 * the ones that catch a naive `+ 24 hours` implementation.
 */
import { describe, expect, it } from 'vitest'
import {
  addDays,
  dayOfWeek,
  daysBetween,
  eachDay,
  fromDayNumber,
  isISODate,
  maxDate,
  minDate,
  startOfMonth,
  startOfWeek,
  toDayNumber,
} from './dateUtils.js'

describe('isISODate', () => {
  /** Well-formed real dates pass. */
  it('accepts a valid date', () => {
    expect(isISODate('2025-06-11')).toBe(true)
    expect(isISODate('2024-02-29')).toBe(true)
  })

  /** A date that matches the shape but does not exist must be rejected, or it
   * would round-trip through `Date` into the following month unnoticed. */
  it('rejects a non-existent date', () => {
    expect(isISODate('2025-02-30')).toBe(false)
    expect(isISODate('2023-02-29')).toBe(false)
    expect(isISODate('2025-13-01')).toBe(false)
  })

  /** Non-strings and wrong shapes are rejected rather than coerced. */
  it('rejects malformed input', () => {
    expect(isISODate('2025-6-11')).toBe(false)
    expect(isISODate('11/06/2025')).toBe(false)
    expect(isISODate(20250611)).toBe(false)
    expect(isISODate(null)).toBe(false)
  })
})

describe('day numbers', () => {
  /** The epoch anchors the whole scheme; if this drifts, everything does. */
  it('anchors on the unix epoch', () => {
    expect(toDayNumber('1970-01-01')).toBe(0)
    expect(fromDayNumber(0)).toBe('1970-01-01')
  })

  /** Round-tripping must be lossless across leap years and century boundaries. */
  it('round-trips', () => {
    for (const date of ['2000-02-29', '2024-02-29', '2025-12-31', '2099-01-01']) {
      expect(fromDayNumber(toDayNumber(date))).toBe(date)
    }
  })
})

describe('addDays', () => {
  /**
   * The spring-forward day is 23 hours long in local time. Adding 24 hours to a
   * local Date lands back on the same calendar day; adding a day-number does not.
   */
  it('crosses a daylight-saving spring-forward without stalling', () => {
    expect(addDays('2025-03-08', 1)).toBe('2025-03-09')
    expect(addDays('2025-03-09', 1)).toBe('2025-03-10')
  })

  /** The autumn day is 25 hours long and is where naive code skips a day. */
  it('crosses a daylight-saving fall-back without skipping', () => {
    expect(addDays('2025-11-01', 1)).toBe('2025-11-02')
    expect(addDays('2025-11-02', 1)).toBe('2025-11-03')
  })

  /** Month, year and leap-day boundaries. */
  it('crosses month and year boundaries', () => {
    expect(addDays('2025-01-31', 1)).toBe('2025-02-01')
    expect(addDays('2025-12-31', 1)).toBe('2026-01-01')
    expect(addDays('2024-02-28', 1)).toBe('2024-02-29')
    expect(addDays('2025-02-28', 1)).toBe('2025-03-01')
  })

  /** Negative shifts move backwards symmetrically. */
  it('shifts backwards', () => {
    expect(addDays('2025-01-01', -1)).toBe('2024-12-31')
    expect(addDays('2025-03-10', -30)).toBe('2025-02-08')
  })
})

describe('daysBetween', () => {
  /** Exclusive of the start, so callers add 1 where they mean an inclusive span. */
  it('counts whole days exclusive of the start', () => {
    expect(daysBetween('2025-01-01', '2025-01-01')).toBe(0)
    expect(daysBetween('2025-01-01', '2025-01-02')).toBe(1)
    expect(daysBetween('2025-01-01', '2025-12-31')).toBe(364)
  })

  /** A target date in the past yields a negative span, which the pace
   * calculation relies on to detect the overdue state. */
  it('is negative when reversed', () => {
    expect(daysBetween('2025-06-01', '2025-05-01')).toBe(-31)
  })

  /** Spans across a DST boundary are still whole days. */
  it('is unaffected by daylight saving', () => {
    expect(daysBetween('2025-03-08', '2025-03-10')).toBe(2)
    expect(daysBetween('2025-11-01', '2025-11-03')).toBe(2)
  })
})

describe('eachDay', () => {
  /** Inclusive of both ends — this drives the dense daily series. */
  it('is inclusive at both ends', () => {
    expect(eachDay('2025-01-01', '2025-01-03')).toEqual(['2025-01-01', '2025-01-02', '2025-01-03'])
    expect(eachDay('2025-01-01', '2025-01-01')).toEqual(['2025-01-01'])
  })

  /** A reversed range is empty rather than an error or an infinite loop. */
  it('returns nothing for a reversed range', () => {
    expect(eachDay('2025-01-03', '2025-01-01')).toEqual([])
  })
})

describe('week and month starts', () => {
  /** 2025-06-11 is a Wednesday. */
  it('reports the day of week', () => {
    expect(dayOfWeek('2025-06-11')).toBe(3)
    expect(dayOfWeek('2025-06-08')).toBe(0)
  })

  /** A Sunday belongs to the week that began the previous Monday. */
  it('resolves a monday week start', () => {
    expect(startOfWeek('2025-06-11', 1)).toBe('2025-06-09')
    expect(startOfWeek('2025-06-08', 1)).toBe('2025-06-02')
  })

  /** Sunday-start weeks are also supported, per the `weekStart` setting. */
  it('resolves a sunday week start', () => {
    expect(startOfWeek('2025-06-11', 0)).toBe('2025-06-08')
    expect(startOfWeek('2025-06-08', 0)).toBe('2025-06-08')
  })

  /** Month bucketing for the monthly bars. */
  it('resolves the start of a month', () => {
    expect(startOfMonth('2025-06-11')).toBe('2025-06-01')
  })
})

describe('minDate / maxDate', () => {
  /** Used to reconcile a declared start date against the first entry. */
  it('picks the earlier and later date', () => {
    expect(minDate('2025-06-01', '2025-01-01')).toBe('2025-01-01')
    expect(maxDate('2025-06-01', '2025-01-01')).toBe('2025-06-01')
  })

  /** A missing operand loses, so a practice with no entries still resolves. */
  it('tolerates nullish operands', () => {
    expect(minDate(null, '2025-01-01')).toBe('2025-01-01')
    expect(minDate('2025-01-01', null)).toBe('2025-01-01')
    expect(maxDate(null, null)).toBe(null)
  })
})
