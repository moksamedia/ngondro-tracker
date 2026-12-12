import { describe, expect, it } from 'vitest'
import { nextSortOrder } from './presets.js'

describe('nextSortOrder', () => {
  it('starts at nought and follows the last practice', () => {
    expect(nextSortOrder([])).toBe(0)
    expect(nextSortOrder([{ sortOrder: 0 }, { sortOrder: 1 }])).toBe(2)
  })

  /** Deleting leaves a gap, so the number of practices is not the next place. */
  it('follows the last practice even when one has been deleted', () => {
    expect(nextSortOrder([{ sortOrder: 1 }, { sortOrder: 2 }])).toBe(3)
  })
})
