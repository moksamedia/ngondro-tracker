/**
 * Practice-day boundary tests.
 *
 * Rationale: sessions begin before dawn and run past midnight. Getting the
 * boundary wrong files an early-morning session under the wrong day, which
 * breaks the daily series, the streak, and every rate derived from them. The
 * timezone cases guard the promise that history does not move when the
 * practitioner travels.
 */
import { describe, expect, it } from 'vitest'
import { civilDate, currentPracticeDate, practiceDateFor, wallClockParts } from './practiceDay.js'

const KATHMANDU = 'Asia/Kathmandu'
const LOS_ANGELES = 'America/Los_Angeles'
const NEW_YORK = 'America/New_York'

describe('practiceDateFor', () => {
  /**
   * The headline case from the specification: a session logged at 01:30 with a
   * day start of 04:00 belongs to the day that is ending, not the one that just
   * began. 2025-06-11T19:45Z is 01:30 on 2025-06-12 in Kathmandu (UTC+5:45).
   */
  it('files 01:30 under the previous practice day when dayStartHour is 4', () => {
    expect(practiceDateFor('2025-06-11T19:45:00Z', 4, KATHMANDU)).toBe('2025-06-11')
  })

  /** 05:30 on the same morning is past the boundary and files under its own day. */
  it('files 05:30 under the current practice day', () => {
    expect(practiceDateFor('2025-06-11T23:45:00Z', 4, KATHMANDU)).toBe('2025-06-12')
  })

  /** Exactly at the boundary hour the new day has started. */
  it('treats the boundary hour as the start of the new day', () => {
    expect(practiceDateFor('2025-06-11T22:15:00Z', 4, KATHMANDU)).toBe('2025-06-12')
  })

  /** A day start of 0 restores plain midnight behaviour. */
  it('collapses to calendar days when dayStartHour is 0', () => {
    expect(practiceDateFor('2025-06-11T19:45:00Z', 0, KATHMANDU)).toBe('2025-06-12')
    expect(practiceDateFor('2025-06-11T19:45:00Z', 0, KATHMANDU)).toBe(
      civilDate('2025-06-11T19:45:00Z', KATHMANDU),
    )
  })

  /** Late-evening sessions are never pulled backwards. */
  it('leaves a 23:00 session on its own day', () => {
    expect(practiceDateFor('2025-06-11T17:15:00Z', 4, KATHMANDU)).toBe('2025-06-11')
  })

  /** An out-of-range hour is clamped rather than throwing mid-write. */
  it('clamps a nonsensical dayStartHour', () => {
    expect(practiceDateFor('2025-06-11T19:45:00Z', 99, KATHMANDU)).toBe('2025-06-11')
    expect(practiceDateFor('2025-06-11T19:45:00Z', -5, KATHMANDU)).toBe('2025-06-12')
  })
})

describe('timezone independence', () => {
  /**
   * The same instant resolves to different practice days in different zones —
   * which is correct, and precisely why `practiceDate` is computed once at
   * write time and stored. The repository never recomputes it, so a
   * practitioner who logs in Kathmandu and later opens the app in California
   * sees the day they actually practised on.
   */
  it('resolves the same instant differently in different zones', () => {
    const instant = '2025-06-11T19:45:00Z'
    expect(practiceDateFor(instant, 4, KATHMANDU)).toBe('2025-06-11')
    expect(practiceDateFor(instant, 4, LOS_ANGELES)).toBe('2025-06-11')
    expect(civilDate(instant, KATHMANDU)).toBe('2025-06-12')
    expect(civilDate(instant, LOS_ANGELES)).toBe('2025-06-11')
  })

  /** A stored practiceDate is a plain string and is not a function of the
   * reading device's zone — this is the property the storage rule buys. */
  it('does not move a stored practiceDate when the device zone changes', () => {
    const writtenInKathmandu = practiceDateFor('2025-06-11T19:45:00Z', 4, KATHMANDU)
    const entry = { practiceDate: writtenInKathmandu, count: 108 }
    // Reading the row in any zone yields the same key; nothing recomputes it.
    expect(entry.practiceDate).toBe('2025-06-11')
    expect(entry.practiceDate).toBe(writtenInKathmandu)
  })
})

describe('daylight saving', () => {
  /**
   * On the US spring-forward day, 02:00 local does not exist — the clock
   * jumps 01:59 EST straight to 03:00 EDT. The practice day 2025-03-08 is
   * therefore an hour short, and the boundary must still land on the wall
   * clock rather than on elapsed time: 03:30 EDT is before the 04:00 start
   * and belongs to the previous day, 04:30 EDT is after it and does not.
   */
  it('handles the spring-forward gap', () => {
    expect(practiceDateFor('2025-03-09T06:30:00Z', 4, NEW_YORK)).toBe('2025-03-08') // 01:30 EST
    expect(practiceDateFor('2025-03-09T07:30:00Z', 4, NEW_YORK)).toBe('2025-03-08') // 03:30 EDT
    expect(practiceDateFor('2025-03-09T08:30:00Z', 4, NEW_YORK)).toBe('2025-03-09') // 04:30 EDT
  })

  /**
   * On the autumn fall-back day, 01:30 local happens twice. Both occurrences
   * must file under the previous practice day rather than straddling it.
   */
  it('handles the repeated hour on fall-back', () => {
    // 2025-11-02 in New York: 01:30 occurs at 05:30Z (EDT) and again at 06:30Z (EST).
    expect(practiceDateFor('2025-11-02T05:30:00Z', 4, NEW_YORK)).toBe('2025-11-01')
    expect(practiceDateFor('2025-11-02T06:30:00Z', 4, NEW_YORK)).toBe('2025-11-01')
  })

  /** A zone with a fractional offset still resolves cleanly. */
  it('handles fractional offsets', () => {
    expect(wallClockParts('2025-06-11T19:45:00Z', KATHMANDU)).toMatchObject({
      year: 2025,
      month: 6,
      day: 12,
      hour: 1,
      minute: 30,
    })
  })
})

describe('currentPracticeDate', () => {
  /** `now` is injected so the value is pinnable in a test. */
  it('takes the clock as an argument', () => {
    expect(currentPracticeDate(new Date('2025-06-11T19:45:00Z'), 4, KATHMANDU)).toBe('2025-06-11')
  })
})
