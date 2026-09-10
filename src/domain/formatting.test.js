/**
 * Formatting tests.
 *
 * Rationale: formatting a `YYYY-MM-DD` by handing it to `new Date()` and
 * reading local parts shifts it by a day for anyone west of Greenwich. That
 * is the same class of bug the entire date layer exists to prevent, and it
 * would reappear here — in the one place the user actually reads the date —
 * if these were not pinned.
 */
import { describe, expect, it } from 'vitest'
import {
  formatCount,
  formatDistance,
  formatDuration,
  formatMediumDate,
  formatPaceGap,
  formatPercent,
  formatRate,
} from './formatting.js'

describe('date formatting', () => {
  /** The civil date is rendered as itself, in any host timezone. */
  it('does not shift a civil date', () => {
    expect(formatMediumDate('2025-01-01')).toContain('1')
    expect(formatMediumDate('2025-01-01')).toContain('2025')
    expect(formatMediumDate('2025-01-01')).not.toContain('2024')
    expect(formatMediumDate('2025-12-31')).not.toContain('2026')
  })

  /** Empty input renders as empty, not "Invalid Date". */
  it('tolerates missing dates', () => {
    expect(formatMediumDate(null)).toBe('')
    expect(formatMediumDate('')).toBe('')
  })
})

describe('formatCount', () => {
  /** Six figures are unreadable without separators. */
  it('separates thousands', () => {
    expect(formatCount(111111)).toBe('111,111')
    expect(formatCount(0)).toBe('0')
  })

  /** Corrections read as corrections. */
  it('renders a negative with a proper minus sign', () => {
    expect(formatCount(-500)).toBe('−500')
  })

  /** Signed mode is opt-in, for deltas. */
  it('adds a plus only when asked', () => {
    expect(formatCount(500, { signed: true })).toBe('+500')
    expect(formatCount(500)).toBe('500')
  })
})

describe('formatDuration', () => {
  /**
   * Deliberately coarse. An estimate accurate to the day would be false
   * precision, and rendering it as one invites belief in it.
   */
  it('coarsens as the span grows', () => {
    expect(formatDuration(1)).toBe('1 day')
    expect(formatDuration(9)).toBe('9 days')
    expect(formatDuration(21)).toBe('3 weeks')
    expect(formatDuration(180)).toBe('6 months')
    expect(formatDuration(1096)).toBe('3 years')
  })

  /** Zero is today, not "0 days". */
  it('renders zero as today', () => {
    expect(formatDuration(0)).toBe('today')
  })
})

describe('formatDistance', () => {
  /** Forwards and backwards read naturally. */
  it('describes a span in either direction', () => {
    expect(formatDistance('2025-01-01', '2025-01-01')).toBe('today')
    expect(formatDistance('2025-01-01', '2025-01-02')).toBe('tomorrow')
    expect(formatDistance('2025-01-02', '2025-01-01')).toBe('yesterday')
    expect(formatDistance('2025-01-01', '2025-07-01')).toBe('in about 6 months')
    expect(formatDistance('2025-07-01', '2025-01-01')).toBe('6 months ago')
  })
})

describe('formatPaceGap', () => {
  /** The gap is stated in days, not counts. */
  it('renders the gap in days', () => {
    expect(formatPaceGap(4.2)).toBe('4 days ahead')
    expect(formatPaceGap(-4.2)).toBe('4 days behind')
    expect(formatPaceGap(1)).toBe('1 day ahead')
  })

  /** Inside a day either way is simply on track — no nagging at the margin. */
  it('treats a sub-day gap as on track', () => {
    expect(formatPaceGap(0.4)).toBe('on track')
    expect(formatPaceGap(-0.9)).toBe('on track')
  })

  /** A long gap coarsens like any other duration. */
  it('coarsens a long gap', () => {
    expect(formatPaceGap(-45)).toBe('6 weeks behind')
  })
})

describe('numbers', () => {
  /** Rates are rarely whole; large ones do not need decimals. */
  it('formats rates at a sensible precision', () => {
    expect(formatRate(12.345)).toBe('12.3')
    expect(formatRate(1234.5)).toBe('1,235')
    expect(formatRate(0)).toBe('0')
  })

  /**
   * A missing rate is an em dash, never a zero. "0/day" says the practitioner
   * did nothing; "—" says there is nothing to compute from yet.
   */
  it('distinguishes a missing rate from a rate of zero', () => {
    expect(formatRate(null)).toBe('—')
    expect(formatRate(undefined)).toBe('—')
    expect(formatRate(0)).toBe('0')
    expect(formatPercent(null)).toBe('—')
  })

  /** Percentages carry one decimal, so slow progress still visibly moves. */
  it('formats percentages', () => {
    expect(formatPercent(0.4567)).toBe('45.7%')
    expect(formatPercent(1)).toBe('100.0%')
  })
})
