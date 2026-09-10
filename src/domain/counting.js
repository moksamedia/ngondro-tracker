/**
 * Counting semantics: mala conversion, and the meter-reading delta chain.
 *
 * Two things practitioners actually do that a generic counter gets wrong:
 * they count in malas rather than raw numbers, and many of them keep a
 * cumulative tally on a clicker, so they know "the counter now reads 14,300"
 * and not "how many today".
 */

import { compareInstants } from './dateUtils.js'

export const DEFAULT_MALA_SIZE = 108

export const INPUT_MODES = Object.freeze(['count', 'malas', 'meter'])
export const ENTRY_KINDS = Object.freeze(['accumulation', 'correction'])

function safeMalaSize (malaSize) {
  const size = Number(malaSize)
  return Number.isFinite(size) && size > 0 ? Math.trunc(size) : DEFAULT_MALA_SIZE
}

/** Malas -> repetitions. Fractional malas are allowed and rounded. */
export function countFromMalas (malas, malaSize = DEFAULT_MALA_SIZE) {
  const value = Number(malas)
  if (!Number.isFinite(value)) return 0
  return Math.round(value * safeMalaSize(malaSize))
}

/** Repetitions -> malas, fractional. For display, not for storage. */
export function malasFromCount (count, malaSize = DEFAULT_MALA_SIZE) {
  const value = Number(count)
  if (!Number.isFinite(value)) return 0
  return value / safeMalaSize(malaSize)
}

/** Whole malas plus leftover repetitions, sign preserved separately. */
export function splitMalas (count, malaSize = DEFAULT_MALA_SIZE) {
  const size = safeMalaSize(malaSize)
  const value = Math.trunc(Number(count) || 0)
  const negative = value < 0
  const magnitude = Math.abs(value)
  return {
    negative,
    malas: Math.floor(magnitude / size),
    remainder: magnitude % size,
    malaSize: size
  }
}

/**
 * "3 malas", "3 malas + 12", "84". Terse because it sits next to the raw
 * count in tables and cards rather than replacing it.
 */
export function formatMalas (count, malaSize = DEFAULT_MALA_SIZE, { long = false } = {}) {
  const { negative, malas, remainder } = splitMalas(count, malaSize)
  const sign = negative ? '−' : ''
  const unit = long ? (malas === 1 ? ' mala' : ' malas') : ' ma'
  if (malas === 0) return remainder === 0 ? '0' : `${sign}${remainder}`
  if (remainder === 0) return `${sign}${malas}${unit}`
  return `${sign}${malas}${unit} + ${remainder}`
}

/** The shortcuts offered beside the number pad. */
export function quickAddOptions (malaSize = DEFAULT_MALA_SIZE) {
  const size = safeMalaSize(malaSize)
  return [
    { label: '+1 mala', inputMode: 'malas', inputValue: 1, count: size },
    { label: '+5 malas', inputMode: 'malas', inputValue: 5, count: size * 5 },
    { label: '+100', inputMode: 'count', inputValue: 100, count: 100 }
  ]
}

/**
 * Turn what the user typed into a signed count.
 *
 * `meter` mode needs the previous reading, which only the caller knows —
 * see `recomputeMeterChain` for how that is resolved across a whole practice.
 */
export function resolveEntryCount ({
  inputMode = 'count',
  inputValue = 0,
  meterReading = null,
  malaSize = DEFAULT_MALA_SIZE,
  previousReading = null
} = {}) {
  if (inputMode === 'malas') return countFromMalas(inputValue, malaSize)
  if (inputMode === 'meter') {
    const reading = Number(meterReading)
    if (!Number.isFinite(reading)) return 0
    // The first reading in a chain sets the baseline; it does not itself count.
    if (previousReading === null || previousReading === undefined) return 0
    return Math.round(reading - Number(previousReading))
  }
  const value = Number(inputValue)
  return Number.isFinite(value) ? Math.round(value) : 0
}

/**
 * Deterministic chronological order for one practice's entries.
 *
 * `practiceDate` leads because it is the aggregation key and is always
 * present. Within a day, entries with a known `occurredAt` sort by it and
 * undated ones come first — "sometime that day" precedes "at 07:14". Ties
 * fall through to `createdAt` and then `id`, so the order never depends on
 * which order IndexedDB happened to return rows in.
 */
export function orderEntriesChronologically (entries) {
  return [...entries].sort((a, b) => {
    if (a.practiceDate !== b.practiceDate) return a.practiceDate < b.practiceDate ? -1 : 1
    const occurred = compareInstants(a.occurredAt || null, b.occurredAt || null)
    if (occurred !== 0) return occurred
    const created = compareInstants(a.createdAt || null, b.createdAt || null)
    if (created !== 0) return created
    return String(a.id).localeCompare(String(b.id))
  })
}

/**
 * Recompute every meter entry's delta for one practice.
 *
 * Deltas are canonical and the reading is kept for auditing, which means an
 * edited or back-dated meter entry invalidates every reading after it. Rather
 * than patching neighbours, walk the whole chain — for one practitioner the
 * list is small, and a full recompute cannot drift the way an incremental
 * patch can.
 *
 * The first reading establishes a baseline and contributes zero. It has to:
 * "my clicker reads 14,300" says nothing about how much was done since
 * tracking began. Counts done before tracking belong in `openingBalance`,
 * and the entry form says so when it sets a baseline.
 *
 * Returns one result per meter entry, in chronological order.
 */
export function recomputeMeterChain (entries) {
  const ordered = orderEntriesChronologically(
    entries.filter((entry) => entry.inputMode === 'meter' && !entry.deletedAt)
  )
  let previousReading = null
  return ordered.map((entry) => {
    const reading = Number(entry.meterReading)
    const isBaseline = previousReading === null
    const count = isBaseline || !Number.isFinite(reading)
      ? 0
      : Math.round(reading - previousReading)
    const result = {
      id: entry.id,
      reading: Number.isFinite(reading) ? reading : null,
      previousReading,
      count,
      isBaseline,
      // A reading below the one before it means the clicker was reset, rolled
      // over, or mistyped. Guessing which would be worse than surfacing it.
      decreased: !isBaseline && Number.isFinite(reading) && reading < previousReading
    }
    if (Number.isFinite(reading)) previousReading = reading
    return result
  })
}

/**
 * The chain applied: the same entries back, with meter counts corrected.
 * Non-meter entries pass through untouched.
 */
export function applyMeterChain (entries) {
  const byId = new Map(recomputeMeterChain(entries).map((link) => [link.id, link]))
  return entries.map((entry) => {
    const link = byId.get(entry.id)
    if (!link || link.count === entry.count) return entry
    return { ...entry, count: link.count }
  })
}

/** Meter entries whose reading went backwards, for the UI to flag. */
export function meterAnomalies (entries) {
  return recomputeMeterChain(entries).filter((link) => link.decreased)
}

/** The most recent meter reading at or before a point in the chain. */
export function previousReadingFor (entries, candidate) {
  const ordered = orderEntriesChronologically(
    entries.filter(
      (entry) =>
        entry.inputMode === 'meter' &&
        !entry.deletedAt &&
        entry.id !== candidate.id &&
        Number.isFinite(Number(entry.meterReading))
    )
  )
  let previous = null
  for (const entry of ordered) {
    if (orderEntriesChronologically([entry, candidate])[0] !== entry) break
    previous = Number(entry.meterReading)
  }
  return previous
}
