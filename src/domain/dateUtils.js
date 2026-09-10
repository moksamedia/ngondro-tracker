/**
 * Civil-date arithmetic.
 *
 * Every date in this application that identifies a *day* (practiceDate,
 * targetDate, startedOn) is a plain `YYYY-MM-DD` string with no timezone
 * attached. All arithmetic on those strings happens here, and it happens in
 * UTC — never by constructing a local `Date` and adding hours.
 *
 * That is deliberate. Adding 24 hours to a local Date across a daylight-saving
 * boundary lands on the same calendar day or skips one, depending on direction.
 * Working in UTC day-numbers means a day is always a day.
 */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/
const MS_PER_DAY = 86400000

/** True for a well-formed, real `YYYY-MM-DD` string (rejects 2025-02-30). */
export function isISODate (value) {
  if (typeof value !== 'string') return false
  const match = ISO_DATE.exec(value)
  if (!match) return false
  const [, y, m, d] = match
  const parsed = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)))
  return (
    parsed.getUTCFullYear() === Number(y) &&
    parsed.getUTCMonth() === Number(m) - 1 &&
    parsed.getUTCDate() === Number(d)
  )
}

function assertISODate (value, label = 'date') {
  if (!isISODate(value)) {
    throw new TypeError(`${label} must be a YYYY-MM-DD string, received ${JSON.stringify(value)}`)
  }
}

/** `YYYY-MM-DD` -> whole days since 1970-01-01. The canonical internal form. */
export function toDayNumber (dateStr) {
  assertISODate(dateStr)
  const [y, m, d] = dateStr.split('-').map(Number)
  return Math.round(Date.UTC(y, m - 1, d) / MS_PER_DAY)
}

/** Days since 1970-01-01 -> `YYYY-MM-DD`. */
export function fromDayNumber (dayNumber) {
  const date = new Date(dayNumber * MS_PER_DAY)
  return [
    String(date.getUTCFullYear()).padStart(4, '0'),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0')
  ].join('-')
}

/** Shift a civil date by whole days. Negative shifts backwards. */
export function addDays (dateStr, days) {
  return fromDayNumber(toDayNumber(dateStr) + Math.trunc(days))
}

/**
 * Whole days from `from` to `to`, exclusive of `from`.
 * `daysBetween('2025-01-01', '2025-01-02')` is 1; same day is 0; backwards is
 * negative. Callers that want an inclusive span add 1 themselves, which keeps
 * the "+ 1" visible at the call site where the intent lives.
 */
export function daysBetween (from, to) {
  return toDayNumber(to) - toDayNumber(from)
}

/** The earlier of two civil dates. Nullish operands lose. */
export function minDate (a, b) {
  if (!a) return b || null
  if (!b) return a
  return toDayNumber(a) <= toDayNumber(b) ? a : b
}

/** The later of two civil dates. Nullish operands lose. */
export function maxDate (a, b) {
  if (!a) return b || null
  if (!b) return a
  return toDayNumber(a) >= toDayNumber(b) ? a : b
}

/** Inclusive list of every civil date from `from` to `to`. Empty if reversed. */
export function eachDay (from, to) {
  const start = toDayNumber(from)
  const end = toDayNumber(to)
  const days = []
  for (let n = start; n <= end; n += 1) days.push(fromDayNumber(n))
  return days
}

/** 0 = Sunday .. 6 = Saturday, for a civil date. */
export function dayOfWeek (dateStr) {
  return ((toDayNumber(dateStr) % 7) + 11) % 7
}

/**
 * The civil date of the week containing `dateStr`, given a week start.
 * `weekStart` is 0 (Sunday) or 1 (Monday).
 */
export function startOfWeek (dateStr, weekStart = 1) {
  const offset = (dayOfWeek(dateStr) - weekStart + 7) % 7
  return addDays(dateStr, -offset)
}

/** First day of the month containing `dateStr`. */
export function startOfMonth (dateStr) {
  return `${dateStr.slice(0, 7)}-01`
}

/** An ISO 8601 UTC instant, to millisecond precision, for stamping records. */
export function toISOInstant (value = new Date()) {
  const date = value instanceof Date ? value : new Date(value)
  return date.toISOString()
}

/** Ordering helper for ISO 8601 instants. Null sorts before everything. */
export function compareInstants (a, b) {
  const left = a ? Date.parse(a) : -Infinity
  const right = b ? Date.parse(b) : -Infinity
  if (Number.isNaN(left) || Number.isNaN(right)) {
    return String(a || '').localeCompare(String(b || ''))
  }
  return left === right ? 0 : left < right ? -1 : 1
}

export { MS_PER_DAY }
