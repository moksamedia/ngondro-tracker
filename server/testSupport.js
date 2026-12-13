/**
 * A D1-shaped adapter over `node:sqlite`, for tests.
 *
 * D1 *is* SQLite, so running the Worker's real SQL against a real engine
 * exercises the migrations, the column allowlist and the batch semantics for
 * real. A hand-written fake would only ever confirm that the Worker calls the
 * functions the fake implements.
 */

import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const MIGRATIONS_DIR = fileURLToPath(new URL('./migrations/', import.meta.url))

export function createTestD1(migrations = ['0001_init.sql']) {
  const sqlite = new DatabaseSync(':memory:')
  for (const file of migrations) {
    sqlite.exec(readFileSync(`${MIGRATIONS_DIR}${file}`, 'utf8'))
  }

  function prepare(sql) {
    let bound = []
    const statement = {
      bind(...values) {
        bound = values
        return statement
      },
      async all() {
        return { results: sqlite.prepare(sql).all(...bound), success: true }
      },
      async first() {
        return sqlite.prepare(sql).get(...bound) ?? null
      },
      async run() {
        return { success: true, meta: sqlite.prepare(sql).run(...bound) }
      },
      /** One statement's result inside a batch, shaped as D1 reports it. */
      execSync() {
        const prepared = sqlite.prepare(sql)
        if (/^\s*SELECT/i.test(sql)) {
          return { success: true, results: prepared.all(...bound), meta: { changes: 0 } }
        }
        const { changes } = prepared.run(...bound)
        return { success: true, results: [], meta: { changes } }
      },
    }
    return statement
  }

  return {
    prepare,
    /** D1 runs a batch as a single transaction; so does this. */
    async batch(statements) {
      sqlite.exec('BEGIN')
      try {
        const results = statements.map((statement) => statement.execSync())
        sqlite.exec('COMMIT')
        return results
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
    close() {
      sqlite.close()
    },
    raw: sqlite,
  }
}

/**
 * A `fetch` bound to the Worker, so the sync client can be driven end to end
 * without a network.
 */
export function createTestFetch(worker, env) {
  return async (url, init = {}) => {
    const request = new Request(new URL(url, 'https://ngondro.test').toString(), init)
    return worker.fetch(request, env)
  }
}
