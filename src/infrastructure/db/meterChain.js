/**
 * Recalculating clicker-entry counts from what this device holds.
 *
 * A clicker entry stores the reading; its count is the difference from the
 * reading before it, so inserting, editing or deleting one changes the counts
 * of those after it. The reading before may have come from another device, so
 * this runs after anything that changes which rows are here: a local write, a
 * pull, a conflict that took the server's row, an import.
 *
 * Only `count` is written. `updatedAt` and `dirty` stay as they were, because
 * a calculated value is not a change: every device reaches the same one from
 * the same rows. Sending it would let two devices overwrite each other's
 * entries with counts that were right only for what each held at the time.
 *
 * The whole chain is recomputed rather than its neighbours patched. A full
 * recompute cannot drift, and one practitioner's list is small.
 */

import { applyMeterChain } from '../../domain/counting.js'
import { live } from './record.js'

/**
 * Takes the database rather than a repository, so that sync and import can
 * call it inside the transaction that wrote the rows. Returns how many counts
 * changed.
 */
export async function recalculateMeterCounts(db, practiceIds) {
  const affected = [...new Set(practiceIds)].filter(Boolean)
  if (!affected.length) return 0

  return db.transaction('rw', db.entries, async () => {
    let changed = 0
    for (const practiceId of affected) {
      const rows = live(await db.entries.where('practiceId').equals(practiceId).toArray())
      const corrected = applyMeterChain(rows).filter((row, index) => row !== rows[index])
      if (corrected.length) await db.entries.bulkPut(corrected)
      changed += corrected.length
    }
    return changed
  })
}
