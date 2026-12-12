/**
 * Amounts: one stored number, two ways of reading it.
 *
 * Rationale: a timed practice keeps minutes in the same field a counted one
 * keeps repetitions, so the only thing standing between "100h" and "6,000" is
 * this module. The counted half matters as much as the timed half — it has to
 * read exactly as it did before time existed.
 */
import { describe, expect, it } from 'vitest'
import {
  amountUnit,
  formatAmount,
  formatAmountRate,
  formatMinutes,
  isTimed,
  quickAddOptions,
} from './amounts.js'

const counted = { kind: 'counted', unit: 'prostrations', targetCount: 111111 }
const timed = { kind: 'timed', unit: 'minutes', targetCount: 6000 }

describe('formatMinutes', () => {
  it('writes hours and minutes, dropping whichever is empty', () => {
    expect(formatMinutes(45)).toBe('45m')
    expect(formatMinutes(60)).toBe('1h')
    expect(formatMinutes(3750)).toBe('62h 30m')
    expect(formatMinutes(6000)).toBe('100h')
    expect(formatMinutes(0)).toBe('0m')
  })

  /** Rounding must carry: 59.6 minutes is an hour, never "60m". */
  it('carries a rounded minute into the hour', () => {
    expect(formatMinutes(59.6)).toBe('1h')
    expect(formatMinutes(119.7)).toBe('2h')
  })

  it('signs corrections the way counts are signed', () => {
    expect(formatMinutes(-90)).toBe('−1h 30m')
    expect(formatMinutes(90, { signed: true })).toBe('+1h 30m')
  })

  it('separates thousands of hours', () => {
    expect(formatMinutes(60000)).toBe('1,000h')
  })
})

describe('formatAmount', () => {
  it('reads the same number by the kind of practice', () => {
    expect(formatAmount(6000, timed)).toBe('100h')
    expect(formatAmount(6000, counted)).toBe('6,000')
    expect(formatAmount(-108, counted)).toBe('−108')
  })

  /** Rows written before `kind` was used, and no practice at all, are counts. */
  it('falls back to a count', () => {
    expect(isTimed(null)).toBe(false)
    expect(formatAmount(6000, {})).toBe('6,000')
    expect(formatAmount(6000, null)).toBe('6,000')
  })
})

describe('formatAmountRate', () => {
  it('rounds to a whole repetition or minute', () => {
    expect(formatAmountRate(107.6, counted)).toBe('108')
    expect(formatAmountRate(42.9, timed)).toBe('43m')
  })

  /** Three retreat days in a year is not none a day. */
  it('says less than one rather than rounding down to nothing', () => {
    expect(formatAmountRate(3 / 365, counted)).toBe('<1')
    expect(formatAmountRate(0.3, timed)).toBe('<1m')
    expect(formatAmountRate(0.6, counted)).toBe('1')
    expect(formatAmountRate(0, counted)).toBe('0')
    expect(formatAmountRate(0, timed)).toBe('0m')
  })

  /** "0m" would say no practice was done; nothing is known yet. */
  it('shows a missing rate as a dash for both', () => {
    expect(formatAmountRate(null, counted)).toBe('—')
    expect(formatAmountRate(null, timed)).toBe('—')
  })
})

describe('amountUnit', () => {
  it('names the repetition, and stays quiet for time', () => {
    expect(amountUnit(counted)).toBe('prostrations')
    expect(amountUnit(timed)).toBe('')
  })
})

describe('quickAddOptions', () => {
  const labels = (practice) => quickAddOptions(practice).map((option) => option.label)

  it('spreads the steps from a correction to a long session', () => {
    expect(labels(counted)).toEqual(['+10', '+100', '+500'])
    expect(quickAddOptions().map((option) => option.count)).toEqual([10, 100, 500])
    expect(quickAddOptions().every((option) => option.inputMode === 'count')).toBe(true)
  })

  it('offers lengths of time for a timed practice, stored as minutes', () => {
    expect(labels(timed)).toEqual(['+15m', '+30m', '+1h'])
    expect(quickAddOptions(timed).map((option) => option.count)).toEqual([15, 30, 60])
  })

  /** A stray +100 on four days of retreat would be absurd. */
  it('counts a small target one at a time', () => {
    expect(labels({ kind: 'counted', targetCount: 4 })).toEqual(['+1'])
    expect(labels({ kind: 'counted', targetCount: null })).toEqual(['+10', '+100', '+500'])
  })
})
