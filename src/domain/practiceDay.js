/**
 * Day-boundary resolution.
 *
 * A practice day does not start at midnight. Sessions begin before dawn and
 * run past midnight, so an entry logged at 01:30 belongs to the day that is
 * ending, not the one that just started. `dayStartHour` (default 4) is where
 * the app cuts the day.
 *
 * The resulting `practiceDate` is computed once, at write time, and stored.
 * It is never recomputed on read — see `entriesRepo`. A practitioner who logs
 * in Kathmandu and later opens the app in California must not watch their
 * history shift by a day.
 */

import { addDays, isISODate } from './dateUtils.js'

/**
 * The IANA zone this device is in. Impure by nature: call it at the boundary
 * (a store, a repository) and pass the result down, never from inside a
 * calculation.
 */
export function systemTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

const partsFormatterCache = new Map()

function partsFormatter(timeZone) {
  let formatter = partsFormatterCache.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    partsFormatterCache.set(timeZone, formatter)
  }
  return formatter
}

/**
 * Break an instant into its wall-clock parts in a given zone.
 * `Intl` is the only correct way to do this without shipping a tz database:
 * it knows that 2025-03-09T10:30Z is 02:30 in New York but 03:30 a day later
 * in the year.
 */
export function wallClockParts(instant, timeZone = systemTimeZone()) {
  const date = instant instanceof Date ? instant : new Date(instant)
  if (Number.isNaN(date.getTime())) {
    throw new TypeError(`invalid instant: ${JSON.stringify(instant)}`)
  }
  const parts = {}
  for (const part of partsFormatter(timeZone).formatToParts(date)) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value)
  }
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour % 24,
    minute: parts.minute,
    second: parts.second,
    date: [
      String(parts.year).padStart(4, '0'),
      String(parts.month).padStart(2, '0'),
      String(parts.day).padStart(2, '0'),
    ].join('-'),
  }
}

/** The civil date, in a zone, ignoring the practice-day rule. */
export function civilDate(instant, timeZone = systemTimeZone()) {
  return wallClockParts(instant, timeZone).date
}

/**
 * The practice day an instant falls in.
 *
 *   practiceDate(timestamp, dayStartHour, tz):
 *     local = timestamp in tz
 *     return local.hour < dayStartHour ? local.date - 1 day : local.date
 */
export function practiceDateFor(instant, dayStartHour = 4, timeZone = systemTimeZone()) {
  const local = wallClockParts(instant, timeZone)
  const boundary = normaliseDayStartHour(dayStartHour)
  return local.hour < boundary ? addDays(local.date, -1) : local.date
}

/** Today's practice day. Pass `now` in so tests can pin it. */
export function currentPracticeDate(
  now = new Date(),
  dayStartHour = 4,
  timeZone = systemTimeZone(),
) {
  return practiceDateFor(now, dayStartHour, timeZone)
}

/**
 * The instant a practice day begins, as an ISO string. Used when an entry
 * carries a `practiceDate` but no known `occurredAt` and something needs a
 * rough position in time (chart tooltips, meter-chain ordering fallbacks).
 */
export function practiceDayStartInstant(practiceDate, dayStartHour = 4) {
  if (!isISODate(practiceDate)) {
    throw new TypeError(`practiceDate must be YYYY-MM-DD, received ${JSON.stringify(practiceDate)}`)
  }
  const hour = String(normaliseDayStartHour(dayStartHour)).padStart(2, '0')
  return `${practiceDate}T${hour}:00:00.000`
}

function normaliseDayStartHour(dayStartHour) {
  const hour = Number(dayStartHour)
  if (!Number.isFinite(hour)) return 4
  return Math.min(23, Math.max(0, Math.trunc(hour)))
}

export { normaliseDayStartHour }
