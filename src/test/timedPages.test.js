// @vitest-environment happy-dom
/**
 * A timed practice, through the real pages and a real in-memory database.
 *
 * Rationale: time shares its storage with counts, so a screen that forgets to
 * ask which it has still works — it just says "6,000" where it means "100h".
 */
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createHarness, mountPage, seedPractice } from './mountPage.js'
import OverviewPage from '../pages/OverviewPage.vue'
import EntryDialog from '../components/EntryDialog.vue'
import PracticeForm from '../components/PracticeForm.vue'
import DurationInput from '../components/DurationInput.vue'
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

const seedTimed = (overrides = {}) =>
  seedPractice(harness.repos, {
    name: 'Level 1: Nectar of the Path',
    kind: 'timed',
    unit: 'minutes',
    targetCount: 6000,
    days: 0,
    ...overrides,
  })

const button = (wrapper, label) =>
  wrapper.findAllComponents({ name: 'QBtn' }).find((item) => item.text() === label)

describe('logging time', () => {
  it('records minutes and shows them against the hours target', async () => {
    const practice = await seedTimed()
    await harness.practiceStore.loadAll()
    const wrapper = mountPage(OverviewPage, harness)
    const quickAdd = wrapper.findComponent(QuickAdd)

    // Nothing about repetitions is offered.
    expect(quickAdd.text()).not.toContain('Counter')
    expect(quickAdd.text()).not.toContain('Minutes (optional)')

    await quickAdd.findComponent(DurationInput).findAll('input')[1].setValue('45')
    await button(quickAdd, 'Record').trigger('click')
    await vi.waitFor(() => expect(harness.practiceStore.entries).toHaveLength(1))
    await flushPromises()

    const [entry] = await harness.repos.entries.listByPractice(practice.id)
    expect(entry).toMatchObject({ count: 45, inputMode: 'count', durationMinutes: null })
    expect(wrapper.text()).toContain('45m')
    expect(wrapper.text()).toContain('of 100h')
    expect(wrapper.text()).toContain('99h 15m remaining')
  })

  it('logs a length of time from a shortcut', async () => {
    await seedTimed()
    await harness.practiceStore.loadAll()
    const quickAdd = mountPage(OverviewPage, harness).findComponent(QuickAdd)

    await button(quickAdd, '+1h').trigger('click')
    await vi.waitFor(() => expect(harness.practiceStore.entries).toHaveLength(1))
    expect(harness.practiceStore.entries[0].count).toBe(60)
  })

  /** A half-typed 108 prostrations must not become 108 minutes. */
  it('carries nothing across when the practice changes kind', async () => {
    const counted = await seedPractice(harness.repos, { days: 0, sortOrder: 0 })
    const timed = await seedTimed({ sortOrder: 1 })
    await harness.practiceStore.loadAll()
    const quickAdd = mountPage(OverviewPage, harness).findComponent(QuickAdd)

    expect(quickAdd.vm.practiceId).toBe(counted.id)
    quickAdd.vm.inputMode = 'meter'
    quickAdd.vm.amount = 108
    quickAdd.vm.practiceId = timed.id
    await flushPromises()

    expect(quickAdd.vm.inputMode).toBe('count')
    expect(quickAdd.vm.amount).toBe(null)
  })

  it('counts an opening balance towards progress and not towards the pace', async () => {
    const practice = await seedTimed({ openingBalance: 2400, days: 5, count: 30 })
    await harness.practiceStore.loadAll()
    const { aggregates, rates } = harness.practiceStore.projectionFor(practice.id)

    expect(aggregates.total).toBe(2550)
    expect(rates.active).toBe(30)
    expect(mountPage(OverviewPage, harness).text()).toContain('42h 30m')
  })
})

describe('editing time', () => {
  it('opens a session as hours and minutes and saves whole minutes', async () => {
    const practice = await seedTimed()
    const entry = await harness.repos.entries.create({
      practiceId: practice.id,
      practiceDate: '2025-06-10',
      count: 90,
    })
    await harness.practiceStore.loadAll()
    const wrapper = mountPage(EntryDialog, harness, { modelValue: true, practice, entry })
    await flushPromises()

    const inputs = wrapper.findComponent(DurationInput).findAll('input')
    expect(inputs.map((input) => input.element.value)).toEqual(['1', '30'])

    await inputs[0].setValue('2')
    await button(wrapper, 'Save').trigger('click')
    await vi.waitFor(async () =>
      expect((await harness.repos.entries.get(entry.id)).count).toBe(150),
    )
    expect((await harness.repos.entries.get(entry.id)).durationMinutes).toBe(null)
  })
})

describe('setting up a timed practice', () => {
  const openForm = async (practice = null) => {
    await harness.practiceStore.loadAll()
    const wrapper = mountPage(PracticeForm, harness, { modelValue: true, practice })
    await flushPromises()
    return { wrapper, form: wrapper.findComponent(PracticeForm) }
  }

  it('saves a target in hours as minutes', async () => {
    const { wrapper, form } = await openForm()
    form.vm.form.name = 'Four thoughts'
    await button(wrapper, 'Time').trigger('click')

    // The default of 111,111 repetitions is not offered as 1,851 hours.
    expect(form.vm.form.targetCount).toBe(null)

    const [target, opening] = wrapper.findAllComponents(DurationInput)
    await target.findAll('input')[0].setValue('50')
    await opening.findAll('input')[0].setValue('12.5')
    await button(wrapper, 'Save').trigger('click')
    await vi.waitFor(() => expect(harness.practiceStore.practices).toHaveLength(1))

    expect(harness.practiceStore.practices[0]).toMatchObject({
      kind: 'timed',
      unit: 'minutes',
      targetCount: 3000,
      openingBalance: 750,
    })
  })

  it('keeps the measure fixed once anything is recorded', async () => {
    const unused = await seedPractice(harness.repos, { days: 0 })
    expect((await openForm(unused)).form.vm.kindLocked).toBe(false)

    const logged = await seedPractice(harness.repos, { days: 1 })
    expect((await openForm(logged)).form.vm.kindLocked).toBe(true)

    const opened = await seedPractice(harness.repos, { days: 0, openingBalance: 40000 })
    expect((await openForm(opened)).form.vm.kindLocked).toBe(true)

    // A goal holds a target of its own, in the practice's old measure.
    const aimed = await seedPractice(harness.repos, { days: 0 })
    await harness.repos.goals.create({ practiceId: aimed.id, targetCount: 50000 })
    expect((await openForm(aimed)).form.vm.kindLocked).toBe(true)
  })
})
