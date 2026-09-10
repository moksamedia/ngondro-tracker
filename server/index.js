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
 * `mergeRecord`, which it imports from the client's domain layer so there is
 * exactly one definition of who wins.
 */

import { clampUpdatedAt, resolvePush } from '../src/domain/merge.js'
import { sanitiseRow, TABLE_NAMES, TABLES, toWireRow } from './tables.js'

const MAX_ROWS_PER_PUSH = 5000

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
      return json({ error: String(error?.message || error) }, 500)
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
 * Everything accepted since the client's watermark.
 *
 * Tombstones travel as complete rows with `deletedAt` set, not as bare
 * identifiers. Sending only ids is cheaper on the wire but forces a second
 * code path in the merge and discards the `updatedAt` needed to resolve a
 * delete racing an edit. Rows here are small and the traffic is one person's,
 * so uniformity is worth more than bytes.
 */
async function getChanges(db, since) {
  const seq = await readCounter(db)
  const payload = { seq }

  for (const table of TABLE_NAMES) {
    const { results } = await db
      .prepare(`SELECT * FROM ${table} WHERE seq > ? ORDER BY seq ASC`)
      .bind(since)
      .all()
    payload[table] = (results || []).map((row) => toWireRow(table, row)).filter(Boolean)
  }

  return payload
}

/**
 * Apply a push.
 *
 * The counter increment and every row write go into one `batch`, which D1
 * runs as a single transaction. A partial push therefore cannot leave a gap
 * that a client watermark would step over: either the whole batch lands at
 * the new sequence, or none of it does and the client retries.
 */
async function postChanges(db, body) {
  const serverNow = new Date()
  const incoming = {}
  // Which rows had their timestamp pulled back, so the pushing client can
  // adopt the corrected value. Without this the client keeps its own skewed
  // timestamp locally and outranks every later honest edit to that row.
  const clamped = {}
  let total = 0

  for (const table of TABLE_NAMES) {
    const rows = Array.isArray(body?.[table]) ? body[table] : []
    incoming[table] = rows
      .map((row) => sanitiseRow(table, row))
      .filter(Boolean)
      // `updatedAt` is client wall-clock and is used only for conflict
      // resolution. Clamping it to the server's own clock stops one device
      // with a badly wrong clock from winning every conflict from then on,
      // including ones dated years in the future.
      .map((row) => {
        const updatedAt = clampUpdatedAt(row.updatedAt, serverNow)
        if (updatedAt !== row.updatedAt) clamped[row.id] = updatedAt
        return { ...row, updatedAt }
      })
    total += incoming[table].length
  }

  if (total === 0) return { seq: await readCounter(db), applied: [], conflicts: [], clamped: {} }
  if (total > MAX_ROWS_PER_PUSH) {
    return {
      error: `push too large: ${total} rows`,
      seq: await readCounter(db),
      applied: [],
      conflicts: [],
      clamped: {},
    }
  }

  const stored = {}
  for (const table of TABLE_NAMES) {
    stored[table] = await fetchExisting(
      db,
      table,
      incoming[table].map((row) => row.id),
    )
  }

  const applied = []
  const conflicts = []
  const writes = []
  const nextSeq = (await readCounter(db)) + 1

  for (const table of TABLE_NAMES) {
    for (const row of incoming[table]) {
      const result = resolvePush(stored[table].get(row.id) || null, row)
      if (result.outcome === 'conflict') {
        conflicts.push({ table, id: row.id, server: toWireRow(table, stored[table].get(row.id)) })
        continue
      }
      applied.push(row.id)
      writes.push(upsertStatement(db, table, row, nextSeq))
    }
  }

  if (!writes.length) return { seq: await readCounter(db), applied, conflicts, clamped }

  await db.batch([
    db.prepare('UPDATE sync_counter SET value = ? WHERE id = 1').bind(nextSeq),
    ...writes,
  ])

  return { seq: nextSeq, applied, conflicts, clamped }
}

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
    for (const row of results || []) map.set(row.id, row)
  }
  return map
}

function upsertStatement(db, table, row, seq) {
  const columns = [...TABLES[table], 'seq']
  const values = columns.map((column) => (column === 'seq' ? seq : normalise(row[column])))
  const placeholders = columns.map(() => '?').join(', ')
  return db
    .prepare(`INSERT OR REPLACE INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`)
    .bind(...values)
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
