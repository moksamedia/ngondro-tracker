/**
 * The row shapes, checked against the database they have to fit.
 *
 * Rationale: a push is one transaction, so a single row the database refuses
 * takes the whole push down with it, and the device that sent it stops syncing
 * altogether. `sanitiseRow` has to turn such a row away first, which means its
 * idea of what is required must match the schema's.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sanitiseRow, TABLE_NAMES } from './tables.js'
import { createTestD1 } from './testSupport.js'

let db

beforeEach(() => {
  db = createTestD1()
})

afterEach(() => {
  db.close()
})

/** A row with a value in every column the schema insists on. */
async function fullRow(table) {
  const { results } = await db.prepare(`PRAGMA table_info(${table})`).all()
  const required = results
    .filter((column) => column.notnull === 1 && column.dflt_value === null)
    .map((column) => column.name)
  return { required, row: Object.fromEntries(['id', ...required].map((name) => [name, 'x'])) }
}

describe('rows the database would refuse', () => {
  /**
   * Read from the schema rather than listed here, so that a migration adding a
   * required column fails this test instead of stopping a device.
   */
  it.each(TABLE_NAMES)('are turned away from %s', async (table) => {
    const { required, row } = await fullRow(table)
    expect(sanitiseRow(table, row)).toMatchObject(row)

    // A missing `createdAt` is filled in from `updatedAt`.
    for (const column of required.filter((name) => name !== 'createdAt')) {
      expect(sanitiseRow(table, { ...row, [column]: null }), `${column} null`).toBe(null)
      expect(sanitiseRow(table, { ...row, [column]: undefined }), `${column} absent`).toBe(null)
    }
  })
})
