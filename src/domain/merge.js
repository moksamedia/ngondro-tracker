/**
 * Conflict resolution.
 *
 * Two plain records in, one plain record out. No Dexie, no network, no clock.
 * The client and the Worker both import this file, so there is exactly one
 * definition of who wins and it is the one under test.
 *
 * This is the piece that corrupts data silently when it is wrong, which is why
 * it exists — and is tested — before any code that moves bytes over a wire.
 */

const DEFAULT_MAX_SKEW_MS = 5 * 60 * 1000

/** A tombstone is an ordinary row with `deletedAt` set. Nothing is hard-deleted. */
export function isTombstone(record) {
  return Boolean(record && record.deletedAt)
}

function timeOf(record) {
  if (!record || !record.updatedAt) return -Infinity
  const parsed = Date.parse(record.updatedAt)
  return Number.isNaN(parsed) ? -Infinity : parsed
}

/**
 * Resolve one record.
 *
 *   if !local                                -> remote
 *   if remote.deletedAt && !local.deletedAt  -> remote   // delete wins
 *   if local.deletedAt  && !remote.deletedAt -> local    // delete wins
 *   if remote.updatedAt > local.updatedAt    -> remote
 *   else                                     -> local
 *
 * Delete beats a newer edit, both ways. For a single practitioner, one device
 * editing an entry while another deletes it is close to hypothetical — but the
 * rule has to be written down and tested rather than left to whichever branch
 * happens to execute first. Predictable beats clever.
 *
 * Ties go to local, so replaying an identical pull changes nothing.
 */
export function mergeRecord(local, remote) {
  if (!local) return remote ?? null
  if (!remote) return local

  const localDeleted = isTombstone(local)
  const remoteDeleted = isTombstone(remote)

  if (remoteDeleted && !localDeleted) return remote
  if (localDeleted && !remoteDeleted) return local

  return timeOf(remote) > timeOf(local) ? remote : local
}

/** Which side won, and whether the local row needs writing at all. */
export function mergeDecision(local, remote) {
  const winner = mergeRecord(local, remote)
  if (winner === local) return { winner: 'local', record: local, changed: false }
  if (!local) return { winner: 'remote', record: remote, changed: true }
  return { winner: 'remote', record: remote, changed: true }
}

/**
 * Merge a pulled batch against local rows.
 *
 * A row still marked `dirty` locally is never clobbered by a pull: the local
 * write has not been accepted by the server yet, so the pulled version is by
 * definition older than something the server has not seen. It stays put and
 * goes out on the next push.
 *
 * Idempotent by construction — replaying the same batch produces the same
 * empty write set the second time.
 */
export function mergeBatch(localById, remoteRows) {
  const writes = []
  const skipped = []

  for (const remote of remoteRows) {
    const local = localById.get(remote.id) || null

    if (local && local.dirty) {
      skipped.push({ id: remote.id, reason: 'dirty' })
      continue
    }

    const decision = mergeDecision(local, remote)
    if (decision.changed) {
      // A row arriving from the server is, by definition, on the server.
      writes.push({ ...decision.record, dirty: 0 })
    }
  }

  return { writes, skipped }
}

/**
 * Clamp an incoming `updatedAt` to the server's own clock.
 *
 * `updatedAt` is client wall-clock and is used only for conflict resolution —
 * ordering comes from `serverSeq`. Without this clamp a single device with a
 * badly wrong clock wins every conflict from then on, including ones dated
 * years in the future, and the failure is invisible until the data is wrong.
 */
export function clampUpdatedAt(updatedAt, serverNow = new Date(), maxSkewMs = DEFAULT_MAX_SKEW_MS) {
  const ceiling =
    (serverNow instanceof Date ? serverNow.getTime() : Date.parse(serverNow)) + maxSkewMs
  const parsed = Date.parse(updatedAt)
  if (Number.isNaN(parsed)) return new Date(ceiling - maxSkewMs).toISOString()
  return parsed > ceiling ? new Date(ceiling).toISOString() : new Date(parsed).toISOString()
}

/** Clamp every replicated row in an incoming push payload. */
export function clampIncoming(rows, serverNow = new Date(), maxSkewMs = DEFAULT_MAX_SKEW_MS) {
  return rows.map((row) => {
    const clamped = clampUpdatedAt(row.updatedAt, serverNow, maxSkewMs)
    if (clamped === row.updatedAt) return row
    return { ...row, updatedAt: clamped, updatedAtClamped: true }
  })
}

/**
 * A clicker entry stores its reading; its `count` is worked out on each device
 * from the reading before it. Two copies that differ only there are the same
 * row, and calling them different would report a conflict nobody caused.
 */
function isCalculated(column, stored, incoming) {
  return column === 'count' && stored.inputMode === 'meter' && incoming.inputMode === 'meter'
}

/** Whether two rows agree in every synced column that is not calculated. */
export function isSameRow(stored, incoming, columns) {
  return columns.every(
    (column) => stored[column] === incoming[column] || isCalculated(column, stored, incoming),
  )
}

/**
 * Server-side push resolution for one row. The first rule that fits applies:
 *
 *   1. nothing stored                      -> accept
 *   2. same as the stored row              -> unchanged   // a retry, a re-send
 *   3. sender last saw the stored version  -> accept      // no clocks compared
 *   4. changed separately on two devices   -> mergeRecord decides
 *
 * Both rows carry `serverSeq`: the stored row's own number, and the number the
 * sender last saw for it, or null if it has never had one. Rule 3 is what lets
 * an edit from a device with a slow clock through, and a restored row replace
 * its own tombstone: in both cases no other device has touched the row since.
 *
 * `conflict` carries the server's version so the client can overwrite locally
 * and stop retrying.
 */
export function resolvePush(stored, incoming, columns) {
  if (!stored) return { outcome: 'accept', record: incoming }
  if (isSameRow(stored, incoming, columns)) return { outcome: 'unchanged', record: stored }

  const base = incoming.serverSeq ?? null
  if (base !== null && base === stored.serverSeq) return { outcome: 'accept', record: incoming }

  return mergeRecord(stored, incoming) === incoming
    ? { outcome: 'accept', record: incoming }
    : { outcome: 'conflict', record: stored }
}

export { DEFAULT_MAX_SKEW_MS }
