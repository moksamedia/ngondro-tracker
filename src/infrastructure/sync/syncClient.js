/**
 * The sync client.
 *
 * Local-first: the client is the working copy and is always authoritative for
 * its own writes. The server exists to move changes between devices and to
 * hold a durable copy. It is authoritative for *ordering only* — it assigns a
 * monotonic sequence number to every accepted write and never arbitrates
 * content beyond the merge rules in `domain/merge.js`.
 *
 * Each row's `serverSeq` is the number the server gave the version this device
 * last saw. Sending it back is how the server tells an edit of that version
 * from a rival to it, so it is kept accurate even on rows still unsent.
 *
 * A sync failure is an ordinary condition, not an error state. Nothing here
 * throws into the UI, and nothing here blocks a local write.
 */

import { REPLICATED_TABLES } from '../db/db.js'
import { recalculateMeterCounts } from '../db/meterChain.js'
import { mergeBatch } from '../../domain/merge.js'
import { newId, nowInstant } from '../db/record.js'

export class SyncDisabledError extends Error {}
export class SyncAuthError extends Error {}
/** The server was reached and answered, but some rows are still unsent. */
export class SyncIncompleteError extends Error {}

/** The most rows the server takes in one push. */
const ROWS_PER_PUSH = 500

/**
 * What a cycle has committed so far. Kept outside the steps that fill it in,
 * because a later batch or page can fail after earlier ones have already
 * changed what is on this device, and the caller has to know that they did.
 */
const newPushTotals = () => ({
  pushed: 0,
  applied: 0,
  conflicts: 0,
  // A per-table breakdown, so the notice can say "2 entries and 1 practice"
  // rather than a bare number the practitioner cannot act on.
  conflictsByTable: {},
  // Rows edited while their own push was in flight; still dirty, retried on
  // the next cycle.
  deferred: 0,
  // Rows the server neither took nor answered with its own version.
  leftBehind: 0,
})
const newPullTotals = () => ({ seq: null, merged: 0, skipped: 0, received: 0 })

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
   * Notice a server that has been restored to an earlier time.
   *
   * Its counter is then lower than this device's watermark, and it is missing
   * rows this device believes were sent. Asked before the push rather than
   * found out from the pull: numbers are handed out again after a restore, so
   * an old number could match the new number of a version never seen here.
   */
  async function checkServerHistory(settings) {
    const { seq } = await call(`${settings.baseUrl}/api/health`, { token: settings.token })
    if (seq < (Number(settings.lastSyncedSeq) || 0)) await resetSyncMarkers({ forget: true })
  }

  /** The unsent rows' keys, in groups the server will accept. */
  async function unsentBatches() {
    const keys = []
    for (const table of REPLICATED_TABLES) {
      const ids = await db[table].where('dirty').equals(1).primaryKeys()
      keys.push(...ids.map((id) => ({ table, id })))
    }
    const batches = []
    for (let index = 0; index < keys.length; index += ROWS_PER_PUSH) {
      batches.push(keys.slice(index, index + ROWS_PER_PUSH))
    }
    return batches
  }

  /** The rows as they are now, which may be newer than when they were listed. */
  async function readUnsent(batch) {
    const payload = {}
    for (const table of REPLICATED_TABLES) {
      const ids = batch.filter((key) => key.table === table).map((key) => key.id)
      const rows = ids.length ? await db[table].bulkGet(ids) : []
      payload[table] = rows.filter((row) => row?.dirty)
    }
    return payload
  }

  /**
   * Push every unsent row, a batch at a time, recording each answer before
   * sending the next. A batch that fails leaves the ones before it settled and
   * the rest unsent. Each row is offered once a cycle, so one the server will
   * not take cannot hold the cycle in a loop.
   */
  async function push(settings, totals = newPushTotals()) {
    for (const batch of await unsentBatches()) {
      const payload = await readUnsent(batch)
      if (countRows(payload) === 0) continue

      const response = await call(`${settings.baseUrl}/api/changes`, {
        method: 'POST',
        token: settings.token,
        body: { deviceId: settings.deviceId, ...payload },
      })
      await recordPush(payload, response, totals)
    }
    return totals
  }

  /**
   * Record the server's answer to one batch, in one transaction.
   *
   * Local rows are re-read rather than written back from the payload. Quick
   * add is the most-used control in the application and sync runs on a
   * debounce without blocking it, so a row can very ordinarily be edited while
   * its own push is in flight. Writing the payload back would overwrite that
   * edit *and* mark it clean, losing it for good.
   */
  async function recordPush(payload, response, totals) {
    const next = { ...totals, conflictsByTable: { ...totals.conflictsByTable } }
    next.pushed += countRows(payload)
    const practiceIds = []
    const answer = {
      accepted: new Map((response.applied || []).map((id) => [id, response.seqs[id]])),
      conflicts: new Map((response.conflicts || []).map(({ id, server }) => [id, server])),
      clamped: response.clamped || {},
    }

    await db.transaction('rw', db.practices, db.entries, db.goals, db.syncState, async () => {
      for (const table of REPLICATED_TABLES) {
        const sent = payload[table]
        if (!sent.length) continue

        const current = await db[table].bulkGet(sent.map((row) => row.id))
        const writes = []
        sent.forEach((row, index) => {
          const { outcome, record } = settleSentRow(row, current[index], answer)
          next[outcome] += 1
          if (outcome === 'conflicts') {
            next.conflictsByTable[table] = (next.conflictsByTable[table] || 0) + 1
            if (table === 'entries') practiceIds.push(row.practiceId, record.practiceId)
          }
          if (record) writes.push(record)
        })
        if (writes.length) await db[table].bulkPut(writes)
      }

      await recalculateMeterCounts(db, practiceIds)

      // A superseded row lost the merge fairly, but the person who made the
      // losing edit gets no other signal that it is gone. Stored in the same
      // step that replaces the row, so that a failure later in the cycle
      // cannot lose the notice, and kept until they dismiss it.
      if (next.conflicts > totals.conflicts) {
        const notice = { at: nowInstant(), count: next.conflicts, byTable: next.conflictsByTable }
        await db.syncState.put({ key: 'lastSupersede', value: notice })
      }
    })

    Object.assign(totals, next)
  }

  /**
   * Pull everything accepted since the watermark, page by page.
   *
   * Each page's rows and the watermark it leads to share one transaction. An
   * interrupted pull therefore resumes from the last page that landed and
   * re-applies at most the one that did not, which is harmless because the
   * merge is idempotent — whereas advancing first would step over changes that
   * were never written.
   */
  async function pull(settings, totals = newPullTotals()) {
    let since = Number(settings.lastSyncedSeq) || 0
    let more = true
    while (more) {
      const page = await call(`${settings.baseUrl}/api/changes?since=${since}`, {
        token: settings.token,
      })
      // Lowering the watermark here would hide the restore from the next cycle.
      if (page.seq < since) throw new Error('the server was restored during this sync')
      await applyPage(page, totals)
      more = Boolean(page.more) && page.seq > since
      since = page.seq
    }
    return totals
  }

  async function applyPage(page, totals) {
    const next = { ...totals, seq: page.seq, received: totals.received + countRows(page) }
    const practiceIds = []

    await db.transaction('rw', db.practices, db.entries, db.goals, db.syncState, async () => {
      for (const table of REPLICATED_TABLES) {
        const rows = page[table] || []
        if (!rows.length) continue

        const localRows = await db[table].bulkGet(rows.map((row) => row.id))
        const localById = new Map(localRows.filter(Boolean).map((row) => [row.id, row]))

        const { writes, skipped } = mergeBatch(localById, rows)
        if (writes.length) await db[table].bulkPut(writes)
        next.merged += writes.length
        next.skipped += skipped.length

        if (table === 'entries') {
          for (const row of writes) {
            practiceIds.push(row.practiceId, localById.get(row.id)?.practiceId)
          }
        }
      }

      await recalculateMeterCounts(db, practiceIds)

      // Committed together with the merge above, never before it.
      await db.syncState.put({ key: 'lastSyncedSeq', value: page.seq })
    })

    Object.assign(totals, next)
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
    const pushed = newPushTotals()
    const pulled = newPullTotals()

    try {
      await checkServerHistory(settings)
      await push(settings, pushed)
      // Re-read the watermark rather than trusting the copy taken before the
      // push: another cycle may have moved it, or the check above reset it.
      await pull({ ...settings, lastSyncedSeq: await syncStateRepo.get('lastSyncedSeq') }, pulled)

      if (pushed.leftBehind) {
        const rows = pushed.leftBehind === 1 ? '1 change was' : `${pushed.leftBehind} changes were`
        throw new SyncIncompleteError(`${rows} not accepted and will be sent again`)
      }

      const at = nowInstant()
      await syncStateRepo.setMany({ lastSyncAt: at, lastSyncError: null })
      return { ok: true, at, push: pushed, pull: pulled }
    } catch (error) {
      const reason = failureReason(error)
      const message = String(error.message || error)
      await syncStateRepo.set('lastSyncError', { reason, message, at: nowInstant() })
      return { ok: false, reason, message, push: pushed, pull: pulled }
    }
  }

  /** Rows written locally but not yet accepted by the server. */
  async function pendingCount() {
    return countRows(await collectDirty())
  }

  /**
   * Mark every row unsent and start the pull again from zero.
   *
   * A row already unsent keeps its number unless told to `forget` it. The
   * number is what lets a row restored from a backup replace its own deletion.
   * Only a restored server makes every old number meaningless.
   *
   * A clean row loses its number, so call this only on a device that has just
   * pulled: the sync store's `resetMarkers` sees to that.
   */
  async function resetSyncMarkers({ forget = false } = {}) {
    await db.transaction('rw', db.practices, db.entries, db.goals, db.syncState, async () => {
      for (const table of REPLICATED_TABLES) {
        await db[table].toCollection().modify((row) => {
          if (forget || !row.dirty) row.serverSeq = null
          row.dirty = 1
        })
      }
      await db.syncState.put({ key: 'lastSyncedSeq', value: 0 })
    })
  }

  return { cycle, push, pull, config, ensureDeviceId, pendingCount, resetSyncMarkers, collectDirty }
}

/**
 * What the server's answer means for one row that was sent: which total it
 * counts towards, and the local row to write, if any.
 *
 * `local` is the row as it is now. A different `updatedAt` from the one sent
 * means it was edited while the push was in flight; that edit has not been
 * offered to the server, so it stays and stays unsent.
 */
function settleSentRow(sent, local, { accepted, conflicts, clamped }) {
  const edited = Boolean(local) && local.updatedAt !== sent.updatedAt

  if (accepted.has(sent.id)) {
    const serverSeq = accepted.get(sent.id)
    // The edit follows from the version just accepted, so it takes that number.
    if (edited) return { outcome: 'deferred', record: { ...local, serverSeq } }
    // Adopt the server's correction where it clamped a skewed clock, otherwise
    // this device keeps a timestamp that outranks every later honest edit to
    // the row.
    const updatedAt = clamped[sent.id] || sent.updatedAt
    return { outcome: 'applied', record: { ...(local || sent), updatedAt, serverSeq, dirty: 0 } }
  }

  const server = conflicts.get(sent.id)
  if (!server) return { outcome: 'leftBehind', record: null }
  // The edit does not follow from the server's version, which nobody here has
  // seen, so the old number stays and the next push settles the two.
  if (edited) return { outcome: 'deferred', record: null }
  // The local write lost, and retrying it would only lose again.
  return { outcome: 'conflicts', record: { ...server, dirty: 0 } }
}

function failureReason(error) {
  if (error instanceof SyncAuthError) return 'auth'
  if (error instanceof SyncIncompleteError) return 'incomplete'
  return 'network'
}
