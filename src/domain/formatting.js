/**
 * Display formatting.
 *
 * Pure, so it can be tested without a component. Civil dates are formatted
 * through `Intl` pinned to UTC — formatting a `YYYY-MM-DD` by handing it to
 * `new Date()` and reading local parts shifts it by a day for anyone west of
 * Greenwich, which is the same class of bug the whole date layer exists to
 * avoid.
 */

import { addDays, daysBetween, toDayNumber } from './dateUtils.js'

const formatterCache = new Map()

function formatter(options) {
  const key = JSON.stringify(options)
  let instance = formatterCache.get(key)
  if (!instance) {
    instance = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...options })
    formatterCache.set(key, instance)
  }
  return instance
}

function asUtcDate(isoDate) {
  return new Date(`${isoDate}T00:00:00.000Z`)
}

/** "Wednesday, 11 June 2025" */
export function formatLongDate(isoDate) {
  if (!isoDate) return ''
  return formatter({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(
    asUtcDate(isoDate),
  )
}

/** "11 Jun 2025" */
export function formatMediumDate(isoDate) {
  if (!isoDate) return ''
  return formatter({ day: 'numeric', month: 'short', year: 'numeric' }).format(asUtcDate(isoDate))
}

/** "11 Jun" — for axes and dense tables. */
export function formatShortDate(isoDate) {
  if (!isoDate) return ''
  return formatter({ day: 'numeric', month: 'short' }).format(asUtcDate(isoDate))
}

/** "June 2025" */
export function formatMonth(isoDate) {
  if (!isoDate) return ''
  return formatter({ month: 'long', year: 'numeric' }).format(asUtcDate(isoDate))
}

/** Thousands-separated, which matters at six figures. */
export function formatCount(value, { signed = false } = {}) {
  const number = Math.round(Number(value) || 0)
  const text = Math.abs(number).toLocaleString()
  if (number < 0) return `−${text}`
  return signed && number > 0 ? `+${text}` : text
}

/**
 * One decimal place, for rates and paces that are rarely whole.
 *
 * A missing value renders as an em dash, never as zero. "0/day" says the
 * practitioner did nothing; "—" says there is nothing to compute a rate from
 * yet. Conflating them is how a blank slate comes to look like a failure.
 */
export function formatRate(value, { decimals = 1 } = {}) {
  if (value === null || value === undefined || value === '') return '—'
  const number = Number(value)
  if (!Number.isFinite(number)) return '—'
  if (number === 0) return '0'
  if (Math.abs(number) >= 100) return Math.round(number).toLocaleString()
  return number.toFixed(decimals)
}

export function formatPercent(ratio, { decimals = 1 } = {}) {
  if (ratio === null || ratio === undefined || ratio === '') return '—'
  const number = Number(ratio)
  if (!Number.isFinite(number)) return '—'
  return `${(number * 100).toFixed(decimals)}%`
}

export function pluralise(count, singular, plural = `${singular}s`) {
  return Math.abs(count) === 1 ? singular : plural
}

/**
 * A span of days in words: "3 weeks", "8 months", "2 years".
 *
 * Deliberately coarse. A completion estimate accurate to the day would be
 * false precision, and rendering it as one invites a practitioner to believe
 * it.
 */
export function formatDuration(days) {
  const value = Math.round(Number(days) || 0)
  if (!Number.isFinite(value)) return '—'
  const magnitude = Math.abs(value)

  if (magnitude === 0) return 'today'
  if (magnitude < 14) return `${magnitude} ${pluralise(magnitude, 'day')}`
  if (magnitude < 70) {
    const weeks = Math.round(magnitude / 7)
    return `${weeks} ${pluralise(weeks, 'week')}`
  }
  if (magnitude < 730) {
    const months = Math.round(magnitude / 30.437)
    return `${months} ${pluralise(months, 'month')}`
  }
  const years = Math.round((magnitude / 365.25) * 10) / 10
  return `${years} ${pluralise(years, 'year')}`
}

/** "in about 8 months" / "8 months ago" / "today". */
export function formatDistance(fromDate, toDate) {
  if (!fromDate || !toDate) return ''
  const days = daysBetween(fromDate, toDate)
  if (days === 0) return 'today'
  if (days === 1) return 'tomorrow'
  if (days === -1) return 'yesterday'
  return days > 0 ? `in about ${formatDuration(days)}` : `${formatDuration(days)} ago`
}

/** "3 days ago" for an instant rather than a civil date. */
export function formatInstantDistance(instant, today) {
  if (!instant) return 'never'
  return formatDistance(String(instant).slice(0, 10), today).replace('in about ', 'in ')
}

/**
 * The gap to a plan, in days rather than counts.
 *
 * "Four days behind pace" is legible. "1,847 counts behind" requires
 * arithmetic the practitioner should not have to do.
 */
export function formatPaceGap(deltaDays) {
  const days = Number(deltaDays) || 0
  const magnitude = Math.abs(days)
  if (magnitude < 1) return 'on track'
  const rounded = Math.round(magnitude)
  const unit =
    magnitude < 14 ? `${rounded} ${pluralise(rounded, 'day')}` : formatDuration(magnitude)
  return days > 0 ? `${unit} ahead` : `${unit} behind`
}

/** The label a completion estimate carries, never a bare date. */
export function formatEstimate(estimate, today) {
  if (!estimate || !estimate.date) return null
  if (estimate.date === 'complete') return { date: null, text: 'Complete' }
  if (estimate.beyondHorizon) {
    return {
      date: null,
      beyondHorizon: true,
      text: 'Not at this pace',
      distance: `more than ${Math.round((estimate.days || 0) / 365.25)} years away`,
      label: estimate.label,
    }
  }
  return {
    date: estimate.date,
    text: formatMediumDate(estimate.date),
    distance: formatDistance(today, estimate.date),
    label: estimate.label,
  }
}

export { addDays, daysBetween, toDayNumber }
