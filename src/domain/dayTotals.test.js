/**
 * Day totals across practices measured in different things.
 *
 * Rationale: the overview draws every practice together, which is the one
 * place minutes and repetitions could silently be added up.
 */
import { describe, expect, it } from 'vitest'
import { combinedDailyTotals } from './dayTotals.js'

const practices = new Map([
  ['prostrations', { id: 'prostrations', kind: 'counted' }],
  ['mantras', { id: 'mantras', kind: 'counted' }],
  ['nectar', { id: 'nectar', kind: 'timed' }],
])

const entry = (practiceId, practiceDate, count, durationMinutes = null) => ({
  practiceId,
  practiceDate,
  count,
  durationMinutes,
})

describe('combinedDailyTotals', () => {
  it('never adds minutes to repetitions', () => {
    const { counts, minutes } = combinedDailyTotals(
      [
        entry('prostrations', '2025-06-01', 300),
        entry('mantras', '2025-06-01', 108),
        entry('nectar', '2025-06-01', 45),
      ],
      practices,
    )
    expect([...counts]).toEqual([['2025-06-01', 408]])
    expect([...minutes]).toEqual([['2025-06-01', 45]])
  })

  it('counts the time noted against a counted session', () => {
    const { counts, minutes } = combinedDailyTotals(
      [entry('prostrations', '2025-06-01', 300, 40), entry('nectar', '2025-06-01', 45)],
      practices,
    )
    expect(counts.get('2025-06-01')).toBe(300)
    expect(minutes.get('2025-06-01')).toBe(85)
  })

  it('takes corrections off the total they belong to', () => {
    const { counts, minutes } = combinedDailyTotals(
      [entry('nectar', '2025-06-01', 60), entry('nectar', '2025-06-01', -15)],
      practices,
    )
    expect(minutes.get('2025-06-01')).toBe(45)
    expect(counts.size).toBe(0)
  })

  /**
   * Another device can log to a practice this one has deleted. Its measure went
   * with it, so there is no saying what 45 of it was.
   */
  it('leaves out an entry whose practice is gone', () => {
    const { counts, minutes } = combinedDailyTotals([entry('gone', '2025-06-01', 45)], practices)
    expect(counts.size + minutes.size).toBe(0)
  })
})
