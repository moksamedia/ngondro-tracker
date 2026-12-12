/**
 * Day totals across every practice.
 *
 * Repetitions and minutes are kept in separate maps and never added. The sum
 * of 45 minutes and 300 prostrations is 345 of nothing.
 */

import { isTimed } from './amounts.js'

/**
 * `counts` holds repetitions from counted practices. `minutes` holds time from
 * timed ones, plus any duration noted against a counted session — that was
 * time spent practising too.
 */
export function combinedDailyTotals(entries, practiceById) {
  const counts = new Map()
  const minutes = new Map()

  for (const entry of entries) {
    const practice = practiceById.get(entry.practiceId)
    // Logged elsewhere to a practice deleted here. How it was measured went too.
    if (!practice) continue
    if (isTimed(practice)) {
      add(minutes, entry.practiceDate, entry.count)
      continue
    }
    add(counts, entry.practiceDate, entry.count)
    if (Number(entry.durationMinutes) > 0) {
      add(minutes, entry.practiceDate, entry.durationMinutes)
    }
  }

  return { counts, minutes }
}

function add(totals, date, amount) {
  totals.set(date, (totals.get(date) || 0) + (Number(amount) || 0))
}
