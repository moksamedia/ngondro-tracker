// @vitest-environment happy-dom
/**
 * Corrections, from both places one can be entered.
 *
 * Rationale: a correction is typed as a plain amount with a switch beside it.
 * If the switch were ignored the entry would still save, still look like a
 * correction, and add to the total it was meant to reduce.
 */
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createHarness, mountPage, seedPractice } from './mountPage.js'
import DurationInput from '../components/DurationInput.vue'
import EntryDialog from '../components/EntryDialog.vue'
import QuickAdd from '../components/QuickAdd.vue'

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
  { measure: 'time', practice: { kind: 'timed', unit: 'minutes' }, figure: '−30m' },
  { measure: 'counts', practice: { kind: 'counted' }, figure: '−30' },
]

const seed = async (overrides) => {
  const practice = await seedPractice(harness.repos, { days: 1, count: 100, ...overrides })
  await harness.practiceStore.loadAll()
  return practice
}

const button = (wrapper, label) =>
  wrapper.findAllComponents({ name: 'QBtn' }).find((item) => item.text() === label)

/** The minutes field for time, the one number field for counts. */
const typeThirty = async (wrapper) => {
  const duration = wrapper.findComponent(DurationInput)
  const field = duration.exists()
    ? duration.findAll('input')[1]
    : wrapper.findAll('input[type="number"]')[0]
  await field.setValue('30')
}

const correction = async () => {
  await vi.waitFor(() => expect(harness.practiceStore.entries).toHaveLength(2))
  return harness.practiceStore.entries.find((entry) => entry.kind === 'correction')
}

describe.each(MEASURES)('correcting $measure', ({ practice: overrides, figure }) => {
  it('subtracts from quick add, and says so', async () => {
    const practice = await seed(overrides)
    const wrapper = mountPage(QuickAdd, harness, { practiceId: practice.id })
    await typeThirty(wrapper)
    const quickAdd = wrapper.findComponent(QuickAdd)
    const notify = vi.spyOn(quickAdd.vm.$q, 'notify')
    quickAdd.vm.isCorrection = true
    await button(wrapper, 'Record').trigger('click')

    expect((await correction()).count).toBe(-30)
    expect(harness.practiceStore.projectionFor(practice.id).aggregates.total).toBe(70)
    await vi.waitFor(() => expect(notify).toHaveBeenCalled())
    expect(notify.mock.calls[0][0].message).toBe(`${figure} · ${practice.name}`)
  })

  it('subtracts from the entry dialog', async () => {
    const practice = await seed(overrides)
    const wrapper = mountPage(EntryDialog, harness, { modelValue: true, practice })
    await flushPromises()
    const dialog = wrapper.findComponent(EntryDialog)
    if (overrides.kind === 'timed') await typeThirty(wrapper)
    else dialog.vm.form.inputValue = 30
    dialog.vm.form.isCorrection = true
    await flushPromises()
    await button(wrapper, 'Save').trigger('click')

    expect((await correction()).count).toBe(-30)
    expect(harness.practiceStore.projectionFor(practice.id).aggregates.total).toBe(70)
  })
})
