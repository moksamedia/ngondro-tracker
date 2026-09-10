/**
 * The sync client.
 *
 * Local-first: the client is the working copy and is always authoritative for
 * its own writes. The server exists to move changes between devices and to
 * hold a durable copy. It is authoritative for *ordering only* — it assigns a
 * monotonic sequence number to every accepted write and never arbitrates
 * content beyond the merge rules in `domain/merge.js`.
 *
 * A sync failure is an ordinary condition, not an error state. Nothing here
 * throws into the UI, and nothing here blocks a local write.
 */

import { REPLICATED_TABLES } from '../db/db.js'
import { mergeBatch } from '../../domain/merge.js'
import { newId, nowInstant } from '../db/record.js'

export class SyncDisabledError extends Error {}
export class SyncAuthError extends Error {}

export function createSyncClient({ db, syncStateRepo, fetchImpl }) {
  const request = fetchImpl || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null)

  async function config() {
    const state = await syncStateRepo.all()
    return {
      ...state,
      baseUrl: (state.serverUrl || '').replace(/\/+$/, ''),
    }
  }

  /** Generated once per device and never replicated. */
  async function ensureDeviceId() {
    const existing = await syncStateRepo.get('deviceId')
    if (existing) return existing
    const deviceId = newId()
    await syncStateRepo.set('deviceId', deviceId)
    return deviceId
  }

  async function call(path, { method = 'GET', body, token } = {}) {
    if (!request) throw new Error('no fetch implementation available')
    const response = await request(`${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    })
    if (response.status === 401 || response.status === 403) {
      throw new SyncAuthError('the pairing token was rejected')
    }
    if (!response.ok) {
      throw new Error(`sync request failed: ${response.status}`)
    }
    return response.json()
  }

  async function collectDirty() {
    const payload = {}
    for (const table of REPLICATED_TABLES) {
      payload[table] = await db[table].where('dirty').equals(1).toArray()
    }
    return payload
  }

  function countRows(payload) {
    return REPLICATED_TABLES.reduce((total, table) => total + (payload[table]?.length || 0), 0)
  }

  /**
   * Steps 1–3 of the cycle: push dirty rows, apply any conflicts the server
   * returned by overwriting local, then clear `dirty` on what was accepted.
   *
   * A row rejected for conflict has its server version written locally and is
   * no longer dirty — the local write lost, and retrying it would only lose
   * again. A row that is neither applied nor conflicted (a partial failure)
   * stays dirty and goes out next time.
   */
  async function push(settings) {
    const payload = await collectDirty()
    const pending = countRows(payload)
    if (pending === 0) return { pushed: 0, applied: 0, conflicts: 0 }

    const result = await call(`${settings.baseUrl}/api/changes`, {
      method: 'POST',
      token: settings.token,
      body: { deviceId: settings.deviceId, ...payload },
    })

    const appliedIds = new Set(result.applied || [])
    const conflicts = result.conflicts || []
    const clamped = result.clamped || {}
    let deferred = 0

    await db.transaction('rw', db.practices, db.entries, db.goals, async () => {
      for (const table of REPLICATED_TABLES) {
        const sent = (payload[table] || []).filter((row) => appliedIds.has(row.id))
        if (!sent.length) continue

        // Re-read rather than writing the snapshot taken before the network
        // call. Quick add is the most-used control in the application and sync
        // runs on a debounce without blocking it, so a row can very ordinarily
        // be edited while its own push is in flight. Writing the snapshot back
        // would overwrite that edit *and* mark it clean, losing it for good.
        const current = await db[table].bulkGet(sent.map((row) => row.id))
        const writes = []

        sent.forEach((row, index) => {
          const local = current[index]
          if (!local) return
          if (local.updatedAt !== row.updatedAt) {
            // Edited mid-flight: the newer local write has not been offered to
            // the server yet, so it stays dirty and goes out next cycle.
            deferred += 1
            return
          }
          writes.push({
            ...local,
            // Adopt the server's correction where it clamped a skewed clock,
            // otherwise this device keeps a timestamp that outranks every
            // later honest edit to the row — moving the very failure the
            // clamp exists to prevent from the server to the local cache.
            updatedAt: clamped[row.id] || local.updatedAt,
            // `serverSeq` marks a row as having reached the server; the
            // protocol returns one sequence for the batch rather than one per
            // row, which is all this flag is ever read for.
            dirty: 0,
            serverSeq: result.seq,
          })
        })

        if (writes.length) await db[table].bulkPut(writes)
      }

      for (const conflict of conflicts) {
        if (!REPLICATED_TABLES.includes(conflict.table)) continue
        const sent = (payload[conflict.table] || []).find((row) => row.id === conflict.id)
        const local = await db[conflict.table].get(conflict.id)
        // Same guard: an edit made during the push is newer than the server's
        // version and has never been offered to it, so it is not this
        // conflict's to overwrite.
        if (local && sent && local.updatedAt !== sent.updatedAt) {
          deferred += 1
          continue
        }
        await db[conflict.table].put({ ...conflict.server, dirty: 0 })
      }
    })

    // A per-table breakdown, so the notice can say "2 entries and 1 practice"
    // rather than a bare number the practitioner cannot act on.
    const byTable = {}
    for (const conflict of conflicts) {
      if (!REPLICATED_TABLES.includes(conflict.table)) continue
      byTable[conflict.table] = (byTable[conflict.table] || 0) + 1
    }

    return {
      pushed: pending,
      applied: appliedIds.size,
      conflicts: conflicts.length,
      conflictsByTable: byTable,
      // Rows edited while their own push was in flight; still dirty, retried
      // on the next cycle.
      deferred,
    }
  }

  /**
   * Steps 4–6: pull everything accepted since the watermark, merge it, and
   * only then advance the watermark.
   *
   * The write and the watermark advance share one transaction. An interrupted
   * pull therefore resumes from the old watermark and re-applies the same
   * rows, which is harmless because the merge is idempotent — whereas
   * advancing first would step over changes that were never written.
   */
  async function pull(settings) {
    const since = Number(settings.lastSyncedSeq) || 0
    const result = await call(`${settings.baseUrl}/api/changes?since=${since}`, {
      token: settings.token,
    })

    let merged = 0
    let skipped = 0

    await db.transaction('rw', db.practices, db.entries, db.goals, db.syncState, async () => {
      for (const table of REPLICATED_TABLES) {
        const rows = result[table] || []
        if (!rows.length) continue

        const localRows = await db[table].bulkGet(rows.map((row) => row.id))
        const localById = new Map(localRows.filter(Boolean).map((row) => [row.id, row]))

        const { writes, skipped: skippedRows } = mergeBatch(localById, rows)
        if (writes.length) await db[table].bulkPut(writes)
        merged += writes.length
        skipped += skippedRows.length
      }

      // Committed together with the merge above, never before it.
      await db.syncState.put({ key: 'lastSyncedSeq', value: result.seq })
    })

    return { seq: result.seq, merged, skipped, received: countRows(result) }
  }

  /**
   * One full cycle. Returns a plain result rather than throwing, because a
   * failed sync is an ordinary condition — the network is off, or the server
   * is down, and the application carries on regardless.
   */
  async function cycle() {
    const settings = await config()
    // An empty `serverUrl` is the ordinary case, not a missing one: the Worker
    // serves the application and the API from the same origin, so relative
    // paths are what the deployed app uses. Only the token is required.
    if (!settings.enabled || !settings.token) {
      return { ok: false, reason: 'disabled' }
    }

    settings.deviceId = await ensureDeviceId()

    try {
      const pushResult = await push(settings)
      // Re-read the watermark rather than trusting the copy taken before the
      // push, so a cycle that overlaps another does not pull from a stale one.
      const pullResult = await pull({
        ...settings,
        lastSyncedSeq: await syncStateRepo.get('lastSyncedSeq'),
      })
      const at = nowInstant()
      const state = { lastSyncAt: at, lastSyncError: null }

      // A superseded row lost the merge fairly — a newer edit of it exists —
      // but the person who made the losing edit gets no other signal that it
      // is gone. Record it so Settings can say so, and keep it until they
      // dismiss it rather than only while this tab is open.
      if (pushResult.conflicts > 0) {
        state.lastSupersede = {
          at,
          count: pushResult.conflicts,
          byTable: pushResult.conflictsByTable,
        }
      }

      await syncStateRepo.setMany(state)
      return { ok: true, at, push: pushResult, pull: pullResult }
    } catch (error) {
      const reason = error instanceof SyncAuthError ? 'auth' : 'network'
      await syncStateRepo.set('lastSyncError', {
        reason,
        message: String(error.message || error),
        at: nowInstant(),
      })
      return { ok: false, reason, message: String(error.message || error) }
    }
  }

  /** Rows written locally but not yet accepted by the server. */
  async function pendingCount() {
    return countRows(await collectDirty())
  }

  /**
   * After restoring from a snapshot, `serverSeq` and `lastSyncedSeq` are
   * cleared so the restored rows re-push as fresh writes rather than being
   * treated as already synced and skipped.
   */
  async function resetSyncMarkers() {
    await db.transaction('rw', db.practices, db.entries, db.goals, db.syncState, async () => {
      for (const table of REPLICATED_TABLES) {
        await db[table].toCollection().modify({ serverSeq: null, dirty: 1 })
      }
      await db.syncState.put({ key: 'lastSyncedSeq', value: 0 })
    })
  }

  return { cycle, push, pull, config, ensureDeviceId, pendingCount, resetSyncMarkers, collectDirty }
}
