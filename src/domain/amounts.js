/**
 * How an amount reads, given the practice it belongs to.
 *
 * A practice is measured either in repetitions or in time. Both store a whole
 * number in the same fields — `entry.count`, `openingBalance`, `targetCount` —
 * and for a timed practice that number is minutes. Totals, rates and estimates
 * therefore need no notion of which is which; only what is shown and typed
 * does, and this module is the one place that decides it.
 */

import { formatCount, formatRate } from './formatting.js'

export const COUNTED = 'counted'
export const TIMED = 'timed'

/** Stored as the unit of a timed practice, so a CSV row states its own figure. */
export const TIMED_UNIT = 'minutes'

export function isTimed(practice) {
  return practice?.kind === TIMED
}

/** "62h 30m", "45m", "100h". Whole minutes in, never decimal hours out. */
export function formatMinutes(value, { signed = false } = {}) {
  const total = Math.round(Number(value) || 0)
  const magnitude = Math.abs(total)
  const hours = Math.floor(magnitude / 60)
  const minutes = magnitude % 60

  const parts = []
  if (hours) parts.push(`${hours.toLocaleString()}h`)
  if (minutes || !hours) parts.push(`${minutes}m`)
  const text = parts.join(' ')

  if (total < 0) return `−${text}`
  return signed && total > 0 ? `+${text}` : text
}

export function formatAmount(value, practice, options) {
  return isTimed(practice) ? formatMinutes(value, options) : formatCount(value, options)
}

/**
 * A missing rate is an em dash, not a zero — see `formatRate`. Nor is a small
 * one: three retreat days left in a year is not none a day.
 */
export function formatAmountRate(value, practice) {
  if (value > 0 && Math.round(value) === 0) return isTimed(practice) ? '<1m' : '<1'
  const text = formatRate(value, { decimals: 0 })
  return isTimed(practice) && text !== '—' ? formatMinutes(value) : text
}

/** The word after the figure. Empty for time, where the figure carries it. */
export function amountUnit(practice) {
  return isTimed(practice) ? '' : practice?.unit || ''
}

/**
 * The shortcuts beside the amount field.
 *
 * Spread rather than evenly spaced: a small correction, an ordinary sitting,
 * and a long one. Anything else is typed.
 */
const COUNT_STEPS = Object.freeze([10, 100, 500])
const MINUTE_STEPS = Object.freeze([15, 30, 60])

const SMALL_TARGET = 100

/** A count small enough to be ticked off one at a time: days of retreat, say. */
export function isTally(practice) {
  const target = Number(practice?.targetCount) || 0
  return !isTimed(practice) && target > 0 && target <= SMALL_TARGET
}

export function quickAddOptions(practice = null) {
  return quickAddSteps(practice).map((count) => ({
    label: isTimed(practice) ? `+${formatMinutes(count)}` : `+${count}`,
    inputMode: 'count',
    inputValue: count,
    count,
  }))
}

function quickAddSteps(practice) {
  if (isTimed(practice)) return MINUTE_STEPS
  return isTally(practice) ? [1] : COUNT_STEPS
}
