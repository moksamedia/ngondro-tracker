/**
 * The sync Worker.
 *
 * One Worker serves both the built application and the sync API from a single
 * origin, so there is no CORS to configure and no second deployment to keep
 * in step. Static assets are handled by the assets binding; this script only
 * ever sees /api/*.
 *
 * The server is authoritative for **ordering only**. It assigns a monotonic
 * sequence number to every accepted write and never arbitrates content beyond
 * `resolvePush`, which it imports from the client's domain layer so there is
 * exactly one definition of who wins.
 */

import { clampUpdatedAt, resolvePush } from '../src/domain/merge.js'
import { sanitiseRow, TABLE_NAMES, TABLES, toWireRow } from './tables.js'

/** Sized for the free plan: 10 ms of processor time and 50 queries a request. */
const MAX_ROWS_PER_PUSH = 500

/** A pull page holds about this many rows; see `getChanges` for the "about". */
const ROWS_PER_PAGE = 1000

/** The number a push writes onto its rows, read inside the push's own batch. */
const CURRENT_SEQ = '(SELECT value FROM sync_counter WHERE id = 1)'

/** A refusal that is the request's fault rather than the server's. */
class RequestError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 })
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() })
    }

    const denied = authorise(request, env)
    if (denied) return denied

    try {
      if (url.pathname === '/api/changes' && request.method === 'GET') {
        return json(await getChanges(env.DB, Number(url.searchParams.get('since')) || 0))
      }
      if (url.pathname === '/api/changes' && request.method === 'POST') {
        return json(await postChanges(env.DB, await request.json()))
      }
      if (url.pathname === '/api/health' && request.method === 'GET') {
        return json({ ok: true, seq: await readCounter(env.DB) })
      }
    } catch (error) {
      return json({ error: String(error?.message || error) }, error?.status || 500)
    }

    return json({ error: 'not found' }, 404)
  },
}

/**
 * Single user, so there are no accounts and no login screen: one long random
 * token, held as a Worker secret, required as a bearer token on every request.
 * That is the entire auth model.
 */
function authorise(request, env) {
  const expected = env.SYNC_TOKEN
  if (!expected) return json({ error: 'server has no SYNC_TOKEN configured' }, 503)

  const header = request.headers.get('Authorization') || ''
  const presented = header.startsWith('Bearer ') ? header.slice(7) : ''
  if (!presented || !timingSafeEqual(presented, expected)) {
    return json({ error: 'unauthorized' }, 401)
  }
  return null
}

/** Constant-time comparison, so the token cannot be recovered byte by byte. */
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false
  let difference = 0
  for (let index = 0; index < a.length; index += 1) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index)
  }
  return difference === 0
}

async function readCounter(db) {
  const row = await db.prepare('SELECT value FROM sync_counter WHERE id = 1').first()
  return row?.value ?? 0
}

/**
 * Everything accepted since the client's watermark, one page at a time.
 *
 * Tombstones travel as complete rows with `deletedAt` set, not as bare
 * identifiers. Sending only ids is cheaper on the wire but forces a second
 * code path in the merge and discards the `updatedAt` needed to resolve a
 * delete racing an edit. Rows here are small and the traffic is one person's,
 * so uniformity is worth more than bytes.
 *
 * `seq` is the number the page is complete up to, and the client's next
 * watermark. All the rows of one push share a number, so a page runs on to the
 * end of the push its last row belongs to: stopping part-way would put the
 * watermark past rows that were never sent. `more` says another page follows.
 *
 * A row written while this runs takes a number above `upto`, so it is left for
 * the next page or the next pull rather than lost.
 */
async function getChanges(db, since) {
  const everySeq = TABLE_NAMES.map((table) => `SELECT seq FROM ${table} WHERE seq > ?1`)
  const [counter, pageEnd] = await db.batch([
    db.prepare('SELECT value FROM sync_counter WHERE id = 1'),
    db
      .prepare(`SELECT seq FROM (${everySeq.join(' UNION ALL ')}) ORDER BY seq LIMIT 1 OFFSET ?2`)
      .bind(since, ROWS_PER_PAGE - 1),
  ])
  const latest = counter.results[0]?.value ?? 0
  const upto = pageEnd.results[0]?.seq ?? latest

  const pages = await db.batch(
    TABLE_NAMES.map((table) =>
      db
        .prepare(`SELECT * FROM ${table} WHERE seq > ? AND seq <= ? ORDER BY seq ASC`)
        .bind(since, upto),
    ),
  )

  const payload = { seq: upto, more: upto < latest }
  TABLE_NAMES.forEach((table, index) => {
    payload[table] = pages[index].results.map((row) => toWireRow(table, row)).filter(Boolean)
  })
  return payload
}

/**
 * Reduce a push to rows that can be compared with stored ones: known columns
 * only, values as the database would hold them, and `serverSeq` kept as the
 * number the sender last saw.
 */
function readPush(body, serverNow) {
  const rowsIn = (table) => (Array.isArray(body?.[table]) ? body[table] : [])
  const total = TABLE_NAMES.reduce((sum, table) => sum + rowsIn(table).length, 0)
  if (total > MAX_ROWS_PER_PUSH) {
    throw new RequestError(413, `push too large: ${total} rows, at most ${MAX_ROWS_PER_PUSH}`)
  }

  const incoming = {}
  // Which rows had their timestamp pulled back, so the pushing client can
  // adopt the corrected value. Without this the client keeps its own skewed
  // timestamp locally and outranks every later honest edit to that row.
  const clamped = {}

  for (const table of TABLE_NAMES) {
    incoming[table] = []
    for (const raw of rowsIn(table)) {
      const row = sanitiseRow(table, raw)
      if (!row) continue
      for (const column of TABLES[table]) row[column] = normalise(row[column])

      // `updatedAt` is client wall-clock and is used only for conflict
      // resolution. Clamping it to the server's own clock stops one device
      // with a badly wrong clock from winning every conflict from then on,
      // including ones dated years in the future.
      const updatedAt = clampUpdatedAt(row.updatedAt, serverNow)
      if (updatedAt !== row.updatedAt) clamped[row.id] = updatedAt

      const serverSeq = Number.isInteger(raw.serverSeq) ? raw.serverSeq : null
      incoming[table].push({ ...row, updatedAt, serverSeq })
    }
  }

  return { incoming, clamped }
}

/**
 * Apply a push.
 *
 * Everything that changes the database goes into one `batch`, which D1 runs as
 * a single transaction: add one to the counter, write each row with the
 * counter's new value, read that value back. Two pushes arriving together
 * therefore cannot be given the same number, and a partial push cannot leave a
 * gap that a client watermark would step over.
 *
 * The rows were compared with what was stored *before* that transaction, so
 * each write is conditional on the stored version still being the one that was
 * compared. A write that finds it changed does nothing, and the row is left
 * out of `applied`: it stays unsent on the device and goes out again.
 */
async function postChanges(db, body) {
  const { incoming, clamped } = readPush(body, new Date())
  const applied = []
  const seqs = {}
  const conflicts = []
  const writes = []

  const accept = (id, seq) => {
    applied.push(id)
    seqs[id] = seq
  }

  for (const table of TABLE_NAMES) {
    const stored = await fetchExisting(
      db,
      table,
      incoming[table].map((row) => row.id),
    )
    for (const row of incoming[table]) {
      const current = stored.get(row.id) || null
      const { outcome } = resolvePush(current, row, TABLES[table])
      if (outcome === 'conflict') conflicts.push({ table, id: row.id, server: current })
      else if (outcome === 'unchanged') accept(row.id, current.serverSeq)
      else writes.push({ id: row.id, statement: guardedWrite(db, table, row, current) })
    }
  }

  if (!writes.length) return { seq: await readCounter(db), applied, seqs, conflicts, clamped }

  const results = await db.batch([
    db.prepare('UPDATE sync_counter SET value = value + 1 WHERE id = 1'),
    ...writes.map((write) => write.statement),
    db.prepare('SELECT value FROM sync_counter WHERE id = 1'),
  ])
  const seq = results[results.length - 1].results[0].value

  // D1 does not undo a batch because a statement matched nothing, so whether
  // each guarded write took effect has to be read from its own row count.
  writes.forEach(({ id }, index) => {
    if (results[index + 1].meta.changes > 0) accept(id, seq)
  })

  return { seq, applied, seqs, conflicts, clamped }
}

/** The stored versions of these rows, shaped for the wire, by id. */
async function fetchExisting(db, table, ids) {
  const map = new Map()
  if (!ids.length) return map
  // Chunked because SQLite caps bound parameters per statement.
  for (let index = 0; index < ids.length; index += 100) {
    const chunk = ids.slice(index, index + 100)
    const placeholders = chunk.map(() => '?').join(',')
    const { results } = await db
      .prepare(`SELECT * FROM ${table} WHERE id IN (${placeholders})`)
      .bind(...chunk)
      .all()
    for (const row of results || []) map.set(row.id, toWireRow(table, row))
  }
  return map
}

/**
 * Write a row only if the stored version is still `current`, or the row is
 * still absent when `current` is null. `IS` rather than `=`, so that absent
 * matches null.
 *
 * REPLACE rather than an upsert because it fills a NULL with the column's
 * default where the column is NOT NULL. A row from an old backup that lacks a
 * field would otherwise fail, and take the whole batch with it.
 */
function guardedWrite(db, table, row, current) {
  const columns = TABLES[table]
  const placeholders = columns.map(() => '?').join(', ')
  return db
    .prepare(
      `INSERT OR REPLACE INTO ${table} (${columns.join(', ')}, seq)
       SELECT ${placeholders}, ${CURRENT_SEQ}
       WHERE (SELECT seq FROM ${table} WHERE id = ?) IS ?`,
    )
    .bind(...columns.map((column) => row[column]), row.id, current?.serverSeq ?? null)
}

/** D1 accepts null, number and string; booleans and objects have to be reduced. */
function normalise(value) {
  if (value === undefined || value === null) return null
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'number' || typeof value === 'string') return value
  return JSON.stringify(value)
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders() },
  })
}

export { getChanges, postChanges, authorise }
