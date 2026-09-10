/**
 * Sync-field bookkeeping, shared by every replicated repository.
 *
 * Three rules from the specification bind the whole application, and this
 * module is where they are enforced:
 *
 *   1. Nothing is ever hard-deleted. Deleting sets `deletedAt`, bumps
 *      `updatedAt` and marks the row dirty.
 *   2. Every read filters `deletedAt == null`, and that filter lives in the
 *      repository layer rather than at the call site.
 *   3. Tombstones are retained permanently. There is no purging — for one
 *      practitioner the volume is negligible, and purging risks resurrecting
 *      rows on a device that has been offline a long time.
 */

import { toISOInstant } from '../../domain/dateUtils.js'

/** Client-generated, never a server sequence. */
export function newId () {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  // Only reached in environments without WebCrypto; ids must still be unique.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = (Math.random() * 16) | 0
    const value = char === 'x' ? random : (random & 0x3) | 0x8
    return value.toString(16)
  })
}

export function nowInstant () {
  return toISOInstant(new Date())
}

/** The sync fields every replicated row carries, on creation. */
export function stampNew (record, now = nowInstant()) {
  return {
    ...record,
    id: record.id || newId(),
    createdAt: record.createdAt || now,
    updatedAt: now,
    deletedAt: null,
    serverSeq: null,
    dirty: 1
  }
}

/** A local write: bump `updatedAt`, mark dirty, leave `serverSeq` alone. */
export function stampUpdate (record, changes = {}, now = nowInstant()) {
  return {
    ...record,
    ...changes,
    id: record.id,
    createdAt: record.createdAt,
    updatedAt: now,
    dirty: 1
  }
}

/** The only delete: a tombstone is an ordinary row with `deletedAt` set. */
export function stampTombstone (record, now = nowInstant()) {
  return { ...record, deletedAt: now, updatedAt: now, dirty: 1 }
}

/** Applied to rows the server has accepted. */
export function stampSynced (record, serverSeq) {
  return { ...record, serverSeq, dirty: 0 }
}

export function isLive (record) {
  return Boolean(record) && !record.deletedAt
}

/** The single tombstone filter. Repositories call this; nothing else does. */
export function live (records) {
  return records.filter(isLive)
}
