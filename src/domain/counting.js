/**
 * Counting semantics: entry values and the meter-reading delta chain.
 *
 * Counts are raw repetitions throughout — what the practitioner did, in the
 * practice's own unit. The one thing here that is not self-evident is the
 * meter chain: many practitioners keep a cumulative tally on a clicker, so
 * they know "the counter now reads 14,300" and not "how many today".
 */

import { compareInstants } from './dateUtils.js'

export const INPUT_MODES = Object.freeze(['count', 'meter'])
export const ENTRY_KINDS = Object.freeze(['accumulation', 'correction'])

/**
 * The shortcuts beside the number field.
 *
 * Spread rather than evenly spaced: a small correction, an ordinary sitting,
 * and a long one. Anything else is typed.
 */
export const QUICK_ADD_STEPS = Object.freeze([10, 100, 500])

export function quickAddOptions() {
  return QUICK_ADD_STEPS.map((count) => ({
    label: `+${count}`,
    inputMode: 'count',
    inputValue: count,
    count,
  }))
}

/**
 * Turn what the user typed into a signed count.
 *
 * `meter` mode needs the previous reading, which only the caller knows — see
 * `recomputeMeterChain` for how that is resolved across a whole practice.
 */
export function resolveEntryCount({
  inputMode = 'count',
  inputValue = 0,
  meterReading = null,
  previousReading = null,
} = {}) {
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
export function orderEntriesChronologically(entries) {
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
export function recomputeMeterChain(entries) {
  const ordered = orderEntriesChronologically(
    entries.filter((entry) => entry.inputMode === 'meter' && !entry.deletedAt),
  )
  let previousReading = null
  return ordered.map((entry) => {
    const reading = Number(entry.meterReading)
    const isBaseline = previousReading === null
    const count =
      isBaseline || !Number.isFinite(reading) ? 0 : Math.round(reading - previousReading)
    const result = {
      id: entry.id,
      reading: Number.isFinite(reading) ? reading : null,
      previousReading,
      count,
      isBaseline,
      // A reading below the one before it means the clicker was reset, rolled
      // over, or mistyped. Guessing which would be worse than surfacing it.
      decreased: !isBaseline && Number.isFinite(reading) && reading < previousReading,
    }
    if (Number.isFinite(reading)) previousReading = reading
    return result
  })
}

/**
 * The chain applied: the same entries back, with meter counts corrected.
 * Non-meter entries pass through untouched.
 */
export function applyMeterChain(entries) {
  const byId = new Map(recomputeMeterChain(entries).map((link) => [link.id, link]))
  return entries.map((entry) => {
    const link = byId.get(entry.id)
    if (!link || link.count === entry.count) return entry
    return { ...entry, count: link.count }
  })
}

/** Meter entries whose reading went backwards, for the UI to flag. */
export function meterAnomalies(entries) {
  return recomputeMeterChain(entries).filter((link) => link.decreased)
}

/** The most recent meter reading at or before a point in the chain. */
export function previousReadingFor(entries, candidate) {
  const ordered = orderEntriesChronologically(
    entries.filter(
      (entry) =>
        entry.inputMode === 'meter' &&
        !entry.deletedAt &&
        entry.id !== candidate.id &&
        Number.isFinite(Number(entry.meterReading)),
    ),
  )
  let previous = null
  for (const entry of ordered) {
    if (orderEntriesChronologically([entry, candidate])[0] !== entry) break
    previous = Number(entry.meterReading)
  }
  return previous
}
