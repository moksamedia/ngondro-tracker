// @vitest-environment happy-dom
/**
 * Editing an amount where it stands, in the entries table.
 *
 * Rationale: this is the quickest way to overwrite a session that was logged
 * correctly, so it has to save what was typed, and only that.
 */
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOMWrapper, flushPromises } from '@vue/test-utils'
import { createHarness, mountPage, seedPractice } from '../test/mountPage.js'
import EntriesTable from './EntriesTable.vue'

let harness

beforeEach(async () => {
  harness = await createHarness()
})

afterEach(async () => {
  await harness.db.delete()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

const MEASURES = [
  { measure: 'time', practice: { kind: 'timed', unit: 'minutes' }, count: 90, shown: '1h 30m' },
  { measure: 'counts', practice: { kind: 'counted' }, count: 108, shown: '108' },
]

/** Opens the inline edit on a practice's only entry. */
async function openEdit({ practice: overrides, count, shown }) {
  const practice = await seedPractice(harness.repos, { days: 0, ...overrides })
  const entry = await harness.repos.entries.create({
    practiceId: practice.id,
    practiceDate: '2025-06-10',
    count,
  })
  await harness.practiceStore.loadAll()
  const wrapper = mountPage(EntriesTable, harness, { practice, entries: [entry] })
  await flushPromises()
  const cell = wrapper.findAll('td').find((td) => td.text() === shown)
  await cell.trigger('click')
  await flushPromises()

  // The popup is drawn at the end of the document, outside the table.
  const popup = new DOMWrapper(document.querySelector('.q-popup-edit'))
  const save = () =>
    popup
      .findAll('button')
      .find((button) => button.text() === 'Save')
      .trigger('click')
  // From the store: it reloads last, so nothing is still writing at teardown.
  const saved = () => harness.practiceStore.entries.find(({ id }) => id === entry.id).count
  return { popup, inputs: popup.findAll('input'), save, saved }
}

describe.each(MEASURES)('editing $measure inline', (measure) => {
  it('does not save an emptied field as nothing done', async () => {
    const { popup, inputs, save, saved } = await openEdit(measure)
    const update = vi.spyOn(harness.practiceStore, 'updateEntry')
    for (const input of inputs) await input.setValue('')
    // Still empty: not refilled with noughts behind the typing.
    expect(inputs.map((input) => input.element.value).join('')).toBe('')

    await save()
    await flushPromises()
    // The call, not only the result: a write would land after this line.
    expect(update).not.toHaveBeenCalled()
    expect(saved()).toBe(measure.count)
    expect(popup.text()).toContain('Enter an amount')
  })

  it('saves on Enter', async () => {
    const { inputs, saved } = await openEdit(measure)
    await inputs[0].setValue('2')
    await inputs[0].trigger('keyup', { key: 'Enter' })
    const expected = measure.measure === 'time' ? 150 : 2
    await vi.waitFor(() => expect(saved()).toBe(expected))
  })
})
