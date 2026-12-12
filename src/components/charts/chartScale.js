/**
 * What a chart plots, and how its numbers read, for each kind of practice.
 *
 * Time is stored in minutes but plotted in hours. A chart library places its
 * ticks on round values of whatever it is given, and a round number of minutes
 * — 1,000, say — is 16h 40m.
 */

import { formatMinutes, TIMED } from '../../domain/amounts.js'

/** Counts get long. 111,111 is easier to read than 111111 at 11px. */
function fullCount(value) {
  return Number(value || 0).toLocaleString()
}

export function compactCount(value) {
  const number = Number(value || 0)
  if (Math.abs(number) >= 1000) return `${Math.round(number / 100) / 10}k`
  return String(Math.round(number))
}

const COUNT_SCALE = Object.freeze({
  plot: (amount) => amount,
  axis: compactCount,
  label: fullCount,
})

const formatHours = (hours) => formatMinutes(hours * 60)

const TIME_SCALE = Object.freeze({
  plot: (minutes) => minutes / 60,
  axis: formatHours,
  label: formatHours,
})

/**
 * `plot` turns a stored amount into an axis value. `axis` and `label` take an
 * axis value back to text: short for ticks, in full for tooltips.
 */
export function chartScale(kind) {
  return kind === TIMED ? TIME_SCALE : COUNT_SCALE
}
