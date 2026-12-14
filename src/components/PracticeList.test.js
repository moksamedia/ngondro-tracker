// @vitest-environment happy-dom
/**
 * The practices list and changing its order.
 *
 * Rationale: the order is used everywhere in the application and synced to
 * every device, so what is dropped has to be what is saved. The drag library
 * moves the row in the page itself, behind Vue's back, which is the part most
 * likely to leave the screen and the database disagreeing.
 */
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import Sortable from 'sortablejs'
import { createHarness, mountPage, seedPractice } from '../test/mountPage.js'
import PracticeList from './PracticeList.vue'
import PracticesPage from '../pages/PracticesPage.vue'

let harness
let wrapper

beforeEach(async () => {
  harness = await createHarness()
})

afterEach(async () => {
  wrapper?.unmount()
  await harness.db.delete()
  vi.restoreAllMocks()
})

/** Mounts the page, which hands the list whatever the store now holds. */
async function mountWith(...names) {
  for (const [sortOrder, name] of names.entries()) {
    await seedPractice(harness.repos, { name, days: 0, sortOrder })
  }
  await harness.practiceStore.loadAll()
  wrapper = mountPage(PracticesPage, harness)
  await flushPromises()
}

const button = (label) => wrapper.findAll('button').find((item) => item.text().includes(label))
const handles = () => wrapper.findAll('[data-handle]')
const shown = () => wrapper.findAll('.ng-practice-list__name').map((name) => name.text())
const stored = async () => (await harness.repos.practices.all()).map(({ name }) => name)

/** What the drag library does when a row is dropped. */
async function drop(from, to) {
  const body = wrapper.find('tbody').element
  const { options } = Sortable.get(body)
  const item = body.children[from]
  options.onChoose({ item })
  body.insertBefore(item, body.children[to > from ? to + 1 : to] ?? null)
  options.onEnd({ item, from: body, oldDraggableIndex: from, newDraggableIndex: to })
  await flushPromises()
}

describe('repositioning', () => {
  it('shows handles only while repositioning', async () => {
    await mountWith('Refuge', 'Bodhicitta')
    expect(handles()).toHaveLength(0)

    await button('Reposition').trigger('click')
    expect(handles()).toHaveLength(2)

    await button('Done').trigger('click')
    expect(handles()).toHaveLength(0)
    expect(Sortable.get(wrapper.find('tbody').element)).toBeFalsy()
  })

  it.each([
    { from: 0, to: 2, expected: ['Bodhicitta', 'Vajrasattva', 'Refuge'] },
    { from: 2, to: 0, expected: ['Vajrasattva', 'Refuge', 'Bodhicitta'] },
    { from: 0, to: 1, expected: ['Bodhicitta', 'Refuge', 'Vajrasattva'] },
  ])('saves and shows a row dropped from $from to $to', async ({ from, to, expected }) => {
    await mountWith('Refuge', 'Bodhicitta', 'Vajrasattva')
    await button('Reposition').trigger('click')

    await drop(from, to)

    expect(shown()).toEqual(expected)
    await vi.waitFor(async () => expect(await stored()).toEqual(expected))
    await vi.waitFor(() =>
      expect(harness.practiceStore.practices.map(({ name }) => name)).toEqual(expected),
    )
    await flushPromises()
    expect(shown()).toEqual(expected)
  })

  it('keeps both of two quick moves', async () => {
    await mountWith('Refuge', 'Bodhicitta', 'Vajrasattva')
    await button('Reposition').trigger('click')

    await drop(0, 2)
    await drop(0, 1)

    const expected = ['Vajrasattva', 'Bodhicitta', 'Refuge']
    expect(shown()).toEqual(expected)
    await vi.waitFor(async () => expect(await stored()).toEqual(expected))
  })

  it('writes nothing when a row is put back where it was', async () => {
    await mountWith('Refuge', 'Bodhicitta')
    const reorder = vi.spyOn(harness.practiceStore, 'reorderPractices')
    await button('Reposition').trigger('click')
    await drop(1, 1)
    expect(reorder).not.toHaveBeenCalled()
  })

  it('moves a row with the arrow keys, stopping at the ends', async () => {
    await mountWith('Refuge', 'Bodhicitta')
    await button('Reposition').trigger('click')

    await handles()[0].trigger('keydown', { key: 'ArrowUp' })
    expect(shown()).toEqual(['Refuge', 'Bodhicitta'])

    await handles()[0].trigger('keydown', { key: 'ArrowDown' })
    await vi.waitFor(async () => expect(await stored()).toEqual(['Bodhicitta', 'Refuge']))
    expect(shown()).toEqual(['Bodhicitta', 'Refuge'])
  })

  it('is not offered for a single practice', async () => {
    await mountWith('Refuge')
    expect(button('Reposition')).toBeUndefined()
  })
})

describe('the line a phone shows', () => {
  async function summaryOf(overrides) {
    const practice = await seedPractice(harness.repos, { days: 0, ...overrides })
    await harness.practiceStore.loadAll()
    wrapper = mountPage(PracticeList, harness, { practices: [practice] })
    return wrapper.find('.ng-practice-list__summary').text()
  }

  it('gives the total, target and percentage', async () => {
    expect(await summaryOf({ days: 10 })).toBe('1,080 of 111,111 prostrations · 1%')
  })

  it('mentions an opening balance when there is one', async () => {
    expect(await summaryOf({ openingBalance: 40000 })).toContain('· opening 40,000')
  })

  it('names a status only when it is not active', async () => {
    expect(await summaryOf({ status: 'paused' })).toContain('paused')
  })

  it('reads as time for a timed practice', async () => {
    const summary = await summaryOf({ kind: 'timed', unit: 'minutes', targetCount: 6000 })
    expect(summary).toBe('0m of 100h · 0%')
  })
})
